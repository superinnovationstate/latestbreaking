/**
 * R3.13 "added value" and layout prerequisites for signing (T-25 / ops/compliance/adsense-11190248-policy-reading.md).
 * A page that is missing any of them cannot be signed and never carries ads.
 */
import type { PageSourceDocument } from "../../contracts/src/index.ts";

export const MIN_ANALYSIS_WORDS = 600;
export const MIN_WORKED_EXAMPLES = 3;
/** The first mobile ad may follow the third paragraph at the earliest (D34). */
export const MIN_PARAGRAPHS_BEFORE_MOBILE_AD = 3;

/** Only people can supply this one: an author, and a different reviewer whom the owner has registered (R3.13). */
export const REVIEW_PENDING = "a named author and a different named reviewer";

export function countAnalysisWords(page: PageSourceDocument): number {
  return page.blocks.reduce((n, b) => {
    const text = b.kind === "paragraph" ? b.text : b.kind === "callout" ? b.body : b.kind === "list" ? b.items.join(" ") : "";
    return n + text.split(/\s+/).filter(Boolean).length;
  }, 0);
}

/** Human-readable list of what still blocks a signature. Empty means the page may be signed. */
export function missingSigningPrerequisites(page: PageSourceDocument): readonly string[] {
  const missing: string[] = [];
  if (page.attribution.kind === "pending") missing.push(REVIEW_PENDING);
  const paragraphs = page.blocks.filter((b) => b.kind === "paragraph").length;
  if (paragraphs < MIN_PARAGRAPHS_BEFORE_MOBILE_AD) {
    missing.push(`at least ${MIN_PARAGRAPHS_BEFORE_MOBILE_AD} paragraphs (has ${paragraphs})`);
  }
  if (page.sources.length === 0) missing.push("at least one official source");
  if (page.plane === "utility_reference") {
    const words = countAnalysisWords(page);
    if (words < MIN_ANALYSIS_WORDS) missing.push(`at least ${MIN_ANALYSIS_WORDS} words of analysis (has ${words})`);
    const examples = page.workedExamples?.length ?? 0;
    if (examples < MIN_WORKED_EXAMPLES) missing.push(`at least ${MIN_WORKED_EXAMPLES} worked examples (has ${examples})`);
    if (!page.yearOverYear || page.yearOverYear.kind === "pending") missing.push("the change from last year");
    if (!page.calculator || page.calculator.fallbackRows.length === 0) missing.push("a calculator with a static reference table");
  }
  if (page.plane === "editorial_dispatch" && page.release?.kind !== "published") {
    missing.push("the facts of the release it covers");
  }
  return missing;
}
