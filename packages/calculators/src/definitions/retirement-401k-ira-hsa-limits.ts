import { type FilingStatus } from "../../../federal-math/src/common.ts";
import { calculateRetirementLimits } from "../../../federal-math/src/retirementLimits.ts";
import { CURRENT_YEAR, defineCalculator, FILING_STATUS_OPTIONS, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "retirement-401k-ira-hsa-limits",
  heading: "401(k), IRA & HSA Contribution Limits Calculator",
  citation: "IRC §§ 402(g), 414(v), 219, 223; IRS Notices 2025-67 and 2026-66; Rev. Procs. 2025-19 and 2026-24",
  fields: [
    yearField("Contribution year", CURRENT_YEAR),
    { id: "ageAtYearEnd", label: "Age at the end of that year", kind: "number", defaultValue: "61", min: 18, max: 100, multipleOf: 1 },
    { id: "filingStatus", label: "Filing status", kind: "select", defaultValue: "single", options: FILING_STATUS_OPTIONS },
    { id: "modifiedAgi", label: "Modified AGI ($)", kind: "number", defaultValue: "140000", min: 0, max: MAX_DOLLARS },
    {
      id: "hsaCoverage",
      label: "HDHP HSA coverage tier",
      kind: "select",
      defaultValue: "self_only",
      options: [
        { value: "none", label: "None / Non-HDHP" },
        { value: "self_only", label: "Self-Only HDHP" },
        { value: "family", label: "Family HDHP" },
      ],
    },
  ],
  compute: (v) => {
    const r = calculateRetirementLimits({
      year: ruleYear(v),
      ageAtYearEnd: num(v, "ageAtYearEnd"),
      filingStatus: (v["filingStatus"] ?? "single") as FilingStatus,
      modifiedAgi: num(v, "modifiedAgi"),
      hsaCoverage: (v["hsaCoverage"] ?? "self_only") as "none" | "self_only" | "family",
    });
    return [
      { label: "401(k) / 403(b) / 457(b) limit (incl. catch-up)", value: fmtUsd(r.elective401kTotal), highlight: true },
      { label: "Traditional IRA annual limit", value: fmtUsd(r.iraTotal) },
      { label: "Direct Roth IRA limit (after MAGI phaseout)", value: fmtUsd(r.rothIraAllowedLimit) },
      { label: "HSA annual limit (incl. 55+ catch-up)", value: fmtUsd(r.hsaTotal) },
      { label: "Combined maximum tax-advantaged space", value: fmtUsd(r.combinedTaxAdvantagedMax), highlight: true },
    ];
  },
});
