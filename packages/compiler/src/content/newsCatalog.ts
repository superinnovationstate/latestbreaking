/**
 * Release briefs and the Fact Sheet. A brief is one JSON file in content/briefs/ (SPEC_AMENDMENT_2026-12-24-NEWSROOM D1). It is
 * read by a strict parser, checked against its own facts and passages, and never executed. Any problem stops the
 * build, so a brief that lost its evidence cannot be published.
 */
import fs from "node:fs";
import path from "node:path";
import {
  assertNever,
  parseDeskLocalDate,
  parseUtcTimestamp,
  type ContentBlock,
  type InternalLink,
  type PageSourceDocument,
} from "../../../contracts/src/index.ts";
import { factsById, readBriefFile, type BriefDocument, type Claim } from "../../../newsroom/src/claims.ts";
import { briefProblems } from "../../../newsroom/src/checks.ts";
import { renderPhrases } from "../../../newsroom/src/phrases.ts";
import { deskDateOf } from "../pageDates.ts";
import { DESK_DATE, PUBLISHED_UTC, source } from "./utilityPage.ts";

export const BRIEFS_DIR = path.join(import.meta.dirname, "..", "..", "..", "..", "content", "briefs");
/** /news/ lists every brief. Past this number it needs yearly archive pages. */
const MAX_BRIEFS = 300;
const RELATED_BRIEFS = 3;

/** Newest release first. */
export function loadBriefs(dir: string): readonly BriefDocument[] {
  const names = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  if (names.length > MAX_BRIEFS) throw new Error(`${names.length} briefs: add yearly archive pages before publishing more than ${MAX_BRIEFS}`);
  const briefs = names.map((name) => {
    const doc = readBriefFile(name, fs.readFileSync(path.join(dir, name)));
    const problems = briefProblems(doc);
    if (problems.length > 0) throw new Error(`${name} fails its checks:\n  ${problems.map((p) => `[${p.check}] ${p.surface}: ${p.detail}`).join("\n  ")}`);
    return doc;
  });
  for (const [what, of] of [["event", (d: BriefDocument) => d.eventKey], ["title", (d: BriefDocument) => textOf(d, d.title)]] as const) {
    if (new Set(briefs.map(of)).size !== briefs.length) throw new Error(`Two briefs share one ${what}`);
  }
  return briefs.toSorted((a, b) => (a.release.releasedOn === b.release.releasedOn ? (a.slug < b.slug ? -1 : 1) : a.release.releasedOn < b.release.releasedOn ? 1 : -1));
}

const textOf = (doc: BriefDocument, ...claims: readonly Claim[]): string => {
  const facts = factsById(doc);
  return claims.map((c) => renderPhrases(c.phrases, facts)).join(" ");
};

function toBlocks(doc: BriefDocument): readonly ContentBlock[] {
  return doc.blocks.map((b): ContentBlock => {
    switch (b.kind) {
      case "heading":
        return { kind: "heading", level: 2, id: b.id, text: textOf(doc, b.text) };
      case "paragraph":
        return { kind: "paragraph", text: textOf(doc, ...b.sentences) };
      case "list":
        return { kind: "list", ordered: false, items: b.items.map((c) => textOf(doc, c)) };
      case "table":
        return {
          kind: "table",
          caption: textOf(doc, b.caption),
          headers: b.headers.map((c) => textOf(doc, c)),
          rows: b.rows.map((row) => row.map((c) => textOf(doc, c))),
          ...(b.footnote.length > 0 ? { footnote: textOf(doc, ...b.footnote) } : {}),
        };
      default:
        return assertNever(b, "Unhandled brief block");
    }
  });
}

/** The series a brief belongs to: "bls:cpi" for "bls:cpi:2026-11". A rule or a law belongs to none. */
const seriesOf = (doc: BriefDocument): string => (doc.lane === "B" ? doc.eventKey : doc.eventKey.replace(/:[^:]*$/, ""));
const urlOf = (doc: BriefDocument): string => `/news/${doc.slug}`;

/** The next and the previous release of the same series, then the newest others. */
function relatedBriefs(doc: BriefDocument, briefs: readonly BriefDocument[]): readonly InternalLink[] {
  const series = briefs.filter((b) => seriesOf(b) === seriesOf(doc));
  const at = series.indexOf(doc);
  const [newer, older] = [series[at - 1], series[at + 1]];
  const link = (b: BriefDocument, note?: string): InternalLink => ({ href: urlOf(b), label: textOf(b, b.title), ...(note === undefined ? {} : { note }) });
  const near = [...(newer ? [link(newer, "Newer release")] : []), ...(older ? [link(older, "Release before this one")] : [])];
  const others = briefs.filter((b) => b !== doc && b !== newer && b !== older).slice(0, Math.max(0, RELATED_BRIEFS - near.length));
  return [...near, ...others.map((b) => link(b))];
}

export function briefPages(briefs: readonly BriefDocument[]): readonly PageSourceDocument[] {
  return briefs.map((doc) => {
    const updatedUtc = parseUtcTimestamp(doc.updatedUtc);
    return {
      urlPath: urlOf(doc),
      slug: doc.slug,
      title: textOf(doc, doc.title),
      metaDescription: textOf(doc, doc.description),
      plane: "editorial_dispatch",
      cohort: "news",
      agency: doc.agency,
      publishedUtc: parseUtcTimestamp(doc.publishedUtc),
      updatedUtc,
      deskLocalDate: deskDateOf(updatedUtc),
      attribution: { kind: "pending" },
      sensitiveEvent: "none",
      sources: doc.sources.map((s) => ({ ...source(s.agency, s.title, s.url), accessedUtc: parseUtcTimestamp(doc.publishedUtc) })),
      leadSummary: textOf(doc, ...doc.lead),
      blocks: toBlocks(doc),
      relatedLinks: relatedBriefs(doc, briefs),
      release: { kind: "published", releasedOn: parseDeskLocalDate(doc.release.releasedOn), referencePeriod: doc.release.referencePeriod, releaseUrl: doc.release.url },
      revisionNotes: doc.revisions.map((r) => ({ class: r.class, note: r.note, atUtc: parseUtcTimestamp(r.atUtc) })),
    };
  });
}

export const NEWS_BRIEFS: readonly BriefDocument[] = loadBriefs(BRIEFS_DIR);
export const STEP0_NEWS_PAGES: readonly PageSourceDocument[] = briefPages(NEWS_BRIEFS);

export const FACT_SHEET_FIXTURE: PageSourceDocument = {
  urlPath: "/news/fact-sheet-cpi-schedule-notice",
  slug: "fact-sheet-cpi-schedule-notice",
  title: "Fact Sheet: When BLS Publishes Its Major Releases",
  metaDescription: "The scheduled release time for the Consumer Price Index and the Employment Situation report.",
  plane: "fact_sheet",
  cohort: "news",
  agency: "BLS",
  publishedUtc: PUBLISHED_UTC,
  updatedUtc: PUBLISHED_UTC,
  deskLocalDate: DESK_DATE,
  attribution: { kind: "not_applicable" },
  sensitiveEvent: "none",
  sources: [source("BLS", "Bureau of Labor Statistics, News Release Schedule", "https://www.bls.gov/schedule/news_release/")],
  leadSummary: "The Bureau of Labor Statistics schedules its major monthly releases for 8:30 a.m. Eastern Time.",
  blocks: [
    { kind: "paragraph", text: "This schedule covers the Consumer Price Index and the Employment Situation report. Exact dates are on the agency's release calendar." },
    { kind: "paragraph", text: "Fact Sheets never carry advertising." },
  ],
  relatedLinks: STEP0_NEWS_PAGES.filter((p) => p.agency === "BLS")
    .slice(0, RELATED_BRIEFS)
    .map((p) => ({ href: p.urlPath, label: p.title })),
};
