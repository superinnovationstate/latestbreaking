import { at, CHECKED_2026_12_22, CHECKED_2026_12_23, type ByRuleYear, type Sourced } from "./source.ts";

const NOTICE_2026 = {
  agency: "Federal Register",
  title: "SSA, Cost-of-Living Increase and Other Determinations for 2026",
  url: "https://www.federalregister.gov/documents/2025/11/03/2025-19763/cost-of-living-increase-and-other-determinations-for-2026",
  checkedOnUtcDate: CHECKED_2026_12_22,
  checkedAgainst: "primary_document",
} as const;

const NOTICE_2027 = {
  agency: "Federal Register",
  title: "SSA, Cost-of-Living Increase and Other Determinations for 2027",
  url: "https://www.federalregister.gov/documents/2026/10/26/2026-21796/cost-of-living-increase-and-other-determinations-for-2027",
  checkedOnUtcDate: CHECKED_2026_12_23,
  checkedAgainst: "primary_document",
} as const;

export const OASDI_WAGE_BASE: ByRuleYear<number> = {
  2026: { source: /* @__PURE__ */ at(NOTICE_2026, "contribution and benefit base"), value: 184_500 },
  2027: { source: /* @__PURE__ */ at(NOTICE_2027, "contribution and benefit base"), value: 192_300 },
};

export const PIA_BEND_POINTS: ByRuleYear<{ readonly first: number; readonly second: number }> = {
  2026: { source: /* @__PURE__ */ at(NOTICE_2026, "computing benefits after 1978"), value: { first: 1_286, second: 7_749 } },
  2027: { source: /* @__PURE__ */ at(NOTICE_2027, "computing benefits after 1978"), value: { first: 1_340, second: 8_077 } },
};

export const EARNINGS_TEST: ByRuleYear<{ readonly underFraAnnual: number; readonly yearOfFraAnnual: number }> = {
  2026: { source: /* @__PURE__ */ at(NOTICE_2026, "retirement earnings test exempt amounts"), value: { underFraAnnual: 24_480, yearOfFraAnnual: 65_160 } },
  2027: { source: /* @__PURE__ */ at(NOTICE_2027, "retirement earnings test exempt amounts"), value: { underFraAnnual: 25_560, yearOfFraAnnual: 67_920 } },
};

/** Third-quarter CPI-W averages and the resulting COLA, by the year the COLA takes effect. */
export const COLA_HISTORY: Sourced<
  readonly { readonly effectiveYear: number; readonly baseAverage: number; readonly currentAverage: number; readonly colaPercent: number }[]
> = {
  source: /* @__PURE__ */ at(NOTICE_2027, "COLA computation in this notice and in those for 2023-2026 (FR Docs. 2022-23073, 2023-23317, 2024-24871, 2025-19763)"),
  value: [
    { effectiveYear: 2023, baseAverage: 268.421, currentAverage: 291.901, colaPercent: 8.7 },
    { effectiveYear: 2024, baseAverage: 291.901, currentAverage: 301.236, colaPercent: 3.2 },
    { effectiveYear: 2025, baseAverage: 301.236, currentAverage: 308.729, colaPercent: 2.5 },
    { effectiveYear: 2026, baseAverage: 308.729, currentAverage: 317.265, colaPercent: 2.8 },
    { effectiveYear: 2027, baseAverage: 317.265, currentAverage: 328.746, colaPercent: 3.6 },
  ],
};
