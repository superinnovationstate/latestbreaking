import { at, CHECKED_2026_12_22, CHECKED_2026_12_23, type ByRuleYear } from "./source.ts";

const FACT_SHEET_2026 = {
  agency: "CMS",
  title: "2026 Medicare Parts A & B Premiums and Deductibles",
  url: "https://www.cms.gov/newsroom/fact-sheets/2026-medicare-parts-b-premiums-deductibles",
  checkedOnUtcDate: CHECKED_2026_12_22,
  checkedAgainst: "primary_document",
} as const;

const FACT_SHEET_2027 = {
  agency: "CMS",
  title: "2027 Medicare Parts A & B Premiums and Deductibles",
  url: "https://www.cms.gov/newsroom/fact-sheets/2027-medicare-parts-b-premiums-deductibles",
  checkedOnUtcDate: CHECKED_2026_12_23,
  checkedAgainst: "primary_document",
} as const;

export const MEDICARE_PART_A: ByRuleYear<{
  readonly inpatientDeductible: number;
  readonly coinsuranceDays61To90: number;
  readonly coinsuranceLifetimeReserve: number;
  readonly skilledNursingDays21To100: number;
}> = {
  2026: {
    source: /* @__PURE__ */ at(FACT_SHEET_2026, "Part A deductible and coinsurance table"),
    value: { inpatientDeductible: 1_736, coinsuranceDays61To90: 434, coinsuranceLifetimeReserve: 868, skilledNursingDays21To100: 217 },
  },
  2027: {
    source: /* @__PURE__ */ at(FACT_SHEET_2027, "Part A deductible and coinsurance table"),
    value: { inpatientDeductible: 1_776, coinsuranceDays61To90: 444, coinsuranceLifetimeReserve: 888, skilledNursingDays21To100: 222 },
  },
};

export const MEDICARE_PART_B: ByRuleYear<{ readonly standardMonthlyPremium: number; readonly annualDeductible: number }> = {
  2026: {
    source: /* @__PURE__ */ at(FACT_SHEET_2026, "Part B premium and deductible"),
    value: { standardMonthlyPremium: 202.9, annualDeductible: 283 },
  },
  2027: {
    source: /* @__PURE__ */ at(FACT_SHEET_2027, "Part B premium and deductible"),
    value: { standardMonthlyPremium: 209.4, annualDeductible: 292 },
  },
};

export const MEDICARE_PART_D_OOP_CAP: ByRuleYear<number> = {
  2026: {
    source: {
      agency: "CMS",
      title: "Final CY 2026 Part D Redesign Program Instructions",
      url: "https://www.cms.gov/newsroom/fact-sheets/final-cy-2026-part-d-redesign-program-instructions",
      locator: "annual out-of-pocket threshold",
      checkedOnUtcDate: CHECKED_2026_12_22,
      checkedAgainst: "primary_document",
    },
    value: 2_100,
  },
  2027: {
    source: {
      agency: "CMS",
      title: "Announcement of Calendar Year 2027 Medicare Advantage Capitation Rates and Part C and Part D Payment Policies",
      url: "https://www.cms.gov/files/document/2027-announcement.pdf",
      locator: "Attachment V, out-of-pocket threshold in the defined standard benefit table",
      checkedOnUtcDate: CHECKED_2026_12_23,
      checkedAgainst: "primary_document",
    },
    value: 2_400,
  },
};

/** Upper bounds are inclusive except the fifth tier, which ends just below `topTierFloor`. */
export const IRMAA: ByRuleYear<{
  readonly surcharges: readonly { readonly partB: number; readonly partD: number }[];
  readonly singleTops: readonly [number, number, number, number];
  readonly jointTops: readonly [number, number, number, number];
  readonly topTierFloor: { readonly single: number; readonly joint: number; readonly separate: number };
}> = {
  2026: {
    source: /* @__PURE__ */ at(FACT_SHEET_2026, "income-related monthly adjustment amounts, Parts B and D"),
    value: {
      surcharges: [
        { partB: 0, partD: 0 },
        { partB: 81.2, partD: 14.5 },
        { partB: 202.9, partD: 37.5 },
        { partB: 324.6, partD: 60.4 },
        { partB: 446.3, partD: 83.3 },
        { partB: 487.0, partD: 91.0 },
      ],
      singleTops: [109_000, 137_000, 171_000, 205_000],
      jointTops: [218_000, 274_000, 342_000, 410_000],
      topTierFloor: { single: 500_000, joint: 750_000, separate: 391_000 },
    },
  },
  2027: {
    source: /* @__PURE__ */ at(FACT_SHEET_2027, "income-related monthly adjustment amounts, Parts B and D"),
    value: {
      surcharges: [
        { partB: 0, partD: 0 },
        { partB: 83.7, partD: 15.4 },
        { partB: 209.4, partD: 39.7 },
        { partB: 335.0, partD: 64.0 },
        { partB: 460.6, partD: 88.3 },
        { partB: 502.4, partD: 96.4 },
      ],
      singleTops: [112_000, 141_000, 177_000, 212_000],
      jointTops: [224_000, 282_000, 354_000, 424_000],
      topTierFloor: { single: 500_000, joint: 750_000, separate: 388_000 },
    },
  },
};
