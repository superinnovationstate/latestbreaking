import { calculateMedicareIrmaa, type IrmaaFilingStatus } from "../../../federal-math/src/medicareIrmaa.ts";
import { CURRENT_YEAR, defineCalculator, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "medicare-part-b-irmaa-brackets",
  heading: "Medicare Part B & Part D IRMAA Calculator",
  citation: "42 U.S.C. §§ 1395r(i), 1395w-113(a)(7); CMS notices for 2026 and 2027",
  fields: [
    yearField("Premium year", CURRENT_YEAR),
    {
      id: "filingStatus",
      label: "Tax filing status (2-year lookback return)",
      kind: "select",
      defaultValue: "single",
      options: [
        { value: "single", label: "Single / HOH / MFS (lived apart)" },
        { value: "married_filing_jointly", label: "Married Filing Jointly" },
        { value: "married_filing_separately_lived_together", label: "Married Filing Separately (lived together)" },
      ],
    },
    { id: "lookbackMagiUsd", label: "Modified AGI two years earlier ($)", kind: "number", defaultValue: "145000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateMedicareIrmaa({
      year: ruleYear(v),
      filingStatus: (v["filingStatus"] ?? "single") as IrmaaFilingStatus,
      lookbackMagiUsd: num(v, "lookbackMagiUsd"),
    });
    return [
      { label: "IRMAA tier", value: `Tier ${r.tier} of 6` },
      { label: "Part B total monthly (standard + IRMAA)", value: fmtUsd(r.partBTotalMonthly), highlight: true },
      { label: "Part D monthly IRMAA surcharge", value: fmtUsd(r.partDIrmaaMonthly) },
      { label: "Annual Part B + IRMAA cost (per person)", value: fmtUsd(r.totalAnnualPartBAndIrmaaUsd), highlight: true },
      { label: "Next IRMAA cliff MAGI", value: r.nextCliffMagiUsd !== null ? fmtUsd(r.nextCliffMagiUsd) : "Top tier reached" },
    ];
  },
});
