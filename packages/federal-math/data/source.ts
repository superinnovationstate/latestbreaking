/** Provenance attached to every statutory constant (R3.13 / SEC-02). */
export interface DataSource {
  readonly agency: string;
  readonly title: string;
  readonly url: string;
  /** Where in the document the figures are. */
  readonly locator: string;
  /** UTC calendar date on which the constants were compared with the document. */
  readonly checkedOnUtcDate: string;
  /**
   * `primary_document`: compared with the agency's own text, which tests/unit/statutory-consistency.spec.ts
   * requires. `unconfirmed`: a value still being checked, so the tests fail until it is confirmed.
   */
  readonly checkedAgainst: "primary_document" | "unconfirmed";
}

/**
 * One place in a document that several constants come from. Calls are marked pure, so a calculator's bundle
 * keeps only the constants it uses, and a new figure for one page leaves the others' bytes alone (R3.13).
 */
export const at = (document: Omit<DataSource, "locator">, locator: string): DataSource => ({ ...document, locator });

export interface Sourced<T> {
  readonly source: DataSource;
  readonly value: T;
}

/**
 * Years with complete rules. Adding one here makes every annual constant below fail to compile until its
 * figures for that year are entered.
 */
export const RULE_YEARS = [2027, 2026] as const;
export type RuleYear = (typeof RULE_YEARS)[number];
export type ByRuleYear<T> = Readonly<Record<RuleYear, Sourced<T>>>;

export const CHECKED_2026_12_22 = "2026-12-22";
export const CHECKED_2026_12_23 = "2026-12-23";
