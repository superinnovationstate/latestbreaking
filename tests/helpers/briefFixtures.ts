/**
 * Frozen briefs and archived releases. Gates and mutants use these, never content/briefs/, so a new month needs no
 * change to a gate.
 */
import fs from "node:fs";
import { briefPages, loadBriefs } from "../../packages/compiler/src/content/newsCatalog.ts";
import type { BriefDocument } from "../../packages/newsroom/src/claims.ts";
import { buildLaneABrief, type LaneATemplate } from "../../packages/newsroom/src/releases/common.ts";

export const FIXTURE_BRIEFS: readonly BriefDocument[] = loadBriefs("tests/fixtures/briefs");
export const FIXTURE_NEWS_PAGES = briefPages(FIXTURE_BRIEFS);
export const [FIXTURE_CPI, FIXTURE_JOBS, FIXTURE_TREASURY] = ["cpi-november-2026", "jobs-november-2026", "treasury-refunding-november-2026"].map((slug) => {
  const doc = FIXTURE_BRIEFS.find((b) => b.slug === slug);
  if (!doc) throw new Error(`No fixture brief '${slug}'`);
  return doc;
}) as [BriefDocument, BriefDocument, BriefDocument];

export interface ArchivedRelease {
  readonly url: string;
  /** SHA-256 of the whole document as the agency served it on 2026-12-24. */
  readonly sha256: string;
  /** The parts a parser reads, with tag attributes removed. It parses exactly like the whole document. */
  readonly excerpt: string;
  /** FOMC only: the implementation note. */
  readonly note?: string;
}

export const archivedReleases = (name: "cpi" | "jobs" | "pce" | "gdp" | "fomc"): readonly ArchivedRelease[] =>
  JSON.parse(fs.readFileSync(`tests/fixtures/releases/${name}.json`, "utf8")) as readonly ArchivedRelease[];

export const PUBLISHED = "2026-12-24T14:00:00Z";
export const briefFrom = (template: LaneATemplate, release: ArchivedRelease): BriefDocument =>
  buildLaneABrief(template, release.excerpt, { url: release.url, publishedUtc: PUBLISHED, ...(release.note === undefined ? {} : { secondHtml: release.note }) });

/** A changed copy, for tests that break one thing. */
export const edited = (doc: BriefDocument, change: (copy: Editable<BriefDocument>) => void): BriefDocument => {
  const copy = structuredClone(doc) as Editable<BriefDocument>;
  change(copy);
  return copy as BriefDocument;
};
export type Editable<T> = T extends readonly (infer U)[] ? Editable<U>[] : T extends object ? { -readonly [K in keyof T]: Editable<T[K]> } : T;
