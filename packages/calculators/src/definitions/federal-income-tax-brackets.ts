import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateFederalIncomeTax } from "../../../federal-math/src/federalIncomeTax.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtPct, fmtUsd, MAX_DOLLARS, num, RETURN_YEAR, ruleYear, yearField } from "./definition.ts";

const PEOPLE = [
  { value: "0", label: "No one" },
  { value: "1", label: "One person" },
  { value: "2", label: "Both spouses (joint return)" },
] as const;

export const calculator = defineCalculator({
  slug: "federal-income-tax-brackets",
  heading: "Federal Income Tax Calculator",
  citation: "IRC §§ 1, 63, 151(d)(5)(C); IRS Rev. Procs. 2025-32 (2026) and 2026-35 (2027)",
  fields: [
    yearField("Tax year", RETURN_YEAR),
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "single", options: FILING_STATUS_OPTIONS },
    { id: "grossIncome", label: "Annual gross income ($)", kind: "number", defaultValue: "100000", min: 0, max: MAX_DOLLARS },
    {
      id: "deductionMode",
      label: "Deduction method",
      kind: "select",
      defaultValue: "standard",
      options: [
        { value: "standard", label: "Standard Deduction" },
        { value: "itemized", label: "Itemized Deduction" },
      ],
    },
    { id: "itemizedDeduction", label: "Itemized deduction ($ if selected)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    {
      id: "seniors",
      label: "Aged 65 or older at year end",
      kind: "select",
      defaultValue: "0",
      options: PEOPLE,
    },
    { id: "blind", label: "Blind at year end", kind: "select", defaultValue: "0", options: PEOPLE },
  ],
  compute: (v) => {
    const r = calculateFederalIncomeTax({
      year: ruleYear(v),
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      grossIncome: num(v, "grossIncome"),
      deductionMode: (v["deductionMode"] === "itemized" ? "itemized" : "standard"),
      itemizedDeduction: num(v, "itemizedDeduction"),
      age65OrOlderCount: num(v, "seniors") as 0 | 1 | 2,
      blindCount: num(v, "blind") as 0 | 1 | 2,
    });
    return [
      { label: "Standard or itemized deduction", value: fmtUsd(r.deductionUsed) },
      { label: "Deduction for seniors", value: fmtUsd(r.seniorDeduction) },
      { label: "Taxable income", value: fmtUsd(r.taxableIncome) },
      { label: "Estimated federal income tax", value: fmtUsd(r.federalTax), highlight: true },
      { label: "Marginal tax bracket", value: fmtPct(r.marginalRate * 100, 0) },
      { label: "Effective federal tax rate", value: fmtPct(r.effectiveRate * 100, 2) },
      { label: "After-federal-tax income", value: fmtUsd(r.afterTaxIncome) },
    ];
  },
});
