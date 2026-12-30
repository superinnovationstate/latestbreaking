import { at, CHECKED_2026_12_22, CHECKED_2026_12_23, type Sourced } from "./source.ts";

const SAI_GUIDE = {
  agency: "US Dept. of Education",
  title: "2026-27 Student Aid Index (SAI) and Pell Grant Eligibility Guide",
  url: "https://financialaidtoolkit.ed.gov/resources/202627StudentAidIndexSAIandPellGrantEligibilityGuide.pdf",
  checkedOnUtcDate: CHECKED_2026_12_22,
  checkedAgainst: "primary_document",
} as const;

/** Formula A, dependent students. */
export const SAI_FORMULA_A_2026_27: Sourced<{
  readonly incomeProtectionBySize: Readonly<Record<2 | 3 | 4 | 5 | 6, number>>;
  readonly incomeProtectionPerAdditional: number;
  readonly employmentAllowanceRate: number;
  readonly employmentAllowanceCap: number;
  readonly parentAssetRate: number;
  readonly studentIncomeProtection: number;
  readonly studentIncomeRate: number;
  readonly minimumSai: number;
  /** Table A5, highest row first: contribution = base + rate x (AAI - over). Below the last row it is the floor. */
  readonly parentContribution: readonly { readonly over: number; readonly base: number; readonly rate: number }[];
  readonly parentContributionFloor: number;
  readonly payroll: {
    readonly hiRate: number;
    readonly hiHighRate: number;
    readonly oasdiRate: number;
    readonly single: { readonly hiThreshold: number; readonly oasdiCap: number };
    readonly joint: { readonly hiThreshold: number; readonly oasdiCap: number };
  };
}> = {
  source: /* @__PURE__ */ at(SAI_GUIDE, "Formula A worksheet; Tables A1, A2 and A5 (pages 6-13)"),
  value: {
    incomeProtectionBySize: { 2: 29_190, 3: 36_330, 4: 44_880, 5: 52_950, 6: 61_930 },
    incomeProtectionPerAdditional: 6_990,
    employmentAllowanceRate: 0.35,
    employmentAllowanceCap: 5_000,
    parentAssetRate: 0.12,
    studentIncomeProtection: 11_770,
    studentIncomeRate: 0.5,
    minimumSai: -1_500,
    parentContribution: [
      { over: 43_900, base: 11_870, rate: 0.47 },
      { over: 38_400, base: 9_670, rate: 0.4 },
      { over: 32_800, base: 7_766, rate: 0.34 },
      { over: 27_300, base: 6_171, rate: 0.29 },
      { over: 21_800, base: 4_796, rate: 0.25 },
      { over: -8_500, base: -1_870, rate: 0.22 },
    ],
    parentContributionFloor: -1_870,
    payroll: {
      hiRate: 0.0145,
      hiHighRate: 0.0235,
      oasdiRate: 0.062,
      single: { hiThreshold: 200_000, oasdiCap: 168_600 },
      joint: { hiThreshold: 250_000, oasdiCap: 337_200 },
    },
  },
};

export const PELL_2026_27: Sourced<{
  readonly maximum: number;
  readonly minimum: number;
  readonly maxPellPovertyMultiple: { readonly singleParent: number; readonly notSingleParent: number };
  readonly minPellPovertyMultiple: { readonly singleParent: number; readonly notSingleParent: number };
}> = {
  source: {
    agency: "US Dept. of Education",
    title: "GEN-26-01, 2026-27 Federal Pell Grant maximum and minimum award amounts",
    url: "https://fsapartners.ed.gov/knowledge-center/library/dear-colleague-letters/2026-01-30/2026-27-federal-pell-grant-maximum-and-minimum-award-amounts",
    locator: "award amounts; poverty multiples from Steps 1 and 3 of the SAI guide",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    maximum: 7_395,
    minimum: 740,
    maxPellPovertyMultiple: { singleParent: 2.25, notSingleParent: 1.75 },
    minPellPovertyMultiple: { singleParent: 3.25, notSingleParent: 2.75 },
  },
};

export type IdrPlanType = "ibr_new_10pct" | "ibr_old_15pct" | "paye_10pct" | "icr_20pct";

export const IDR_PLANS_2026: Sourced<
  Readonly<Record<IdrPlanType, { readonly povertyMultiple: number; readonly share: number; readonly standardCap: "ten_year" | "none" }>>
> = {
  source: {
    agency: "Federal Register",
    title: "34 CFR 685.209, Income-driven repayment plans",
    url: "https://www.ecfr.gov/current/title-34/subtitle-B/chapter-VI/part-685/subpart-B/section-685.209",
    locator: "paragraph (f), payment amounts for IBR, PAYE and ICR",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    ibr_new_10pct: { povertyMultiple: 1.5, share: 0.1, standardCap: "ten_year" },
    ibr_old_15pct: { povertyMultiple: 1.5, share: 0.15, standardCap: "ten_year" },
    paye_10pct: { povertyMultiple: 1.5, share: 0.1, standardCap: "ten_year" },
    icr_20pct: { povertyMultiple: 1.0, share: 0.2, standardCap: "none" },
  },
};

/** Repayment Assistance Plan, open since July 1, 2026. The rate applies to all of AGI, not to a slice. */
export const RAP_2026: Sourced<{
  readonly lowIncomeCeiling: number;
  readonly lowIncomeAnnualBase: number;
  readonly bracketWidth: number;
  readonly maximumRatePercent: number;
  readonly monthlyReductionPerDependent: number;
  readonly minimumMonthlyPayment: number;
  readonly maximumPayments: number;
}> = {
  source: {
    agency: "Federal Register",
    title: "Pub. L. 119-21, section 82001 (Repayment Assistance Plan, 20 U.S.C. 1087e(q))",
    url: "https://www.govinfo.gov/content/pkg/PLAW-119publ21/html/PLAW-119publ21.htm",
    locator: "139 Stat. 342-345",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    lowIncomeCeiling: 10_000,
    lowIncomeAnnualBase: 120,
    bracketWidth: 10_000,
    maximumRatePercent: 10,
    monthlyReductionPerDependent: 50,
    minimumMonthlyPayment: 10,
    maximumPayments: 360,
  },
};
