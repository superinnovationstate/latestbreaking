import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateEstimatedTaxSafeHarbor } from "../../../federal-math/src/estimatedTaxSafeHarbor.ts";
import { defineCalculator, FILING_STATUS_OPTIONS, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "estimated-tax-safe-harbor",
  heading: "Estimated Tax Safe Harbor Calculator (Form 1040-ES)",
  citation: "IRC § 6654(d)(1)(B), § 6654(e)(1)",
  fields: [
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "single", options: FILING_STATUS_OPTIONS },
    { id: "priorYearAgi", label: "Prior-year AGI ($)", kind: "number", defaultValue: "180000", min: 0, max: MAX_DOLLARS },
    { id: "priorYearTotalTax", label: "Prior-year total tax (Form 1040 line 24 $)", kind: "number", defaultValue: "30000", min: 0, max: MAX_DOLLARS },
    { id: "estimatedCurrentYearTax", label: "Estimated current-year total tax ($)", kind: "number", defaultValue: "40000", min: 0, max: MAX_DOLLARS },
    { id: "expectedCurrentYearWithholding", label: "Expected current-year withholding ($)", kind: "number", defaultValue: "25000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateEstimatedTaxSafeHarbor({
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      priorYearAgi: num(v, "priorYearAgi"),
      priorYearTotalTax: num(v, "priorYearTotalTax"),
      estimatedCurrentYearTax: num(v, "estimatedCurrentYearTax"),
      expectedCurrentYearWithholding: num(v, "expectedCurrentYearWithholding"),
    });
    return [
      { label: "Prior-year safe harbor rule", value: `${Math.round(r.priorYearMultiplier * 100)}% (${fmtUsd(r.priorYearSafeHarbor)})` },
      { label: "90% current-year rule", value: fmtUsd(r.ninetyPercentCurrentYear) },
      { label: "Required annual payment", value: fmtUsd(r.requiredAnnualPayment), highlight: true },
      { label: "Remaining estimated tax needed", value: fmtUsd(r.remainingEstimatedTaxNeeded) },
      { label: "Equal quarterly installment (4 payments)", value: fmtUsd(r.quarterlyInstallment), highlight: true },
    ];
  },
});
