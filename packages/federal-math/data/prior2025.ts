/**
 * 2025 values for the "Change From Last Year" tables whose 2027 figures the agencies have not published yet.
 * Calculators never read this file.
 */
import { CHECKED_2026_12_23, type Sourced } from "./source.ts";

const CHECKED = { checkedOnUtcDate: CHECKED_2026_12_23, checkedAgainst: "primary_document" } as const;

export const STANDARD_MILEAGE_2025: Sourced<{ readonly business: number; readonly medicalOrMoving: number; readonly charity: number }> = {
  source: {
    ...CHECKED,
    agency: "IRS",
    title: "Notice 2025-5, standard mileage rates for 2025",
    url: "https://www.irs.gov/pub/irs-drop/n-25-05.pdf",
    locator: "section 3",
  },
  value: { business: 0.7, medicalOrMoving: 0.21, charity: 0.14 },
};

/** 2025-26 need analysis, for comparison with SAI_FORMULA_A_2026_27. */
export const NEED_ANALYSIS_2025_26: Sourced<{
  readonly incomeProtectionBySize: Readonly<Record<2 | 3 | 4 | 5 | 6, number>>;
  readonly studentIncomeProtection: number;
  readonly employmentAllowanceCap: number;
  readonly topRateStartsAt: number;
}> = {
  source: {
    ...CHECKED,
    agency: "Federal Register",
    title: "Federal Need Analysis Methodology for the 2025-26 Award Year",
    url: "https://www.federalregister.gov/documents/2024/09/03/2024-19670/federal-need-analysis-methodology-for-the-2025-26-award-year-federal-pell-grant-federal-work-study",
    locator: "sections 1, 4 and 5",
  },
  value: {
    incomeProtectionBySize: { 2: 28_530, 3: 35_510, 4: 43_870, 5: 51_750, 6: 60_540 },
    studentIncomeProtection: 11_510,
    employmentAllowanceCap: 4_890,
    topRateStartsAt: 42_900,
  },
};

/** Step 1 of each grade. All ten locality percentages this site lists are the same in both years. */
export const GS_STEP_1_BASE_2025: Sourced<readonly number[]> = {
  source: {
    ...CHECKED,
    agency: "OPM",
    title: "Salary Table 2025-GS",
    url: "https://www.opm.gov/policy-data-oversight/pay-leave/salaries-wages/salary-tables/25Tables/html/GS.aspx",
    locator: "step 1 column, grades 1-15",
  },
  value: [22_360, 25_142, 27_434, 30_795, 34_454, 38_407, 42_679, 47_265, 52_205, 57_489, 63_163, 75_706, 90_025, 106_382, 125_133],
};

export const EXECUTIVE_LEVEL_IV_2025: Sourced<number> = {
  source: {
    ...CHECKED,
    agency: "Federal Register",
    title: "Adjustments of Certain Rates of Pay, Schedule 5 (Executive Schedule), 2025",
    url: "https://www.federalregister.gov/documents/2024/12/30/2024-31466/adjustments-of-certain-rates-of-pay",
    locator: "Schedule 5, Level IV",
  },
  value: 195_200,
};

/** Monthly basic pay from April 1, 2025, in the columns of BASIC_PAY_COLUMN_YEARS. */
export const MONTHLY_BASIC_PAY_APRIL_2025: Sourced<
  Readonly<Record<"E-3" | "E-5" | "E-7" | "O-1" | "O-3" | "O-5", { readonly over4: number; readonly over8: number }>>
> = {
  source: {
    ...CHECKED,
    agency: "Federal Register",
    title: "Servicemember Quality of Life Improvement and NDAA for Fiscal Year 2025, Pub. L. 118-159, section 601",
    url: "https://www.govinfo.gov/content/pkg/PLAW-118publ159/html/PLAW-118publ159.htm",
    locator: "138 Stat. 1925-1932, rates effective April 1, 2025",
  },
  value: {
    "E-3": { over4: 3_081.0, over8: 3_081.0 },
    "E-5": { over4: 3_802.2, over8: 4_142.4 },
    "E-7": { over4: 4_502.1, over8: 4_947.6 },
    "O-1": { over4: 5_031.3, over8: 5_031.3 },
    "O-3": { over4: 7_112.4, over8: 7_827.9 },
    "O-5": { over4: 8_568.6, over8: 9_114.9 },
  },
};
