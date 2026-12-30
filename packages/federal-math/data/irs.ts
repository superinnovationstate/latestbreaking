import { at, CHECKED_2026_12_22, CHECKED_2026_12_23, type ByRuleYear, type DataSource, type Sourced } from "./source.ts";

type Status = "single" | "married_filing_jointly" | "married_filing_separately" | "head_of_household";
type ByStatus<T> = Readonly<Record<Status, T>>;

const REV_PROC_2026: Omit<DataSource, "locator"> = {
  agency: "IRS",
  title: "Rev. Proc. 2025-32 (tax year 2026 inflation-adjusted items)",
  url: "https://www.irs.gov/pub/irs-drop/rp-25-32.pdf",
  checkedOnUtcDate: CHECKED_2026_12_22,
  checkedAgainst: "primary_document",
};

const REV_PROC_2027: Omit<DataSource, "locator"> = {
  agency: "IRS",
  title: "Rev. Proc. 2026-35 (tax year 2027 inflation-adjusted items)",
  url: "https://www.irs.gov/pub/irs-drop/rp-26-35.pdf",
  checkedOnUtcDate: CHECKED_2026_12_23,
  checkedAgainst: "primary_document",
};

const INF = Number.POSITIVE_INFINITY;

/** Upper bound of each bracket, paired with INCOME_TAX_RATES. */
export const INCOME_TAX_RATES = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37] as const;
export const INCOME_TAX_BRACKET_TOPS: ByRuleYear<ByStatus<readonly number[]>> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.01, Tables 1-4"),
    value: {
      single: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600, INF],
      married_filing_jointly: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700, INF],
      married_filing_separately: [12_400, 50_400, 105_700, 201_775, 256_225, 384_350, INF],
      head_of_household: [17_700, 67_450, 105_700, 201_750, 256_200, 640_600, INF],
    },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.01, Tables 1-4"),
    value: {
      single: [12_800, 52_025, 109_125, 208_325, 264_550, 661_375, INF],
      married_filing_jointly: [25_600, 104_050, 218_250, 416_650, 529_100, 793_650, INF],
      married_filing_separately: [12_800, 52_025, 109_125, 208_325, 264_550, 396_825, INF],
      head_of_household: [18_250, 69_650, 109_100, 208_300, 264_550, 661_350, INF],
    },
  },
};

export const STANDARD_DEDUCTION: ByRuleYear<ByStatus<number>> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.14(1)"),
    value: { single: 16_100, married_filing_jointly: 32_200, married_filing_separately: 16_100, head_of_household: 24_150 },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.15(1)"),
    value: { single: 16_600, married_filing_jointly: 33_200, married_filing_separately: 16_600, head_of_household: 24_925 },
  },
};

export const ADDITIONAL_DEDUCTION_65_OR_BLIND: ByRuleYear<ByStatus<number>> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.14(3)"),
    value: { single: 2_050, head_of_household: 2_050, married_filing_jointly: 1_650, married_filing_separately: 1_650 },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.15(3)"),
    value: { single: 2_100, head_of_household: 2_100, married_filing_jointly: 1_700, married_filing_separately: 1_700 },
  },
};

/** Not indexed, and on top of either the standard or the itemized deduction. */
export const SENIOR_DEDUCTION: Sourced<{
  readonly firstYear: number;
  readonly lastYear: number;
  readonly perPerson: number;
  readonly incomeLimit: number;
  readonly jointIncomeLimit: number;
  readonly reductionRate: number;
}> = {
  source: {
    agency: "Federal Register",
    title: "Pub. L. 119-21, section 70103 (deduction for seniors, 26 U.S.C. 151(d)(5)(C))",
    url: "https://www.govinfo.gov/content/pkg/PLAW-119publ21/html/PLAW-119publ21.htm",
    locator: "section 70103(a); compared with the current 26 U.S.C. 151(d)(5)(C)",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: { firstYear: 2025, lastYear: 2028, perPerson: 6_000, incomeLimit: 75_000, jointIncomeLimit: 150_000, reductionRate: 0.06 },
};

export const LTCG_THRESHOLDS: ByRuleYear<ByStatus<{ readonly zeroMax: number; readonly fifteenMax: number }>> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.03, maximum capital gains rate"),
    value: {
      single: { zeroMax: 49_450, fifteenMax: 545_500 },
      married_filing_jointly: { zeroMax: 98_900, fifteenMax: 613_700 },
      married_filing_separately: { zeroMax: 49_450, fifteenMax: 306_850 },
      head_of_household: { zeroMax: 66_200, fifteenMax: 579_600 },
    },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.03, maximum capital gains rate"),
    value: {
      single: { zeroMax: 51_050, fifteenMax: 563_200 },
      married_filing_jointly: { zeroMax: 102_100, fifteenMax: 633_600 },
      married_filing_separately: { zeroMax: 51_050, fifteenMax: 316_800 },
      head_of_household: { zeroMax: 68_350, fifteenMax: 598_400 },
    },
  },
};

export interface EitcParameters {
  readonly phaseInRate: number;
  readonly phaseOutRate: number;
  readonly maxCredit: number;
  readonly phaseOutStart: number;
  readonly phaseOutStartJoint: number;
}

/** Index is the number of qualifying children, capped at three. */
export const EITC: ByRuleYear<readonly [EitcParameters, EitcParameters, EitcParameters, EitcParameters]> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.06(1), earned income credit table; rates from IRC section 32(b)(1)"),
    value: [
      { phaseInRate: 0.0765, phaseOutRate: 0.0765, maxCredit: 664, phaseOutStart: 10_860, phaseOutStartJoint: 18_140 },
      { phaseInRate: 0.34, phaseOutRate: 0.1598, maxCredit: 4_427, phaseOutStart: 23_890, phaseOutStartJoint: 31_160 },
      { phaseInRate: 0.4, phaseOutRate: 0.2106, maxCredit: 7_316, phaseOutStart: 23_890, phaseOutStartJoint: 31_160 },
      { phaseInRate: 0.45, phaseOutRate: 0.2106, maxCredit: 8_231, phaseOutStart: 23_890, phaseOutStartJoint: 31_160 },
    ],
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.06(1), earned income credit table; rates from IRC section 32(b)(1)"),
    value: [
      { phaseInRate: 0.0765, phaseOutRate: 0.0765, maxCredit: 685, phaseOutStart: 11_210, phaseOutStartJoint: 18_730 },
      { phaseInRate: 0.34, phaseOutRate: 0.1598, maxCredit: 4_573, phaseOutStart: 24_660, phaseOutStartJoint: 32_170 },
      { phaseInRate: 0.4, phaseOutRate: 0.2106, maxCredit: 7_552, phaseOutStart: 24_660, phaseOutStartJoint: 32_170 },
      { phaseInRate: 0.45, phaseOutRate: 0.2106, maxCredit: 8_496, phaseOutStart: 24_660, phaseOutStartJoint: 32_170 },
    ],
  },
};

export const EITC_INVESTMENT_INCOME_LIMIT: ByRuleYear<number> = {
  2026: { source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.06(2)"), value: 12_200 },
  2027: { source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.06(2)"), value: 12_600 },
};

export const CHILD_TAX_CREDIT: ByRuleYear<{ readonly perChild: number; readonly refundableCap: number; readonly otherDependent: number }> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 4.05; the $500 credit is IRC section 24(h)(4)"),
    value: { perChild: 2_200, refundableCap: 1_700, otherDependent: 500 },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "section 3.05; the $500 credit is IRC section 24(h)(4)"),
    value: { perChild: 2_300, refundableCap: 1_800, otherDependent: 500 },
  },
};

export const ESTATE_GIFT: ByRuleYear<{ readonly basicExclusion: number; readonly annualGiftExclusion: number }> = {
  2026: {
    source: /* @__PURE__ */ at(REV_PROC_2026, "section 2 (IRC section 2010(c)(3) basic exclusion) and section 4.42(1)"),
    value: { basicExclusion: 15_000_000, annualGiftExclusion: 19_000 },
  },
  2027: {
    source: /* @__PURE__ */ at(REV_PROC_2027, "sections 3.44 and 3.46(1)"),
    value: { basicExclusion: 15_480_000, annualGiftExclusion: 20_000 },
  },
};

export interface MileageRates {
  readonly business: number;
  readonly medicalOrMoving: number;
  readonly charity: number;
}

/** The IRS raised the 2026 rates in the middle of the year. The 2027 rates had not been published by 2026-12-23. */
export const STANDARD_MILEAGE_2026: Sourced<{ readonly januaryToJune: MileageRates; readonly julyToDecember: MileageRates }> = {
  source: {
    agency: "IRS",
    title: "Standard mileage rates, all years",
    url: "https://www.irs.gov/tax-professionals/standard-mileage-rates",
    locator: "both 2026 rows (January 1 to June 30, and July 1 to December 31); charity is fixed by IRC section 170(i)",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    januaryToJune: { business: 0.725, medicalOrMoving: 0.205, charity: 0.14 },
    julyToDecember: { business: 0.76, medicalOrMoving: 0.235, charity: 0.14 },
  },
};

interface PhaseOut {
  readonly start: number;
  readonly end: number;
}

export const RETIREMENT_LIMITS: ByRuleYear<{
  readonly deferral: number;
  readonly catchUp50: number;
  readonly catchUp60To63: number;
  readonly definedContribution415c: number;
  readonly ira: number;
  readonly iraCatchUp50: number;
  readonly rothPhaseout: ByStatus<PhaseOut>;
  /** Traditional IRA deduction, when the contributor (or only the spouse) has a workplace plan. */
  readonly iraDeductionPhaseout: Readonly<Record<"single" | "joint" | "spouseCoveredOnly", PhaseOut>>;
  /** Prior-year wages above this make catch-up contributions Roth-only, IRC section 414(v)(7). */
  readonly rothCatchUpWageThreshold: number;
}> = {
  2026: {
    source: {
      agency: "IRS",
      title: "Notice 2025-67, 2026 retirement plan limitations",
      url: "https://www.irs.gov/pub/irs-drop/n-25-67.pdf",
      locator: "cost-of-living adjusted limitations for 2026",
      checkedOnUtcDate: CHECKED_2026_12_22,
      checkedAgainst: "primary_document",
    },
    value: {
      deferral: 24_500,
      catchUp50: 8_000,
      catchUp60To63: 11_250,
      definedContribution415c: 72_000,
      ira: 7_500,
      iraCatchUp50: 1_100,
      rothPhaseout: {
        single: { start: 153_000, end: 168_000 },
        head_of_household: { start: 153_000, end: 168_000 },
        married_filing_jointly: { start: 242_000, end: 252_000 },
        married_filing_separately: { start: 0, end: 10_000 },
      },
      iraDeductionPhaseout: {
        single: { start: 81_000, end: 91_000 },
        joint: { start: 129_000, end: 149_000 },
        spouseCoveredOnly: { start: 242_000, end: 252_000 },
      },
      rothCatchUpWageThreshold: 150_000,
    },
  },
  2027: {
    source: {
      agency: "IRS",
      title: "Notice 2026-66, 2027 retirement plan limitations",
      url: "https://www.irs.gov/pub/irs-drop/n-26-66.pdf",
      locator: "cost-of-living adjusted limitations for 2027",
      checkedOnUtcDate: CHECKED_2026_12_23,
      checkedAgainst: "primary_document",
    },
    value: {
      deferral: 25_500,
      catchUp50: 8_500,
      catchUp60To63: 11_750,
      definedContribution415c: 75_000,
      ira: 7_500,
      iraCatchUp50: 1_100,
      rothPhaseout: {
        single: { start: 158_000, end: 173_000 },
        head_of_household: { start: 158_000, end: 173_000 },
        married_filing_jointly: { start: 250_000, end: 260_000 },
        married_filing_separately: { start: 0, end: 10_000 },
      },
      iraDeductionPhaseout: {
        single: { start: 83_000, end: 93_000 },
        joint: { start: 133_000, end: 153_000 },
        spouseCoveredOnly: { start: 250_000, end: 260_000 },
      },
      rothCatchUpWageThreshold: 155_000,
    },
  },
};

export const HSA_LIMITS: ByRuleYear<{ readonly selfOnly: number; readonly family: number; readonly catchUp55: number }> = {
  2026: {
    source: {
      agency: "IRS",
      title: "Rev. Proc. 2025-19, 2026 HSA limits",
      url: "https://www.irs.gov/pub/irs-drop/rp-25-19.pdf",
      locator: "section 2.01; the $1,000 catch-up is IRC section 223(b)(3)",
      checkedOnUtcDate: CHECKED_2026_12_22,
      checkedAgainst: "primary_document",
    },
    value: { selfOnly: 4_400, family: 8_750, catchUp55: 1_000 },
  },
  2027: {
    source: {
      agency: "IRS",
      title: "Rev. Proc. 2026-24, 2027 HSA limits",
      url: "https://www.irs.gov/pub/irs-drop/rp-26-24.pdf",
      locator: "section 3.01(1); the $1,000 catch-up is IRC section 223(b)(3)",
      checkedOnUtcDate: CHECKED_2026_12_23,
      checkedAgainst: "primary_document",
    },
    value: { selfOnly: 4_500, family: 9_000, catchUp55: 1_000 },
  },
};
