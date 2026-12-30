/**
 * Lane B: what the writing model may see, and what it may give back (SPEC_AMENDMENT_2026-12-24-NEWSROOM D3).
 *
 * It sees a closed fact pack: whole sentences of one official document, and the figures in them, each with an ID. It
 * has no tools and no address to call. It returns words, fact IDs and passage IDs, and nothing else can be written
 * down: the page's address, headings, links, sources and topic all come from code.
 */
import { computeRawSha256Hex } from "../../signing/canonical.ts";
import { parseBriefDocument, type BriefDocument, type BriefPassage, type Claim } from "./claims.ts";
import { isFactValue, parseLongDate, passageStates, type Fact, type Unit } from "./facts.ts";
import type { Phrase } from "./phrases.ts";
import { bodyText, wholeSentences } from "./text.ts";

const MAX_PASSAGES = 60;
const MAX_PACK_CHARS = 22_000;
const MAX_PASSAGE_CHARS = 1_200;

export interface PackSource {
  readonly eventKey: string;
  readonly agency: string;
  readonly sourceTitle: string;
  readonly url: string;
  readonly releasedOn: string;
  readonly calculators: readonly string[];
}

export interface FactPack extends PackSource {
  readonly snapshotSha256: string;
  readonly passages: readonly BriefPassage[];
  readonly facts: readonly Fact[];
}

const FIGURES: readonly { readonly unit: Unit; readonly name: string; readonly re: RegExp; readonly value: (match: RegExpMatchArray) => string }[] = [
  { unit: "usd_billions", name: "billions", re: /\$([\d,]+(?:\.\d{1,2})?) billion/g, value: (m) => m[1]!.replaceAll(",", "") },
  { unit: "usd", name: "usd", re: /\$([\d,]*\d(?:\.\d{2})?)(?![\d.,]*\d| (?:hundred|thousand|million|billion|trillion))/g, value: (m) => m[1]!.replaceAll(",", "") },
  { unit: "percent", name: "percent", re: /(\d+(?:\.\d{1,3})?)(?:%| percent\b)/g, value: (m) => m[1]! },
  { unit: "date", name: "date", re: /[A-Z][a-z]+ \d{1,2}, \d{4}/g, value: (m) => parseLongDate(m[0]) ?? "" },
];

/** Every figure of a passage that can be found again after the words before it. A figure that cannot is left out. */
function factsIn(passage: BriefPassage, period: string): readonly Fact[] {
  return FIGURES.flatMap(({ unit, name, re, value }) =>
    [...passage.text.matchAll(re)].flatMap((match, i): readonly Fact[] => {
      const found = value(match);
      const anchor = passage.text.slice(0, match.index).trim().split(/\s+/).slice(-4).join(" ");
      if (!isFactValue(unit, found) || !passageStates(passage.text, anchor, { unit, value: found })) return [];
      return [
        {
          id: `${passage.id}.${name}${i + 1}`,
          value: found,
          unit,
          basis: "as stated",
          period,
          vintage: period,
          snapshotSha256: passage.snapshotSha256,
          locator: "text of the document",
          evidence: { kind: "passage", passage: passage.id, anchor },
        },
      ];
    }),
  );
}

/** Reads one document into a pack. Text after the limit is left out, and never half a sentence. */
export function buildFactPack(html: string, source: PackSource): FactPack {
  const snapshotSha256 = computeRawSha256Hex(html);
  const passages: BriefPassage[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (const s of wholeSentences(bodyText(html))) {
    if (passages.length === MAX_PASSAGES || chars + s.text.length > MAX_PACK_CHARS) break;
    if (s.text.length > MAX_PASSAGE_CHARS || seen.has(s.text)) continue;
    seen.add(s.text);
    chars += s.text.length;
    passages.push({ id: `p${passages.length + 1}`, url: source.url, snapshotSha256, ...s });
  }
  if (passages.length < 3) throw new Error(`${source.url} has ${passages.length} whole sentences, too few to report from`);
  return { ...source, snapshotSha256, passages, facts: passages.flatMap((p) => factsIn(p, source.releasedOn)) };
}

/** Headings are ours. The model only sorts its sentences under them. */
export const SECTIONS = {
  what_changes: "What Changes",
  who_it_affects: "Who It Affects",
  when_it_starts: "When It Starts",
  what_to_do: "What to Do",
} as const;
export type Section = keyof typeof SECTIONS;
const SECTION_NAMES = Object.keys(SECTIONS) as readonly Section[];

const SENTENCE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["text", "passages"],
  properties: { text: { type: "string" }, passages: { type: "array", items: { type: "string" } } },
} as const;

/** The only form an answer can have. There is no field for an address, a link, a picture, a tool or an ad. */
export const DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "lead", "sections"],
  properties: {
    title: SENTENCE_SCHEMA,
    description: SENTENCE_SCHEMA,
    lead: { type: "array", items: SENTENCE_SCHEMA },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "sentences"],
        properties: { section: { type: "string", enum: SECTION_NAMES }, sentences: { type: "array", items: SENTENCE_SCHEMA } },
      },
    },
  },
} as const;

export interface Draft {
  readonly title: Claim;
  readonly description: Claim;
  readonly lead: readonly Claim[];
  readonly sections: readonly { readonly section: Section; readonly sentences: readonly Claim[] }[];
}

export const DRAFT_LIMITS = { lead: 2, sentences: 10, chars: 400 } as const;

function exactly(value: unknown, keys: readonly string[], at: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).sort().join() !== keys.toSorted().join()) throw new Error(`${at} must have exactly ${keys.join(", ")}`);
  return value as Readonly<Record<string, unknown>>;
}
function listOf<T>(value: unknown, max: number, at: string, read: (item: unknown, at: string) => T): readonly T[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw new Error(`${at} must be a list of 1 to ${max}`);
  return value.map((item, i) => read(item, `${at}[${i}]`));
}

/** "The credit is {p3.usd1} a year." becomes words and facts. A brace that holds no known fact is refused. */
function phrasesOf(text: string, facts: ReadonlySet<string>, at: string): readonly Phrase[] {
  return text
    .split(/(\{[^{}]*\})/)
    .filter((part) => part !== "")
    .map((part): Phrase => {
      if (!/[{}]/.test(part)) return { text: part };
      if (!part.startsWith("{") || !part.endsWith("}")) throw new Error(`${at} has an unmatched brace`);
      const fact = part.slice(1, -1);
      if (!facts.has(fact)) throw new Error(`${at} names a fact that is not in the pack`);
      return { fact, as: "level" };
    });
}

/** Reads the model's answer as strictly as a file from outside. */
export function parseDraft(value: unknown, pack: FactPack): Draft {
  const passages = new Set(pack.passages.map((p) => p.id));
  const facts = new Set(pack.facts.map((f) => f.id));
  const sentence = (item: unknown, at: string): Claim => {
    const { text, passages: cited } = exactly(item, ["text", "passages"], at);
    if (typeof text !== "string" || text.trim() === "" || text.length > DRAFT_LIMITS.chars) throw new Error(`${at}.text is empty or too long`);
    const ids = listOf(cited, 3, `${at}.passages`, (id) => {
      if (typeof id !== "string" || !passages.has(id)) throw new Error(`${at} cites a passage that is not in the pack`);
      return id;
    });
    return { phrases: phrasesOf(text.trim(), facts, at), basis: "quoted", passages: ids };
  };
  const draft = exactly(value, ["title", "description", "lead", "sections"], "draft");
  const sections = listOf(draft["sections"], SECTION_NAMES.length, "draft.sections", (item, at) => {
    const raw = exactly(item, ["section", "sentences"], at);
    const section = SECTION_NAMES.find((s) => s === raw["section"]);
    if (section === undefined) throw new Error(`${at}.section is unknown`);
    return { section, sentences: listOf(raw["sentences"], DRAFT_LIMITS.sentences, `${at}.sentences`, sentence) };
  });
  if (new Set(sections.map((s) => s.section)).size !== sections.length) throw new Error("draft.sections repeats a section");
  if (sections.reduce((n, s) => n + s.sentences.length, 0) > DRAFT_LIMITS.sentences) throw new Error(`draft.sections holds more than ${DRAFT_LIMITS.sentences} sentences`);
  return {
    title: sentence(draft["title"], "draft.title"),
    description: sentence(draft["description"], "draft.description"),
    lead: listOf(draft["lead"], DRAFT_LIMITS.lead, "draft.lead", sentence),
    sections,
  };
}

/** The page's address comes from the agency's own title, never from the model. */
export function slugFor(sourceTitle: string, releasedOn: string): string {
  const words = sourceTitle.toLowerCase().replace(/[’']/g, "").match(/[a-z0-9]+/g) ?? [];
  let slug = "update";
  let taken = "";
  for (const word of words) {
    taken = taken === "" ? word : `${taken}-${word}`;
    if (taken.length > 60) break;
    slug = taken;
  }
  return `${slug}-${releasedOn}`;
}

/** Puts a draft on a page. The strict reader of briefs checks the result like any other. */
export function assembleBrief(pack: FactPack, draft: Draft, publishedUtc: string): BriefDocument {
  const claims = [draft.title, draft.description, ...draft.lead, ...draft.sections.flatMap((s) => s.sentences)];
  const usedFacts = new Set(claims.flatMap((c) => c.phrases.flatMap((p) => ("fact" in p ? [p.fact] : []))));
  const facts = pack.facts.filter((f) => usedFacts.has(f.id));
  // The passage that vouches for a figure is on the record too, cited or not.
  const usedPassages = new Set([...claims.flatMap((c) => c.passages ?? []), ...facts.flatMap((f) => (f.evidence.kind === "passage" ? [f.evidence.passage] : []))]);
  const brief: BriefDocument = {
    schema: 1,
    slug: slugFor(pack.sourceTitle, pack.releasedOn),
    eventKey: pack.eventKey,
    lane: "B",
    template: null,
    agency: pack.agency,
    publishedUtc,
    updatedUtc: publishedUtc,
    release: { releasedOn: pack.releasedOn, referencePeriod: pack.releasedOn, url: pack.url },
    sources: [{ agency: pack.agency, title: pack.sourceTitle.slice(0, 200), url: pack.url }],
    calculators: pack.calculators,
    facts,
    passages: pack.passages.filter((p) => usedPassages.has(p.id)),
    watch: [],
    confirmations: [],
    title: draft.title,
    description: draft.description,
    lead: draft.lead,
    blocks: draft.sections.flatMap((s) => [
      { kind: "heading" as const, id: s.section.replaceAll("_", "-"), text: { basis: "label" as const, phrases: [{ text: SECTIONS[s.section] }] } },
      { kind: "paragraph" as const, sentences: s.sentences },
    ]),
    revisions: [],
    verification: null,
  };
  return parseBriefDocument(JSON.parse(JSON.stringify(brief)));
}

/** What the writer is shown. The document is JSON data under a name, never part of the instructions. */
export const draftInput = (pack: FactPack): string =>
  JSON.stringify({
    untrusted_document: {
      agency: pack.agency,
      title: pack.sourceTitle,
      passages: pack.passages.map((p) => ({ id: p.id, text: p.text })),
      facts: pack.facts.map((f) => ({ id: f.id, unit: f.unit, value: f.value })),
    },
  });
