import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateSelfEmploymentTax } from "../../../federal-math/src/selfEmploymentTax.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtUsd, MAX_DOLLARS, num, RETURN_YEAR, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "self-employment-fica-tax",
  heading: "Self-Employment (Schedule SE) Tax Calculator",
  citation: "IRC §§ 1401, 1402, 164(f); SSA contribution and benefit base",
  fields: [
    yearField("Tax year", RETURN_YEAR),
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "single", options: FILING_STATUS_OPTIONS },
    { id: "netBusinessProfit", label: "Schedule C net business profit ($)", kind: "number", defaultValue: "100000", min: 0, max: MAX_DOLLARS },
    { id: "w2SocialSecurityWages", label: "Other W-2 Social Security wages ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateSelfEmploymentTax({
      year: ruleYear(v),
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      netBusinessProfit: num(v, "netBusinessProfit"),
      w2SocialSecurityWages: num(v, "w2SocialSecurityWages"),
    });
    return [
      { label: "Taxable SE earnings (92.35%)", value: fmtUsd(r.taxableSeEarnings) },
      { label: "Social Security SE tax (12.4%)", value: fmtUsd(r.oasdiTax) },
      { label: "Medicare SE tax (2.9%)", value: fmtUsd(r.medicareTax) },
      { label: "Additional Medicare tax (0.9%)", value: fmtUsd(r.additionalMedicareTax) },
      { label: "Total self-employment tax", value: fmtUsd(r.totalSeTax), highlight: true },
      { label: "Above-the-line 50% SE deduction", value: fmtUsd(r.deductibleHalfSeTax) },
    ];
  },
});
