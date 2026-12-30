import { CHECKED_2026_12_22, type Sourced } from "./source.ts";

export const VA_FUNDING_FEE_RATES: Sourced<{
  readonly firstUse: { readonly under5: number; readonly from5To10: number; readonly atLeast10: number };
  readonly subsequentUse: { readonly under5: number; readonly from5To10: number; readonly atLeast10: number };
  readonly cashOut: { readonly firstUse: number; readonly subsequentUse: number };
  readonly irrrl: number;
}> = {
  source: {
    agency: "VA",
    title: "VA funding fee and loan closing costs",
    url: "https://www.va.gov/housing-assistance/home-loans/funding-fee-and-closing-costs/",
    locator: "purchase, cash-out and IRRRL rate tables (percent of loan)",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: {
    firstUse: { under5: 2.15, from5To10: 1.5, atLeast10: 1.25 },
    subsequentUse: { under5: 3.3, from5To10: 1.5, atLeast10: 1.25 },
    cashOut: { firstUse: 2.15, subsequentUse: 3.3 },
    irrrl: 0.5,
  },
};
