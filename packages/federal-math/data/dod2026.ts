import { CHECKED_2026_12_22, CHECKED_2026_12_23, type Sourced } from "./source.ts";

/** Lower edges, in completed years, of the pay-table columns "2 or less", "Over 2", … "Over 26". */
export const BASIC_PAY_COLUMN_YEARS = [0, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26] as const;

const flat = (value: number, count: number): readonly number[] => Array.from({ length: count }, () => value);

/** The President's plan for 2027, sent to Congress on August 26, 2026. A law can still replace it. */
export const MILITARY_RAISE_PLAN_2027: Sourced<{ readonly e1ToE5Percent: number; readonly e6ToO3Percent: number; readonly o4AndAbovePercent: number }> = {
  source: {
    agency: "U.S. Congress",
    title: "Alternative Plan for Pay Adjustments, House Document 119-189",
    url: "https://www.govinfo.gov/content/pkg/CDOC-119hdoc189/html/CDOC-119hdoc189.htm",
    locator: "paragraph on 37 U.S.C. 1009(e)",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: { e1ToE5Percent: 7, e6ToO3Percent: 6, o4AndAbovePercent: 5 },
};

/** 2026 monthly basic pay. No grade listed here changes after "Over 26". */
export const MONTHLY_BASIC_PAY_2026: Sourced<
  Readonly<Record<"E-3" | "E-5" | "E-7" | "O-1" | "O-3" | "O-5", readonly number[]>>
> = {
  source: {
    agency: "Federal Register",
    title: "Adjustments of Certain Rates of Pay, Schedule 8 (Pay of the Uniformed Services)",
    url: "https://www.federalregister.gov/documents/2025/12/23/2025-23844/adjustments-of-certain-rates-of-pay",
    locator: "Schedule 8, Part I, monthly basic pay, effective January 1, 2026",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: {
    "E-3": [2_836.8, 3_015.0, ...flat(3_198.0, 13)],
    "E-5": [3_342.9, 3_598.2, 3_775.8, 3_946.8, 4_110.0, 4_299.9, 4_395.3, ...flat(4_421.7, 8)],
    "E-7": [
      3_932.1, 4_291.5, 4_456.2, 4_673.1, 4_843.8, 5_135.7, 5_300.4, 5_591.7, 5_835.0, 6_000.9, 6_177.3, 6_245.7, 6_475.2,
      6_598.2, 7_067.4,
    ],
    "O-1": [4_150.2, 4_320.0, ...flat(5_222.4, 13)],
    "O-3": [5_534.1, 6_273.9, 6_770.4, 7_382.7, 7_737.0, 8_125.5, 8_375.7, 8_788.2, ...flat(9_004.2, 7)],
    "O-5": [
      7_295.4, 8_218.2, 8_787.0, 8_894.1, 9_249.6, 9_461.4, 9_928.5, 10_271.7, 10_715.1, 11_391.3, 11_713.8, 12_032.7,
      ...flat(12_394.8, 3),
    ],
  },
};

export const BAS_MONTHLY_2026: Sourced<{ readonly enlisted: number; readonly officer: number }> = {
  source: {
    agency: "DoD DTMO",
    title: "Basic Allowance for Subsistence, 2026 rates",
    url: "https://myarmybenefits.us.army.mil/Benefit-Library/Federal-Benefits/Allowances?serv=121",
    locator: "2026 BAS rates, as published by the U.S. Army; dfas.mil refuses automated access",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: { enlisted: 476.95, officer: 328.48 },
};
