import { calculateChildTaxCreditAndEitc } from "../../../federal-math/src/childTaxCreditEitc.ts";
import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtUsd, MAX_DOLLARS, num, RETURN_YEAR, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "child-tax-credit-and-eitc",
  heading: "Child Tax Credit & EITC Calculator",
  citation: "IRC §§ 24, 32; IRS Rev. Procs. 2025-32 (2026) and 2026-35 (2027)",
  fields: [
    yearField("Tax year", RETURN_YEAR),
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "head_of_household", options: FILING_STATUS_OPTIONS },
    { id: "earnedIncome", label: "Annual earned income ($)", kind: "number", defaultValue: "45000", min: 0, max: MAX_DOLLARS },
    { id: "magi", label: "Modified AGI ($)", kind: "number", defaultValue: "45000", min: 0, max: MAX_DOLLARS },
    { id: "qualifyingChildrenUnder17", label: "Qualifying children under 17", kind: "number", defaultValue: "2", min: 0, max: 10, multipleOf: 1 },
    { id: "otherDependents", label: "Other dependents", kind: "number", defaultValue: "0", min: 0, max: 10, multipleOf: 1 },
    { id: "investmentIncome", label: "Investment income ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateChildTaxCreditAndEitc({
      year: ruleYear(v),
      filingStatus: (v["filingStatus"] ?? "head_of_household") as FilingStatus,
      earnedIncome: num(v, "earnedIncome"),
      magi: num(v, "magi"),
      qualifyingChildrenUnder17: num(v, "qualifyingChildrenUnder17"),
      otherDependents: num(v, "otherDependents"),
      investmentIncome: num(v, "investmentIncome"),
    });
    return [
      { label: "Child Tax Credit and credit for other dependents", value: fmtUsd(r.netChildTaxCredit) },
      { label: "Max refundable ACTC", value: fmtUsd(r.maxRefundableActc) },
      { label: "Earned Income Tax Credit (EITC)", value: fmtUsd(r.eitcAmount) },
      { label: "Combined CTC + EITC credits", value: fmtUsd(r.totalCredits), highlight: true },
    ];
  },
});
