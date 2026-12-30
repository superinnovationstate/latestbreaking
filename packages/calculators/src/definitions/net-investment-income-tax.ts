import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateNiit } from "../../../federal-math/src/netInvestmentIncomeTax.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "net-investment-income-tax",
  heading: "3.8% Net Investment Income Tax (NIIT) Calculator",
  citation: "IRC § 1411; IRS Form 8960",
  fields: [
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "married_filing_jointly", options: FILING_STATUS_OPTIONS },
    { id: "modifiedAgi", label: "Modified Adjusted Gross Income (MAGI $)", kind: "number", defaultValue: "290000", min: 0, max: MAX_DOLLARS },
    { id: "netInvestmentIncome", label: "Net investment income ($)", kind: "number", defaultValue: "60000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateNiit({
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      modifiedAgi: num(v, "modifiedAgi"),
      netInvestmentIncome: num(v, "netInvestmentIncome"),
    });
    return [
      { label: "Statutory MAGI threshold (unindexed)", value: fmtUsd(r.statutoryThreshold) },
      { label: "MAGI excess over threshold", value: fmtUsd(r.magiExcess) },
      { label: "NIIT taxable base (lesser of NII or excess)", value: fmtUsd(r.taxableBase) },
      { label: "3.8% Net Investment Income Tax", value: fmtUsd(r.niitTax), highlight: true },
    ];
  },
});
