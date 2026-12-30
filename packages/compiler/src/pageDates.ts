/**
 * When each page was first published and last changed. content/page-dates.json holds a hash of what a reader
 * sees, so a rebuild, a new source check or a style change never makes an old page look new. After an edit,
 * run `node scripts/update-page-dates.ts`; a test fails until the changed page has a new date.
 */
import fs from "node:fs";
import path from "node:path";
import { parseDeskLocalDate, parseUtcTimestamp, type ContentBlock, type DeskLocalDate, type InternalLink, type PageSourceDocument, type UtcTimestamp } from "../../contracts/src/index.ts";
import { computeRawSha256Hex } from "../../signing/canonical.ts";

export interface PageDates {
  readonly contentSha256: string;
  readonly publishedUtc: string;
  readonly updatedUtc: string;
}

export const PAGE_DATES_FILE = path.join(import.meta.dirname, "..", "..", "..", "content", "page-dates.json");

/** A new brief appears in the lists by itself, so those entries date the list without counting as an edit. */
function writtenPart(block: ContentBlock): ContentBlock {
  const own = (links: readonly InternalLink[]): readonly InternalLink[] => links.filter((l) => !l.href.startsWith("/news/"));
  if (block.kind === "link_list") return { ...block, items: own(block.items) };
  return block.kind === "cohort_links" && block.highlights ? { kind: "cohort_links" } : block;
}

/** Everything written for the reader. Dates, frame sizes, links to other pages and the reviewer are left out. */
export function contentHash(page: PageSourceDocument): string {
  const { title, leadSummary, workedExamples, yearOverYear, calculator, release, sources } = page;
  const blocks = page.blocks.map(writtenPart);
  return computeRawSha256Hex(
    JSON.stringify([
      title,
      leadSummary,
      blocks,
      workedExamples ?? [],
      yearOverYear ?? null,
      calculator ? [calculator.title, calculator.fallbackTableCaption, calculator.fallbackHeaders, calculator.fallbackRows] : null,
      release ?? null,
      sources.map((s) => [s.agency, s.documentTitle, s.url]),
    ]),
  );
}

export function readPageDates(): Readonly<Record<string, PageDates>> {
  return JSON.parse(fs.readFileSync(PAGE_DATES_FILE, "utf8")) as Readonly<Record<string, PageDates>>;
}

const DESK_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", dateStyle: "short" });

/** The calendar day at the editorial desk. */
export function deskDateOf(utc: UtcTimestamp): DeskLocalDate {
  return parseDeskLocalDate(DESK_DAY.format(new Date(utc)));
}

/**
 * A page missing from the file keeps the dates it was written with, and the test names it. A list of briefs is as
 * new as its newest brief, which the catalog has already set.
 */
export function withRecordedDates(pages: readonly PageSourceDocument[]): readonly PageSourceDocument[] {
  const recorded = readPageDates();
  return pages.map((page) => {
    const dates = recorded[page.urlPath];
    if (!dates) return page;
    const updatedUtc = parseUtcTimestamp(dates.updatedUtc > page.updatedUtc ? dates.updatedUtc : page.updatedUtc);
    return { ...page, publishedUtc: parseUtcTimestamp(dates.publishedUtc), updatedUtc, deskLocalDate: deskDateOf(updatedUtc) };
  });
}
