#!/usr/bin/env node
/**
 * The newsroom's readers of untrusted text. They run in a container with no network, no secret and a read-only disk
 * (scripts/in-container.sh), and turn documents into typed data. This file therefore imports no package and makes no
 * request, and tests/unit/newsroom-pipeline.spec.ts keeps it that way.
 */
import fs from "node:fs";
import path from "node:path";
import { buildFactPack, type FactPack, type PackSource } from "../packages/newsroom/src/draft.ts";
import { briefProblems } from "../packages/newsroom/src/checks.ts";
import type { LaneAWork } from "../packages/newsroom/src/desk.ts";
import { sourceById } from "../packages/newsroom/src/registry.ts";
import { buildLaneABrief } from "../packages/newsroom/src/releases/common.ts";
import { laneATemplate } from "../packages/newsroom/src/releases/templates.ts";
import { senseSource, type SensedSource } from "../packages/newsroom/src/sense.ts";
import { bodyText } from "../packages/newsroom/src/text.ts";
import type { BriefDocument } from "../packages/newsroom/src/claims.ts";
import { runCli, UsageError } from "./lib/cli.ts";

export interface FetchedSources {
  readonly nowUtc: string;
  readonly sources: readonly { readonly id: string; readonly file: string; readonly snapshotKey: string }[];
  /** Sources that could not be fetched, in words. */
  readonly problems: readonly string[];
}
export interface FetchedReleases {
  readonly nowUtc: string;
  readonly items: readonly (LaneAWork & { readonly file: string | null; readonly secondFile: string | null; readonly problem: string | null })[];
}
export interface ComposedRelease {
  readonly key: string;
  readonly template: string;
  readonly version: number;
  readonly brief: BriefDocument | null;
  readonly problem: string | null;
}
export interface FetchedDocument {
  readonly source: PackSource;
  readonly file: string;
}

export interface PackedDocument {
  readonly key: string;
  readonly pack: FactPack | null;
  readonly documentText: string;
  readonly problem: string | null;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** One release to one brief. Any trouble with it becomes a reason, and the others carry on. */
export function composeRelease(item: FetchedReleases["items"][number], nowUtc: string, read: (file: string) => string): ComposedRelease {
  const template = laneATemplate(item.template);
  const result = { key: item.key, template: template.id, version: template.version };
  if (item.file === null) return { ...result, brief: null, problem: item.problem ?? "it was not fetched" };
  try {
    const brief = buildLaneABrief(template, read(item.file), {
      url: item.url,
      publishedUtc: nowUtc,
      expectedPeriod: item.period,
      ...(item.secondFile === null ? {} : { secondHtml: read(item.secondFile) }),
    });
    const [problem] = briefProblems(brief);
    return problem ? { ...result, brief: null, problem: `check ${problem.check} at ${problem.surface}: ${problem.detail}` } : { ...result, brief, problem: null };
  } catch (err) {
    return { ...result, brief: null, problem: message(err) };
  }
}

const USAGE = `Usage: node scripts/newsroom-parse.ts <sources|releases|pack> <input directory> <output file>`;

if (import.meta.main) {
  await runCli(USAGE, ([command, dir, out]) => {
    if (dir === undefined || out === undefined) throw new UsageError("Three arguments are needed");
    const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as unknown;
    /** File names come from our own index, and still may not leave the directory. */
    const bytes = (file: string): Buffer => fs.readFileSync(path.join(dir, path.basename(file)));
    const text = (file: string): string => bytes(file).toString("utf8");
    const write = (value: unknown): void => fs.writeFileSync(out, JSON.stringify(value));
    switch (command) {
      case "sources": {
        const { nowUtc, sources, problems } = index as FetchedSources;
        const sensed = sources.map((s) => senseSource(sourceById(s.id), bytes(s.file), { snapshotKey: s.snapshotKey, nowUtc }));
        return write({ nowUtc, sensed, problems } satisfies { nowUtc: string; sensed: readonly SensedSource[]; problems: readonly string[] });
      }
      case "releases": {
        const { nowUtc, items } = index as FetchedReleases;
        return write(items.map((item) => composeRelease(item, nowUtc, text)));
      }
      case "pack": {
        const { source, file } = index as FetchedDocument;
        const html = text(file);
        try {
          return write({ key: source.eventKey, pack: buildFactPack(html, source), documentText: bodyText(html), problem: null } satisfies PackedDocument);
        } catch (err) {
          return write({ key: source.eventKey, pack: null, documentText: "", problem: message(err) } satisfies PackedDocument);
        }
      }
      default:
        throw new UsageError(`Unknown command '${command}'`);
    }
  });
}
