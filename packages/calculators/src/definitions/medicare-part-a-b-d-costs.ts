import { MEDICARE_PART_D_OOP_CAP } from "../../../federal-math/data/cms.ts";
import { calculateMedicareCosts } from "../../../federal-math/src/medicareCosts.ts";
import { CURRENT_YEAR, defineCalculator, fmtUsd, fmtUsd0, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "medicare-part-a-b-d-costs",
  heading: "Medicare Part A, B & D Annual Cost Estimator",
  citation: "CMS Medicare Parts A and B notices for 2026 and 2027; Part D out-of-pocket threshold",
  fields: [
    yearField("Year", CURRENT_YEAR),
    { id: "days", label: "Inpatient hospital days (single benefit period)", kind: "number", defaultValue: "3", min: 0, max: 150, multipleOf: 1 },
    { id: "partB", label: "Annual Part B covered outpatient services ($)", kind: "number", defaultValue: "3000", min: 0, max: MAX_DOLLARS },
    { id: "partD", label: "Annual Part D Rx out-of-pocket before cap ($)", kind: "number", defaultValue: "2500", min: 0, max: MAX_DOLLARS },
    { id: "partDPremium", label: "Your Part D plan premium ($ per month)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateMedicareCosts({
      year: ruleYear(v),
      inpatientHospitalDays: num(v, "days"),
      annualPartBCoveredServices: num(v, "partB"),
      annualPartDRxCostsBeforeCap: num(v, "partD"),
      partDMonthlyPremium: num(v, "partDPremium"),
    });
    return [
      { label: "Part A inpatient OOP", value: fmtUsd(r.partAOutOfPocket) },
      { label: "Part B annual premium + OOP", value: fmtUsd(r.partBAnnualPremium + r.partBOutOfPocket) },
      { label: `Part D drug costs (capped at ${fmtUsd0(MEDICARE_PART_D_OOP_CAP[ruleYear(v)].value)})`, value: fmtUsd(r.partDRxOutOfPocket) },
      { label: "Total estimated annual Medicare cost", value: fmtUsd(r.totalEstimatedAnnualCost), highlight: true },
    ];
  },
});
