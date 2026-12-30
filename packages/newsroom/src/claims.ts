/**
 * A brief as data (SPEC_AMENDMENT_2026-12-24-NEWSROOM D1). Every text a reader can see is a claim with a basis, so a
 * surface without evidence cannot be written down. `parseBriefDocument` is the only way in: it refuses unknown
 * fields, so nothing in a JSON file can reach the page unnoticed, and nothing in it is ever executed.
 */
import { REVISION_CLASSES, type RevisionClass } from "../../contracts/src/types.ts";
import { computeRawSha256Hex } from "../../signing/canonical.ts";
import { DERIVED_OPS, UNITS, isFactValue, type Fact, type FactEvidence, type Unit } from "./facts.ts";
import { CHANGE_FORMS, renderPhrases, type FactLookup, type Phrase } from "./phrases.ts";

export const CLAIM_BASES = ["quoted", "computed", "definition", "label"] as const;
/**
 * quoted: the passages say it. computed: typed facts say it. definition: what a term means, or what the brief leaves
 * out, and never a figure. label: a heading or a column name, which asserts nothing.
 */
export type ClaimBasis = (typeof CLAIM_BASES)[number];

export interface Claim {
  readonly phrases: readonly Phrase[];
  readonly basis: ClaimBasis;
  /** Ids in `passages`. Present only on quoted claims. */
  readonly passages?: readonly string[];
}

/** One whole sentence of an official document. */
export interface BriefPassage {
  readonly id: string;
  readonly url: string;
  readonly snapshotSha256: string;
  /** Offsets into bodyText() of the snapshot. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export type BriefBlock =
  | { readonly kind: "heading"; readonly id: string; readonly text: Claim }
  | { readonly kind: "paragraph"; readonly sentences: readonly Claim[] }
  | { readonly kind: "list"; readonly items: readonly Claim[] }
  | {
      readonly kind: "table";
      readonly caption: Claim;
      readonly headers: readonly Claim[];
      readonly rows: readonly (readonly Claim[])[];
      readonly footnote: readonly Claim[];
    };

export interface Revision {
  readonly class: RevisionClass;
  readonly note: string;
  readonly atUtc: string;
  /** The figure that changed, with the value readers saw before. */
  readonly change?: { readonly fact: string; readonly was: string; readonly now: string };
}

/** How the figure is checked against a second official service, and how a later revision is noticed. */
export interface SeriesWatch {
  readonly fact: string;
  readonly series: string;
  readonly measure: "level" | "percent_change" | "change_thousands";
  readonly period: string;
  /** Absent for a level. */
  readonly from?: string;
}

export interface Confirmation {
  readonly fact: string;
  readonly value: string;
  readonly surface: string;
}

export interface Verification {
  readonly contentSha256: string;
  readonly promptSha256: string;
  readonly models: readonly string[];
  readonly canaryPassed: boolean;
}

export interface BriefDocument {
  readonly schema: 1;
  /** Permanent. */
  readonly slug: string;
  readonly eventKey: string;
  /** A: typed facts in a fixed template. B: written by a model from a closed fact pack. archive: written before both lanes. */
  readonly lane: "A" | "B" | "archive";
  readonly template: { readonly id: string; readonly version: number } | null;
  readonly agency: string;
  readonly publishedUtc: string;
  readonly updatedUtc: string;
  readonly release: { readonly releasedOn: string; readonly referencePeriod: string; readonly url: string };
  readonly sources: readonly { readonly agency: string; readonly title: string; readonly url: string }[];
  /** Slugs of calculators this release matters for. They come from code, never from a model. */
  readonly calculators: readonly string[];
  readonly facts: readonly Fact[];
  readonly passages: readonly BriefPassage[];
  readonly watch: readonly SeriesWatch[];
  /** Check 6: the headline figures, as a second official surface prints them. */
  readonly confirmations: readonly Confirmation[];
  readonly title: Claim;
  readonly description: Claim;
  readonly lead: readonly Claim[];
  readonly blocks: readonly BriefBlock[];
  readonly supersedes?: string;
  readonly revisions: readonly Revision[];
  readonly verification: Verification | null;
}

export const BRIEF_LIMITS = { bytes: 200_000, facts: 200, passages: 80, blocks: 60, sentences: 12, rows: 40, columns: 8, phrases: 24, text: 600, revisions: 100 } as const;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FACT_ID_RE = /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Printable text on one line. Markup is escaped later, so this only keeps control and invisible characters out. */
const HIDDEN_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;

type Json = Readonly<Record<string, unknown>>;

/** Reads one object field by field and remembers which fields were asked for. */
function openObject(value: unknown, at: string) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${at} must be an object`);
  const source = value as Json;
  const seen = new Set<string>();
  const has = (key: string): boolean => Object.hasOwn(source, key);
  const raw = (key: string): unknown => {
    seen.add(key);
    if (!has(key)) throw new Error(`${at}.${key} is missing`);
    return source[key];
  };
  return {
    at,
    has,
    raw,
    string(key: string, re?: RegExp, max = 400): string {
      const v = raw(key);
      if (typeof v !== "string" || v.length === 0 || v.length > max || HIDDEN_RE.test(v) || (re && !re.test(v))) throw new Error(`${at}.${key} is not valid`);
      return v;
    },
    oneOf<T extends string>(key: string, allowed: readonly T[]): T {
      const v = raw(key);
      const found = allowed.find((x) => x === v);
      if (found === undefined) throw new Error(`${at}.${key} must be one of ${allowed.join(", ")}`);
      return found;
    },
    integer(key: string): number {
      const v = raw(key);
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new Error(`${at}.${key} must be a whole number`);
      return v;
    },
    bool(key: string): boolean {
      const v = raw(key);
      if (typeof v !== "boolean") throw new Error(`${at}.${key} must be true or false`);
      return v;
    },
    list: <T>(key: string, max: number, read: (item: unknown, itemAt: string) => T): readonly T[] => readList(raw(key), `${at}.${key}`, max, read),
    object: <T>(key: string, read: (r: Reader) => T): T => readObject(raw(key), `${at}.${key}`, read),
    end(): void {
      const unknown = Object.keys(source).filter((k) => !seen.has(k));
      if (unknown.length > 0) throw new Error(`${at} has unknown fields: ${unknown.join(", ")}`);
    },
  };
}
type Reader = ReturnType<typeof openObject>;

function readObject<T>(value: unknown, at: string, read: (r: Reader) => T): T {
  const reader = openObject(value, at);
  const result = read(reader);
  reader.end();
  return result;
}

function readList<T>(value: unknown, at: string, max: number, read: (value: unknown, at: string) => T): readonly T[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${at} must be a list of at most ${max}`);
  return value.map((v, i) => read(v, `${at}[${i}]`));
}

const plainString = (value: unknown, at: string): string => {
  if (typeof value !== "string" || value === "" || value.length > 200 || HIDDEN_RE.test(value)) throw new Error(`${at} must be text`);
  return value;
};

function readUrl(r: Reader, key: string): string {
  const url = new URL(r.string(key, /^https:\/\/[^\s"'<>\\]+$/));
  if (url.username !== "" || url.password !== "" || url.port !== "" || !/\.(?:gov|mil)$/.test(url.hostname)) throw new Error(`${r.at}.${key} must be an https address of a U.S. government site`);
  return url.href;
}

function readPhrase(value: unknown, at: string): Phrase {
  return readObject(value, at, (r): Phrase => {
    if (r.has("text")) return { text: r.string("text", undefined, BRIEF_LIMITS.text) };
    const fact = r.string("fact", FACT_ID_RE);
    const as = r.oneOf("as", ["level", "size", "change"] as const);
    const capital = r.has("capital") && r.bool("capital") ? ({ capital: true } as const) : {};
    return as === "change" ? { fact, as, form: r.oneOf("form", Object.keys(CHANGE_FORMS) as (keyof typeof CHANGE_FORMS)[]), ...capital } : { fact, as, ...capital };
  });
}

function readClaim(value: unknown, at: string): Claim {
  return readObject(value, at, (r) => {
    const phrases = r.list("phrases", BRIEF_LIMITS.phrases, readPhrase);
    if (phrases.length === 0) throw new Error(`${at} says nothing`);
    const basis = r.oneOf("basis", CLAIM_BASES);
    if (basis !== "quoted") return { phrases, basis };
    const passages = r.list("passages", 8, plainString);
    if (passages.length === 0) throw new Error(`${at} is quoted from nothing`);
    return { phrases, basis, passages };
  });
}

const readClaims = (r: Reader, key: string, max: number, least = 1): readonly Claim[] => {
  const claims = r.list(key, max, readClaim);
  if (claims.length < least) throw new Error(`${r.at}.${key} is empty`);
  return claims;
};

function readBlock(value: unknown, at: string): BriefBlock {
  return readObject(value, at, (r): BriefBlock => {
    const kind = r.oneOf("kind", ["heading", "paragraph", "list", "table"] as const);
    switch (kind) {
      case "heading":
        return { kind, id: r.string("id", SLUG_RE, 60), text: r.object("text", (c) => readClaimBody(c)) };
      case "paragraph":
        return { kind, sentences: readClaims(r, "sentences", BRIEF_LIMITS.sentences) };
      case "list":
        return { kind, items: readClaims(r, "items", BRIEF_LIMITS.rows) };
      case "table": {
        const headers = readClaims(r, "headers", BRIEF_LIMITS.columns, 2);
        const rows = r.list("rows", BRIEF_LIMITS.rows, (row, rowAt) => {
          const cells = readList(row, rowAt, BRIEF_LIMITS.columns, readClaim);
          if (cells.length !== headers.length) throw new Error(`${rowAt} has ${cells.length} cells under ${headers.length} headers`);
          return cells;
        });
        if (rows.length === 0) throw new Error(`${at}.rows is empty`);
        return { kind, caption: r.object("caption", readClaimBody), headers, rows, footnote: readClaims(r, "footnote", 6, 0) };
      }
      default: {
        const never: never = kind;
        throw new Error(`Unknown block ${String(never)}`);
      }
    }
  });
}

/** For claims that sit directly under a named key. */
function readClaimBody(r: Reader): Claim {
  const phrases = r.raw("phrases");
  const basis = r.raw("basis");
  return readClaim({ phrases, basis, ...(r.has("passages") ? { passages: r.raw("passages") } : {}) }, r.at);
}

function readEvidence(r: Reader): FactEvidence {
  const kind = r.oneOf("kind", ["release", "passage", "derived"] as const);
  if (kind === "release") return { kind };
  if (kind === "passage") return { kind, passage: r.string("passage"), anchor: r.string("anchor") };
  return { kind, op: r.oneOf("op", DERIVED_OPS), of: r.list("of", 12, plainString) };
}

function readFact(value: unknown, at: string): Fact {
  return readObject(value, at, (r) => {
    const id = r.string("id", FACT_ID_RE, 80);
    const unit: Unit = r.oneOf("unit", UNITS);
    const factValue = r.string("value", undefined, 80);
    if (!isFactValue(unit, factValue)) throw new Error(`${at}.value '${factValue}' is not a ${unit}`);
    return {
      id,
      value: factValue,
      unit,
      basis: r.string("basis"),
      period: r.string("period", undefined, 40),
      vintage: r.string("vintage", DATE_RE),
      snapshotSha256: r.string("snapshotSha256", HEX64_RE),
      locator: r.string("locator"),
      evidence: r.object("evidence", readEvidence),
    };
  });
}

function readRevision(value: unknown, at: string): Revision {
  return readObject(value, at, (r) => ({
    class: r.oneOf("class", REVISION_CLASSES),
    note: r.string("note", undefined, BRIEF_LIMITS.text),
    atUtc: r.string("atUtc", UTC_RE),
    ...(r.has("change") ? { change: r.object("change", (c) => ({ fact: c.string("fact", FACT_ID_RE), was: c.string("was"), now: c.string("now") })) } : {}),
  }));
}

export function parseBriefDocument(value: unknown): BriefDocument {
  return readObject(value, "brief", (r): BriefDocument => {
    if (r.raw("schema") !== 1) throw new Error("brief.schema must be 1");
    return {
      schema: 1,
      slug: r.string("slug", SLUG_RE, 80),
      eventKey: r.string("eventKey", /^[A-Za-z0-9][A-Za-z0-9:._/-]*$/, 200),
      lane: r.oneOf("lane", ["A", "B", "archive"] as const),
      template: r.raw("template") === null ? null : r.object("template", (t) => ({ id: t.string("id", SLUG_RE), version: t.integer("version") })),
      agency: r.string("agency"),
      publishedUtc: r.string("publishedUtc", UTC_RE),
      updatedUtc: r.string("updatedUtc", UTC_RE),
      release: r.object("release", (x) => ({ releasedOn: x.string("releasedOn", DATE_RE), referencePeriod: x.string("referencePeriod"), url: readUrl(x, "url") })),
      sources: r.list("sources", 10, (v, at) => readObject(v, at, (x) => ({ agency: x.string("agency"), title: x.string("title"), url: readUrl(x, "url") }))),
      calculators: r.list("calculators", 4, plainString),
      facts: r.list("facts", BRIEF_LIMITS.facts, readFact),
      passages: r.list("passages", BRIEF_LIMITS.passages, (v, at) =>
        readObject(v, at, (x) => ({
          id: x.string("id", FACT_ID_RE),
          url: readUrl(x, "url"),
          snapshotSha256: x.string("snapshotSha256", HEX64_RE),
          start: x.integer("start"),
          end: x.integer("end"),
          text: x.string("text", undefined, 2_000),
        })),
      ),
      watch: r.list("watch", 20, (v, at) =>
        readObject(v, at, (x) => ({
          fact: x.string("fact", FACT_ID_RE),
          series: x.string("series", /^[A-Z0-9]{5,20}$/),
          measure: x.oneOf("measure", ["level", "percent_change", "change_thousands"] as const),
          period: x.string("period", /^\d{4}-\d{2}$/),
          ...(x.has("from") ? { from: x.string("from", /^\d{4}-\d{2}$/) } : {}),
        })),
      ),
      confirmations: r.list("confirmations", 8, (v, at) => readObject(v, at, (x) => ({ fact: x.string("fact", FACT_ID_RE), value: x.string("value"), surface: x.string("surface") }))),
      title: r.object("title", readClaimBody),
      description: r.object("description", readClaimBody),
      lead: readClaims(r, "lead", 4),
      blocks: r.list("blocks", BRIEF_LIMITS.blocks, readBlock),
      ...(r.has("supersedes") ? { supersedes: r.string("supersedes", SLUG_RE) } : {}),
      revisions: r.list("revisions", BRIEF_LIMITS.revisions, readRevision),
      verification:
        r.raw("verification") === null
          ? null
          : r.object("verification", (x) => ({
              contentSha256: x.string("contentSha256", HEX64_RE),
              promptSha256: x.string("promptSha256", HEX64_RE),
              models: x.list("models", 4, plainString),
              canaryPassed: x.bool("canaryPassed"),
            })),
    };
  });
}

export function readBriefFile(name: string, bytes: Uint8Array): BriefDocument {
  if (bytes.byteLength > BRIEF_LIMITS.bytes) throw new Error(`${name} is larger than ${BRIEF_LIMITS.bytes} bytes`);
  const doc = parseBriefDocument(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (name !== `${doc.slug}.json`) throw new Error(`${name} holds the brief '${doc.slug}'`);
  return doc;
}

export interface Surface {
  /** title, description, lead:0, block:3, block:3:1, caption:2, header:2:0, cell:2:1:0, footnote:2:0 */
  readonly name: string;
  readonly claim: Claim;
  readonly text: string;
}

export const factsById = (doc: Pick<BriefDocument, "facts">): FactLookup => new Map(doc.facts.map((f) => [f.id, f]));

/** Every text of the brief that a reader or a search engine sees, with what it rests on. */
export function surfacesOf(doc: BriefDocument): readonly Surface[] {
  const facts = factsById(doc);
  const surface = (name: string, claim: Claim): Surface => ({ name, claim, text: renderPhrases(claim.phrases, facts) });
  return [
    surface("title", doc.title),
    surface("description", doc.description),
    ...doc.lead.map((c, i) => surface(`lead:${i}`, c)),
    ...doc.blocks.flatMap((b, i): readonly Surface[] => {
      switch (b.kind) {
        case "heading":
          return [surface(`block:${i}`, b.text)];
        case "paragraph":
          return b.sentences.map((c, j) => surface(`block:${i}:${j}`, c));
        case "list":
          return b.items.map((c, j) => surface(`block:${i}:${j}`, c));
        case "table":
          return [
            surface(`caption:${i}`, b.caption),
            ...b.headers.map((c, j) => surface(`header:${i}:${j}`, c)),
            ...b.rows.flatMap((row, y) => row.map((c, x) => surface(`cell:${i}:${y}:${x}`, c))),
            ...b.footnote.map((c, j) => surface(`footnote:${i}:${j}`, c)),
          ];
        default: {
          const never: never = b;
          throw new Error(`Unknown block ${JSON.stringify(never)}`);
        }
      }
    }),
  ];
}

/** What the checks vouched for. Dates and revision notes may change later without a new check. */
export function briefContentHash(doc: BriefDocument): string {
  const { slug, eventKey, facts, passages, title, description, lead, blocks, sources, calculators } = doc;
  return computeRawSha256Hex(JSON.stringify([slug, eventKey, facts, passages, title, description, lead, blocks, sources, calculators]));
}

export const text = (value: string): Phrase => ({ text: value });
export const label = (...phrases: readonly (Phrase | string)[]): Claim => ({ phrases: phrases.map((p) => (typeof p === "string" ? { text: p } : p)), basis: "label" });
export const computed = (...phrases: readonly (Phrase | string)[]): Claim => ({ ...label(...phrases), basis: "computed" });
export const definition = (...phrases: readonly (Phrase | string)[]): Claim => ({ ...label(...phrases), basis: "definition" });
export const quoted = (passages: readonly string[], ...phrases: readonly (Phrase | string)[]): Claim => ({ ...label(...phrases), basis: "quoted", passages });
export const level = (fact: string): Phrase => ({ fact, as: "level" });
export const size = (fact: string): Phrase => ({ fact, as: "size" });
export const change = (fact: string, form: keyof typeof CHANGE_FORMS): Phrase => ({ fact, as: "change", form });
