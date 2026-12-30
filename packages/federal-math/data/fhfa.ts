import { CHECKED_2026_12_23, type ByRuleYear } from "./source.ts";

/** Baseline limits by number of units. The ceiling is 150% of the baseline by statute. */
export const CONFORMING_BASELINE: ByRuleYear<Readonly<Record<1 | 2 | 3 | 4, number>>> = {
  2026: {
    source: {
      agency: "FHFA",
      title: "Conforming Loan Limit Values for 2026, addendum",
      url: "https://www.fhfa.gov/document/d/cll/fhfa-cll-addendum-cy2026.pdf",
      locator: "national baseline, and limits for two-, three- and four-unit properties",
      checkedOnUtcDate: CHECKED_2026_12_23,
      checkedAgainst: "primary_document",
    },
    value: { 1: 832_750, 2: 1_066_250, 3: 1_288_800, 4: 1_601_750 },
  },
  2027: {
    source: {
      agency: "FHFA",
      title: "Conforming Loan Limit Values for 2027, addendum",
      url: "https://www.fhfa.gov/document/d/cll/fhfa-cll-addendum-cy2027.pdf",
      locator: "national baseline, and limits for two-, three- and four-unit properties",
      checkedOnUtcDate: CHECKED_2026_12_23,
      checkedAgainst: "primary_document",
    },
    value: { 1: 855_400, 2: 1_095_250, 3: 1_323_900, 4: 1_645_350 },
  },
};

export const HIGH_COST_CEILING_MULTIPLE = 1.5;
