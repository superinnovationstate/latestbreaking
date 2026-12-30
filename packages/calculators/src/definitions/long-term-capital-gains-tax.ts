import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateLongTermCapitalGains } from "../../../federal-math/src/longTermCapitalGains.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtPct, fmtUsd, MAX_DOLLARS, num, RETURN_YEAR, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "long-term-capital-gains-tax",
  heading: "Long-Term Capital Gains Tax Calculator",
  citation: "IRC § 1(h); IRS Rev. Procs. 2025-32 (2026) and 2026-35 (2027)",
  fields: [
    yearField("Tax year", RETURN_YEAR),
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "single", options: FILING_STATUS_OPTIONS },
    { id: "taxableOrdinaryIncome", label: "Taxable ordinary income ($)", kind: "number", defaultValue: "40000", min: 0, max: MAX_DOLLARS },
    { id: "longTermCapitalGains", label: "Long-term capital gains ($)", kind: "number", defaultValue: "20000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateLongTermCapitalGains({
      year: ruleYear(v),
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      taxableOrdinaryIncome: num(v, "taxableOrdinaryIncome"),
      longTermCapitalGains: num(v, "longTermCapitalGains"),
    });
    return [
      { label: "Gains taxed at 0%", value: fmtUsd(r.gainsAtZeroPercent) },
      { label: "Gains taxed at 15%", value: fmtUsd(r.gainsAtFifteenPercent) },
      { label: "Gains taxed at 20%", value: fmtUsd(r.gainsAtTwentyPercent) },
      { label: "Total federal LTCG tax", value: fmtUsd(r.totalLtcgTax), highlight: true },
      { label: "Effective LTCG tax rate", value: fmtPct(r.effectiveLtcgRate * 100, 2) },
    ];
  },
});
