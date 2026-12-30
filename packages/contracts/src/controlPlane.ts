/**
 * R3.10 edge control plane shared by the offline signers and the Worker (T-59 / SIG-10 / DATA-05).
 *
 * Records live under create-only, sequence-keyed object names, newest first. Risk direction is derived
 * by comparing each record with the state in force, never trusted from the record's own label.
 */
import type { CohortTag, PublishPlane } from "./types.ts";

export const RISK_INCREASING_MIN_DELAY_MS = 600_000;
/** Newest records the Worker loads and folds. */
export const CONTROL_RECORD_WINDOW = 4;

export interface KillSheetPayload {
  readonly globalKilled: boolean;
  readonly killedPaths: readonly string[];
  readonly reason: string;
}

export interface TombstoneEntry {
  readonly removedAtUtc: string;
  readonly reason: string;
  readonly journalEntrySha256: string;
}

export interface TombstonesPayload {
  readonly tombstones: Readonly<Record<string, TombstoneEntry>>;
}

export interface EdgeManifestPage {
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  readonly compositeHashSha256: string;
  /** SHA-256 of the exact R2 object bytes. The edge refuses to monetize any other bytes. */
  readonly htmlSha256: string;
  readonly monetization: "signed_ads" | "ad_free";
}

export interface EdgeManifestPayload {
  readonly builtAtUtc: string;
  readonly adBootPath: string;
  readonly adBootSriSha384: string;
  readonly pages: Readonly<Record<string, EdgeManifestPage>>;
  /** SHA-256 of each `/tools/calc/{slug}/frame.html`, keyed by slug. */
  readonly calculatorFrames: Readonly<Record<string, string>>;
}

export interface ControlRecordFields {
  readonly purpose: string;
  readonly sequence: number;
  readonly signedAt: string;
  readonly notBefore: string;
  readonly riskDirection: "risk_increasing" | "risk_decreasing";
  readonly payloadJson: string;
}

/** Length-prefixed signing bytes: no field boundary is ambiguous. Used by Node and the Worker. */
export function encodeControlRecordMessage(record: ControlRecordFields): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const fields = [
    "LB-R3.10-CONTROL-V1",
    record.purpose,
    String(record.sequence),
    record.signedAt,
    record.notBefore,
    record.riskDirection,
    record.payloadJson,
  ].map((f) => enc.encode(f));
  const out = new Uint8Array(new ArrayBuffer(fields.reduce((n, f) => n + 4 + f.byteLength, 0)));
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const f of fields) {
    view.setUint32(offset, f.byteLength, false);
    out.set(f, offset + 4);
    offset += 4 + f.byteLength;
  }
  return out;
}

const MAX_SEQUENCE = 9_999_999_999;

/** Lexicographic order of these keys is newest first, so a bounded list returns the latest records. */
export function controlObjectKey(prefix: string, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_SEQUENCE) {
    throw new RangeError(`Control sequence out of range: ${sequence}`);
  }
  return `${prefix}${String(MAX_SEQUENCE - sequence).padStart(10, "0")}-${sequence}.json`;
}

export function sequenceFromControlObjectKey(prefix: string, key: string): number | null {
  const m = /^(\d{10})-(\d{1,10})\.json$/.exec(key.startsWith(prefix) ? key.slice(prefix.length) : "");
  if (!m) return null;
  const sequence = Number(m[2]);
  return sequence >= 1 && controlObjectKey(prefix, sequence) === key ? sequence : null;
}

/** True when `next` could let any path show ads that `current` suppresses. */
function killSheetIncreasesRisk(current: KillSheetPayload, next: KillSheetPayload): boolean {
  if (next.globalKilled) return false;
  if (current.globalKilled) return true;
  const kept = new Set(next.killedPaths);
  return current.killedPaths.some((p) => !kept.has(p));
}

/** True when `next` would bring any removed page back. */
function tombstonesIncreaseRisk(current: TombstonesPayload, next: TombstonesPayload): boolean {
  return Object.keys(current.tombstones).some((p) => !Object.hasOwn(next.tombstones, p));
}

/** True when `next` turns ads on for any page that `current` serves ad-free. */
function edgeManifestIncreasesRisk(current: EdgeManifestPayload, next: EdgeManifestPayload): boolean {
  return Object.entries(next.pages).some(
    ([path, page]) => page.monetization === "signed_ads" && current.pages[path]?.monetization !== "signed_ads",
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const HEX64_RE = /^[0-9a-f]{64}$/;

function isKillSheetPayload(v: unknown): v is KillSheetPayload {
  return (
    isRecord(v) &&
    typeof v["globalKilled"] === "boolean" &&
    Array.isArray(v["killedPaths"]) &&
    v["killedPaths"].every((p) => typeof p === "string") &&
    typeof v["reason"] === "string"
  );
}

function isTombstonesPayload(v: unknown): v is TombstonesPayload {
  return (
    isRecord(v) &&
    isRecord(v["tombstones"]) &&
    Object.values(v["tombstones"]).every(
      (t) =>
        isRecord(t) &&
        typeof t["removedAtUtc"] === "string" &&
        typeof t["reason"] === "string" &&
        typeof t["journalEntrySha256"] === "string",
    )
  );
}

function isEdgeManifestPayload(v: unknown): v is EdgeManifestPayload {
  return (
    isRecord(v) &&
    typeof v["builtAtUtc"] === "string" &&
    typeof v["adBootPath"] === "string" &&
    typeof v["adBootSriSha384"] === "string" &&
    isRecord(v["calculatorFrames"]) &&
    Object.values(v["calculatorFrames"]).every((h) => typeof h === "string" && HEX64_RE.test(h)) &&
    isRecord(v["pages"]) &&
    Object.values(v["pages"]).every(
      (p) =>
        isRecord(p) &&
        typeof p["plane"] === "string" &&
        typeof p["cohort"] === "string" &&
        typeof p["compositeHashSha256"] === "string" &&
        typeof p["htmlSha256"] === "string" &&
        HEX64_RE.test(p["htmlSha256"]) &&
        (p["monetization"] === "signed_ads" || p["monetization"] === "ad_free"),
    )
  );
}

/** One kind of control record: where it lives, what it may say, and what counts as raising risk. */
export interface ControlKind<T> {
  readonly prefix: string;
  readonly purpose: "latestbreaking/r3.10/kill-sheet" | "latestbreaking/r3.10/tombstones" | "latestbreaking/r3.10/edge-manifest";
  /** The state before any record exists. */
  readonly baseline: T;
  readonly increasesRisk: (current: T, next: T) => boolean;
  readonly isPayload: (value: unknown) => value is T;
}

/** With no kill-sheet in force the state is "everything killed" (R3.10 fail-safe default: ads off). */
export const KILL_SHEET: ControlKind<KillSheetPayload> = {
  prefix: "kill-sheet/",
  purpose: "latestbreaking/r3.10/kill-sheet",
  baseline: Object.freeze({ globalKilled: true, killedPaths: [], reason: "no_kill_sheet" }),
  increasesRisk: killSheetIncreasesRisk,
  isPayload: isKillSheetPayload,
};

export const TOMBSTONES: ControlKind<TombstonesPayload> = {
  prefix: "tombstones/",
  purpose: "latestbreaking/r3.10/tombstones",
  baseline: Object.freeze({ tombstones: {} }),
  increasesRisk: tombstonesIncreaseRisk,
  isPayload: isTombstonesPayload,
};

export const EDGE_MANIFEST: ControlKind<EdgeManifestPayload> = {
  prefix: "edge-manifest/",
  purpose: "latestbreaking/r3.10/edge-manifest",
  baseline: Object.freeze({ builtAtUtc: "1970-01-01T00:00:00Z", adBootPath: "", adBootSriSha384: "", pages: {}, calculatorFrames: {} }),
  increasesRisk: edgeManifestIncreasesRisk,
  isPayload: isEdgeManifestPayload,
};

export interface FoldableRecord<T> {
  readonly sequence: number;
  readonly signedAtMs: number;
  readonly notBeforeMs: number;
  readonly riskDirection: "risk_increasing" | "risk_decreasing";
  readonly payload: T;
}

function delayElapsed(record: FoldableRecord<unknown>, nowMs: number): boolean {
  return record.notBeforeMs - record.signedAtMs >= RISK_INCREASING_MIN_DELAY_MS && nowMs >= record.notBeforeMs;
}

/**
 * Folds signature-verified records, oldest first, into the payload in force at `nowMs`.
 * A risk-increasing record waits out its delay while its predecessor stays in force.
 * Returns null when the predecessor in force lies outside the supplied window: callers fail closed.
 */
export function foldControlRecords<T>(params: {
  readonly recordsOldestFirst: readonly FoldableRecord<T>[];
  readonly baseline: T;
  readonly increasesRisk: (current: T, next: T) => boolean;
  readonly nowMs: number;
}): T | null {
  let state = params.baseline;
  for (const [i, record] of params.recordsOldestFirst.entries()) {
    // The oldest record of a truncated window has no visible predecessor, so its signed label decides.
    const truncated = i === 0 && record.sequence > 1;
    const increases = truncated ? record.riskDirection === "risk_increasing" : params.increasesRisk(state, record.payload);
    if (!increases || delayElapsed(record, params.nowMs)) {
      state = record.payload;
    } else if (truncated) {
      return null;
    }
  }
  return state;
}
