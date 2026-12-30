#!/usr/bin/env node
/**
 * Owner CLI for the ad kill-switch and page takedowns (R3.10 / T-59 / DATA-05 / OPS-04).
 *
 * Works offline on a local copy of the control bucket (`--state-dir`) and adds one signed, create-only
 * record to it. Upload steps are in ops/runbooks/kill-ads.md. Private keys never enter the repository.
 */
import fs from "node:fs";
import path from "node:path";
import { canonicalJson } from "../packages/contracts/src/canonicalJson.ts";
import {
  KILL_SHEET,
  TOMBSTONES,
  type ControlKind,
  type KillSheetPayload,
  type TombstonesPayload,
} from "../packages/contracts/src/controlPlane.ts";
import { assertNever, parseUtcTimestamp, type UtcTimestamp } from "../packages/contracts/src/types.ts";
import { computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { loadControlHistory, signNextControlRecord, writeControlRecord } from "./lib/controlHistory.ts";

const SITE_PATH_RE = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*\/?)?$/;

function assertSitePath(value: string): string {
  if (!SITE_PATH_RE.test(value)) throw new Error(`Not a site path: '${value}'. Expected something like /news/some-slug`);
  return value;
}

export type KillCommand =
  | { readonly mode: "global" }
  | { readonly mode: "slug"; readonly path: string }
  | { readonly mode: "lift" }
  | { readonly mode: "lift_slug"; readonly path: string };

/** The next kill-sheet. Lifting the global switch keeps per-page kills, and a page kill keeps the global one. */
export function nextKillSheet(current: KillSheetPayload, command: KillCommand, reason: string): KillSheetPayload {
  if (reason.trim() === "") throw new Error("A reason is required");
  const next = (globalKilled: boolean, killedPaths: readonly string[]): KillSheetPayload => ({
    globalKilled,
    killedPaths: [...new Set(killedPaths)].sort(),
    reason: reason.trim(),
  });
  switch (command.mode) {
    case "global":
      return next(true, current.killedPaths);
    case "lift":
      return next(false, current.killedPaths);
    case "slug":
      return next(current.globalKilled, [...current.killedPaths, assertSitePath(command.path)]);
    case "lift_slug":
      if (!current.killedPaths.includes(command.path)) throw new Error(`${command.path} is not killed`);
      return next(current.globalKilled, current.killedPaths.filter((p) => p !== command.path));
    default:
      return assertNever(command);
  }
}

export interface WormJournalEntry {
  readonly schemaVersion: 1;
  readonly event: "tombstone_takedown";
  readonly urlPath: string;
  readonly reason: string;
  readonly sequence: number;
  readonly recordedAtUtc: UtcTimestamp;
}

/** Adds one takedown to every earlier one, with the hash of its journal entry. */
export function nextTombstones(
  current: TombstonesPayload,
  takedown: { readonly path: string; readonly reason: string; readonly sequence: number; readonly nowUtc: UtcTimestamp },
): { readonly payload: TombstonesPayload; readonly journalEntry: WormJournalEntry } {
  const reason = takedown.reason.trim();
  if (reason === "") throw new Error("A reason is required");
  const urlPath = assertSitePath(takedown.path);
  if (Object.hasOwn(current.tombstones, urlPath)) throw new Error(`${urlPath} is already taken down`);
  const journalEntry: WormJournalEntry = {
    schemaVersion: 1,
    event: "tombstone_takedown",
    urlPath,
    reason,
    sequence: takedown.sequence,
    recordedAtUtc: takedown.nowUtc,
  };
  return {
    journalEntry,
    payload: {
      tombstones: {
        ...current.tombstones,
        [urlPath]: {
          removedAtUtc: takedown.nowUtc,
          reason,
          journalEntrySha256: computeRawSha256Hex(canonicalJson(journalEntry)),
        },
      },
    },
  };
}

const USAGE = `Usage: node scripts/kill-ads.ts <command> --reason "<text>" --state-dir <dir>
         --private-key-file <pem> --public-key-file <pem> [--key-id <id>] [--genesis]

Commands:
  --global             stop ads on every page
  --lift               lift the global stop (10-minute delay; pages killed one by one stay killed)
  --slug <path>        stop ads on one page
  --lift-slug <path>   allow ads on that page again (10-minute delay)
  --takedown <path>    serve 410 Gone for one page

--state-dir is a full local copy of the control bucket. --genesis starts a new record series.
--private-key-file - reads the key from standard input, for example from a password manager.
In Git Bash, set MSYS_NO_PATHCONV=1 so paths such as /news/a are not rewritten.`;

function parseCommand(args: readonly string[]): KillCommand | { readonly mode: "takedown"; readonly path: string } {
  const chosen = ["--global", "--lift", "--slug", "--lift-slug", "--takedown"].filter((f) => args.includes(f));
  if (chosen.length !== 1) throw new UsageError("Give exactly one command");
  switch (chosen[0]) {
    case "--global":
      return { mode: "global" };
    case "--lift":
      return { mode: "lift" };
    case "--slug":
      return { mode: "slug", path: requiredFlag(args, "--slug") };
    case "--lift-slug":
      return { mode: "lift_slug", path: requiredFlag(args, "--lift-slug") };
    default:
      return { mode: "takedown", path: requiredFlag(args, "--takedown") };
  }
}

if (import.meta.main) {
  await runCli(USAGE, (args) => {
    const command = parseCommand(args);
    const reason = requiredFlag(args, "--reason");
    const stateDir = requiredFlag(args, "--state-dir");
    const privateKeyFile = requiredFlag(args, "--private-key-file");
    const privateKeyPem = fs.readFileSync(privateKeyFile === "-" ? 0 : privateKeyFile, "utf8");
    const publicKeyPem = fs.readFileSync(requiredFlag(args, "--public-key-file"), "utf8");
    const keyId = flagValue(args, "--key-id") ?? "owner-control-1";
    const nowUtc = parseUtcTimestamp(new Date().toISOString());

    const issue = <T>(kind: ControlKind<T>, build: (latest: T, sequence: number) => T): void => {
      const history = loadControlHistory({ kind, stateDir, publicKeyPem, nowUtc, genesis: args.includes("--genesis") });
      const payload = build(history.latest, history.lastSequence + 1);
      const record = signNextControlRecord({ kind, history, payload, nowUtc, keyId, privateKeyPem, publicKeyPem });
      const key = writeControlRecord(stateDir, kind, record);
      console.log(`Signed record ${record.sequence} -> ${path.join(stateDir, key)}`);
      console.log(record.riskDirection === "risk_increasing" ? `Takes effect at ${record.notBefore}` : "Takes effect on upload");
      console.log(`Upload it create-only as ${key} (ops/runbooks/kill-ads.md)`);
    };

    if (command.mode !== "takedown") {
      issue(KILL_SHEET, (latest) => nextKillSheet(latest, command, reason));
      return;
    }
    issue(TOMBSTONES, (latest, sequence) => {
      const { payload, journalEntry } = nextTombstones(latest, { path: command.path, reason, sequence, nowUtc });
      const journalFile = path.join(stateDir, "journal", `tombstone-${sequence}.json`);
      fs.mkdirSync(path.dirname(journalFile), { recursive: true });
      fs.writeFileSync(journalFile, canonicalJson(journalEntry), { encoding: "utf8", flag: "wx" });
      console.log(`Journal entry -> ${journalFile} (upload to the WORM journal bucket)`);
      return payload;
    });
  });
}
