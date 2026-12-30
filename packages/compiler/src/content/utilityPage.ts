/** Shared shape of the 30 utility pages, so each catalog entry holds only what differs. */
import { CALCULATORS } from "../../../calculators/src/definitions/index.ts";
import { frameHeights } from "../../../calculators/src/frameHeights.ts";
import {
  parseDeskLocalDate,
  parseUtcTimestamp,
  type ContentBlock,
  type PageSourceDocument,
  type SourceRef,
} from "../../../contracts/src/index.ts";
import { referenceTable } from "./referenceTables.ts";
import { buildWorkedExamples } from "./workedExamples.ts";
import { yearComparison } from "./yearOverYear.ts";

export const PUBLISHED_UTC = parseUtcTimestamp("2026-12-23T10:00:00Z");
export const DESK_DATE = parseDeskLocalDate("2026-12-23");

export function source(agency: string, documentTitle: string, url: string): SourceRef {
  return { agency, authority: "17 U.S.C. § 105", documentTitle, url, accessedUtc: PUBLISHED_UTC };
}

export interface UtilityPageInput {
  readonly slug: string;
  readonly title: string;
  readonly metaDescription: string;
  readonly agency: string;
  readonly sources: readonly SourceRef[];
  readonly leadSummary: string;
  readonly blocks: readonly ContentBlock[];
}

export function utilityPage(input: UtilityPageInput): PageSourceDocument {
  const calculator = CALCULATORS[input.slug];
  if (!calculator) throw new Error(`No calculator for utility page '${input.slug}'`);
  const table = referenceTable(input.slug);
  const comparison = yearComparison(input.slug);
  const cited = [...input.sources, ...comparison.sources.map((s) => source(s.agency, s.title, s.url))];
  return {
    urlPath: `/tools/${input.slug}`,
    slug: input.slug,
    title: input.title,
    metaDescription: input.metaDescription,
    plane: "utility_reference",
    cohort: "utility",
    agency: input.agency,
    publishedUtc: PUBLISHED_UTC,
    updatedUtc: PUBLISHED_UTC,
    deskLocalDate: DESK_DATE,
    attribution: { kind: "pending" },
    sensitiveEvent: "none",
    sources: cited.filter((s, i) => cited.findIndex((other) => other.url === s.url) === i),
    leadSummary: input.leadSummary,
    calculator: {
      slug: input.slug,
      title: calculator.heading,
      description: calculator.citation,
      frameHeightsPx: frameHeights(input.slug),
      fallbackTableCaption: table.caption,
      fallbackHeaders: table.headers,
      fallbackRows: table.rows,
    },
    workedExamples: buildWorkedExamples(input.slug),
    yearOverYear: comparison.yearOverYear,
    blocks: input.blocks,
  };
}
