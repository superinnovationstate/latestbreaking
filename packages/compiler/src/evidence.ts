/**
 * Evidence for the calculator pages and the Fact Sheet (SPEC_AMENDMENT_2026-12-23 B2, 2026-12-24 C5, NEWSROOM D1). No
 * person reviews these pages, so every text a reader sees has to say what it rests on: a passage in an official
 * document or file, figures from an agency's data service, arithmetic the tests repeat, or the page's own scope.
 * Release briefs carry their evidence in their own files (packages/newsroom/src/claims.ts).
 *
 * content/evidence.json is tied to the text by hash, so changing a paragraph means checking it again.
 * scripts/check-evidence.ts fetches the documents and confirms that each quoted passage is still there.
 */
import { assertNever, type PageSourceDocument } from "../../contracts/src/index.ts";
import { computeRawSha256Hex } from "../../signing/canonical.ts";
import { articleBlocks } from "./renderer.ts";

export interface Passage {
  /** A key of `documents`. */
  readonly document: string;
  readonly quote: string;
}

export type SentenceBasis =
  /** Each passage supports the sentence, alone or together with the others. */
  | { readonly official: readonly Passage[] }
  /** A key of `files`: a PDF, read once and then held to its exact bytes. */
  | { readonly file: string; readonly quote: string }
  /** Figures or arithmetic that the tests recompute from sourced constants, or what the calculator does. */
  | "calculation"
  /** Figures from the BLS public API, held in packages/federal-math/data/blsCpi.ts. */
  | "bls_data"
  /** A table built from sourced constants or by the page's own calculator. No cell is typed. */
  | "generated"
  /** A title or heading that names a subject. The text under it has its own evidence. Never a figure. */
  | "label"
  /** A definition, a consequence of the sentences around it, or what the page leaves out. Never a figure. */
  | "scope";

export interface EvidenceEntry {
  /** Which text of the page this is. Names come from surfacesOfPage. */
  readonly surface: string;
  /** The first words, so a person can find the paragraph. */
  readonly starts: string;
  readonly sha256: string;
  /** One for each sentence, in order. A table has one for the whole. */
  readonly sentences: readonly SentenceBasis[];
}

/** A figure an agency has still to publish, and how to notice that it has. */
export interface AwaitedFigure {
  readonly page: string;
  readonly figure: string;
  /** Words that will appear in this document once the figure is out. Absent when no page can be watched. */
  readonly url?: string;
  readonly appears?: string;
  /** The check fails from this UTC date on, so a watch that no longer works cannot stay silent. */
  readonly recheck_by: string;
}

export interface EvidenceLedger {
  readonly schema_version: 3;
  /** UTC calendar date on which every passage was last found in its document. */
  readonly checked_on_utc_date: string;
  readonly documents: Readonly<Record<string, string>>;
  readonly files: Readonly<Record<string, { readonly url: string; readonly sha256: string }>>;
  readonly pages: Readonly<Record<string, readonly EvidenceEntry[]>>;
  readonly awaiting: readonly AwaitedFigure[];
}

export const passagesOf = (entry: EvidenceEntry): readonly Passage[] =>
  entry.sentences.flatMap((basis) => (typeof basis === "object" && "official" in basis ? basis.official : []));

export interface PageSurface {
  /** title, description, lead, tool, reference, or the kind and place of a block: heading:3, paragraph:4. */
  readonly name: string;
  readonly text: string;
}

const tableText = (t: { readonly caption: string; readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly footnote?: string }): string =>
  [t.caption, t.headers.join(" | "), ...t.rows.map((r) => r.join(" | ")), ...(t.footnote ? [t.footnote] : [])].join("\n");

/** Every text of the page that states or names something, in reading order. Each needs one ledger entry. */
export function surfacesOfPage(page: PageSourceDocument): readonly PageSurface[] {
  const { calculator } = page;
  return [
    { name: "title", text: page.title },
    { name: "description", text: page.metaDescription },
    { name: "lead", text: page.leadSummary },
    ...(calculator
      ? [
          { name: "tool", text: calculator.title },
          { name: "reference", text: tableText({ caption: calculator.fallbackTableCaption, headers: calculator.fallbackHeaders, rows: calculator.fallbackRows }) },
        ]
      : []),
    ...articleBlocks({ ...page, relatedLinks: [] }).map((b, i): PageSurface => {
      const name = `${b.kind}:${i}`;
      switch (b.kind) {
        case "heading":
        case "paragraph":
          return { name, text: b.text };
        case "list":
          return { name, text: b.items.join("\n") };
        case "table":
          return { name, text: tableText(b) };
        case "formula":
          return { name, text: `${b.label}: ${b.expression}.\n${b.notes}` };
        case "callout":
          return { name, text: `${b.title}.\n${b.body}` };
        case "quote":
        case "link_list":
        case "cohort_links":
          throw new Error(`${page.urlPath} has a '${b.kind}' block, and the ledger has no way to vouch for one`);
        default:
          return assertNever(b);
      }
    }),
  ];
}

/** Tables count as one statement. Everything else is split where a reader would stop. */
export const statementsOf = (surface: PageSurface): readonly string[] => (/^(?:table:|reference$)/.test(surface.name) ? [surface.text] : sentencesOf(surface.text));

/** The sentences of a claim, in order. Every item of a list counts as at least one. */
export function sentencesOf(claim: string): readonly string[] {
  return claim.split("\n").flatMap((line) => {
    const sentences: string[] = [];
    let start = 0;
    for (const m of line.matchAll(/[.?!]["”)]?\s+(?!Eastern\b)(?=[A-Z0-9$“"(])/g)) {
      // The full stop in "U.S. Treasury", "Pub. L. 119-21" or "Treas. Reg." ends no sentence.
      if (/\b(?:U\.S|Pub|L|Treas|Reg|No)$/.test(line.slice(start, m.index))) continue;
      sentences.push(line.slice(start, m.index + m[0].length).trim());
      start = m.index + m[0].length;
    }
    return [...sentences, line.slice(start).trim()].filter((t) => t !== "");
  });
}

export const claimHash = (text: string): string => computeRawSha256Hex(text);
