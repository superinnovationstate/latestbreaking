/**
 * Shared parts of Lane A: a parser reads one agency release into typed facts, and a template turns those facts into
 * a brief. No model takes part. A parser that meets a layout it does not know throws; it never guesses.
 */
import { computeRawSha256Hex } from "../../../signing/canonical.ts";
import { parseBriefDocument, type BriefBlock, type BriefDocument, type BriefPassage, type Claim, type Confirmation, type SeriesWatch, computed, label, level } from "../claims.ts";
import { canonicalNumber, combine, isFactValue, parseLongDate, type DerivedOp, type Fact, type Unit } from "../facts.ts";
import type { Phrase } from "../phrases.ts";
import { bodyText, tablesOf, wholeSentences, type Table } from "../text.ts";

export class UnreadableRelease extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "UnreadableRelease";
  }
}

export interface FactInput {
  readonly id: string;
  readonly value: string;
  readonly unit: Unit;
  readonly basis: string;
  readonly period: string;
  readonly locator: string;
}

export interface ParsedRelease {
  readonly releasedOn: string;
  /** "2026-11", "2026-Q3", or the day of a decision. */
  readonly period: string;
  readonly periodLabel: string;
  readonly facts: readonly Fact[];
  readonly passages: readonly BriefPassage[];
  /** Headline figures read a second time, from a part of the release or a document that the first reading did not use. */
  readonly confirmations: readonly Confirmation[];
  /** When the agency says the next one comes out. */
  readonly next: { readonly date: string; readonly time: string } | null;
}

export interface LaneATemplate {
  readonly id: string;
  /** Raise it with any change to the parser or the wording. A new version starts again in shadow. */
  readonly version: number;
  readonly eventPrefix: string;
  readonly agency: string;
  readonly parse: (html: string, url: string) => ParsedRelease;
  /** For an agency that prints the headline figure once per document: where the second document is, and how to read it. */
  readonly second?: { readonly urlFor: (url: string) => string; readonly read: (html: string, release: ParsedRelease) => readonly Confirmation[] };
  readonly render: (release: ParsedRelease, url: string) => Pick<BriefDocument, "slug" | "title" | "description" | "lead" | "blocks" | "watch" | "calculators"> & { readonly sourceTitle: string };
}

/** Opens one release. The facts and passages read from it all point at the same snapshot. */
export function openRelease(html: string, url: string, releasedOnRe: RegExp) {
  const body = bodyText(html);
  /** The body on one line, for sentences that BLS breaks across lines. */
  const text = body.replaceAll("\n", " ");
  const tables = tablesOf(html);
  const snapshotSha256 = computeRawSha256Hex(html);
  const facts: Fact[] = [];
  const passages: BriefPassage[] = [];
  const fail = (detail: string): never => {
    throw new UnreadableRelease(detail);
  };
  const stamp = releasedOnRe.exec(text)?.[0];
  const releasedOn = (stamp === undefined ? null : parseLongDate(stamp)) ?? fail("the release date is not where it should be");
  const valueOf = (id: string): string => facts.find((f) => f.id === id)?.value ?? fail(`${id} was not read`);

  return {
    text,
    tables,
    facts,
    passages,
    releasedOn,
    fail,
    valueOf,
    has: (id: string): boolean => facts.some((f) => f.id === id),
    table(caption: RegExp): Table {
      const [found, ...others] = tables.filter((t) => caption.test(t.caption) || caption.test(t.rows[0]?.join(" ") ?? ""));
      return found !== undefined && others.length === 0 ? found : fail(`no single table matches ${caption.source}`);
    },
    match: (re: RegExp, what: string): RegExpExecArray => re.exec(text) ?? fail(`the text does not say ${what}`),
    add(fact: FactInput): void {
      const value = canonicalNumber(fact.value);
      if (!isFactValue(fact.unit, value)) fail(`${fact.id} reads '${fact.value}', which is not a ${fact.unit}`);
      facts.push({ ...fact, value, vintage: releasedOn, snapshotSha256, evidence: { kind: "release" } });
    },
    /** Adds a figure worked out from others. The checks work it out again. */
    derive(fact: Omit<FactInput, "value">, op: DerivedOp, of: readonly string[]): void {
      facts.push({ ...fact, value: combine(op, of.map(valueOf)), vintage: releasedOn, snapshotSha256, evidence: { kind: "derived", op, of } });
    },
    /** Adds the first whole sentence that matches. A release may lack it, and the template then leaves its text out. */
    quote(id: string, re: RegExp): void {
      const s = wholeSentences(body).find((candidate) => re.test(candidate.text));
      if (s) passages.push({ id, url, snapshotSha256, start: s.start, end: s.end, text: s.text });
    },
  };
}
export type OpenRelease = ReturnType<typeof openRelease>;

/** The figure in "increased 0.3 percent", signed by its verb. "was unchanged" is zero. */
export function proseChange(verb: string, amount: string | undefined): string {
  if (/unchanged|flat/.test(verb)) return "0.0";
  if (amount === undefined) throw new UnreadableRelease(`'${verb}' comes without a figure`);
  if (/^(?:increas|rose|ris|up|gain|climb|advanc)/.test(verb)) return amount;
  if (/^(?:decreas|declin|fell|fall|down)/.test(verb)) return `-${amount}`;
  throw new UnreadableRelease(`unknown verb '${verb}'`);
}

export const has = (release: ParsedRelease, id: string): boolean => release.facts.some((f) => f.id === id);
export const hasPassage = (release: ParsedRelease, id: string): boolean => release.passages.some((p) => p.id === id);
export const paragraph = (...sentences: readonly Claim[]): BriefBlock => ({ kind: "paragraph", sentences });
export const heading = (id: string, words: string): BriefBlock => ({ kind: "heading", id, text: label(words) });
export const sentence = (...phrases: readonly (Phrase | string)[]): Claim => computed(...phrases);

/** "The next release is scheduled for …", or nothing when the release did not say. */
export function nextRelease(release: ParsedRelease, subject: string): readonly BriefBlock[] {
  if (release.next === null) return [];
  return [heading("next-release", "What Comes Next"), paragraph(sentence(`${subject} is scheduled for `, level("next.date"), ", at ", level("next.time"), " Eastern Time."))];
}

export function addNext(reader: OpenRelease, date: string | null, time: string): ParsedRelease["next"] {
  if (date === null) return null;
  const at = { basis: "as announced", period: date, locator: "notice of the next release" };
  reader.add({ id: "next.date", value: date, unit: "date", ...at });
  reader.add({ id: "next.time", value: time, unit: "time", ...at });
  return { date, time };
}

/** "8:30 a.m." as 08:30. */
export function clock(printed: string): string {
  const m = /^(\d{1,2}):(\d{2}) ([ap])\.?m\.?$/i.exec(printed.trim());
  if (!m) throw new UnreadableRelease(`'${printed}' is not a time`);
  const hour = (Number(m[1]) % 12) + (m[3]!.toLowerCase() === "p" ? 12 : 0);
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
}

export interface LaneAContext {
  readonly url: string;
  readonly publishedUtc: string;
  /** The period the calendar promised. An agency page that still shows last month's release is refused. */
  readonly expectedPeriod?: string;
  /** The document at `second.urlFor(url)`. */
  readonly secondHtml?: string;
}

/** Release to finished brief. The strict reader checks the result as if it had come from outside. */
export function buildLaneABrief(template: LaneATemplate, html: string, context: LaneAContext): BriefDocument {
  const parsed = template.parse(html, context.url);
  if (context.expectedPeriod !== undefined && parsed.period !== context.expectedPeriod) throw new UnreadableRelease(`the release is for ${parsed.period}, not ${context.expectedPeriod}`);
  const release = template.second && context.secondHtml !== undefined ? { ...parsed, confirmations: [...parsed.confirmations, ...template.second.read(context.secondHtml, parsed)] } : parsed;
  const { sourceTitle, watch, ...parts } = template.render(release, context.url);
  const known = new Set(release.facts.map((f) => f.id));
  return parseBriefDocument(
    JSON.parse(
      JSON.stringify({
        schema: 1,
        eventKey: `${template.eventPrefix}:${release.period}`,
        lane: "A",
        template: { id: template.id, version: template.version },
        agency: template.agency,
        publishedUtc: context.publishedUtc,
        updatedUtc: context.publishedUtc,
        release: { releasedOn: release.releasedOn, referencePeriod: release.periodLabel, url: context.url },
        sources: [{ agency: template.agency, title: sourceTitle, url: context.url }],
        facts: release.facts,
        passages: release.passages,
        watch: watch.filter((w: SeriesWatch) => known.has(w.fact)),
        confirmations: release.confirmations,
        ...parts,
        revisions: [],
        verification: null,
      }),
    ),
  );
}
