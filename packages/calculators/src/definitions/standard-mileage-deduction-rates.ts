import { calculateStandardMileage2026 } from "../../../federal-math/src/standardMileage.ts";
import { defineCalculator, fmtUsd, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "standard-mileage-deduction-rates",
  heading: "2026 Standard Mileage Deduction Calculator",
  citation: "IRS Notice 2026-10 and the July 1, 2026 increase; IRC §§ 162, 170(i), 213",
  fields: [
    { id: "businessH1", label: "Business miles, January to June", kind: "number", defaultValue: "5000", min: 0, max: 1_000_000 },
    { id: "businessH2", label: "Business miles, July to December", kind: "number", defaultValue: "5000", min: 0, max: 1_000_000 },
    { id: "medicalH1", label: "Medical or military moving miles, January to June", kind: "number", defaultValue: "250", min: 0, max: 1_000_000 },
    { id: "medicalH2", label: "Medical or military moving miles, July to December", kind: "number", defaultValue: "250", min: 0, max: 1_000_000 },
    { id: "charityMiles", label: "Charitable volunteer miles, all year", kind: "number", defaultValue: "250", min: 0, max: 1_000_000 },
  ],
  compute: (v) => {
    const r = calculateStandardMileage2026({
      januaryToJune: { business: num(v, "businessH1"), medicalOrMoving: num(v, "medicalH1") },
      julyToDecember: { business: num(v, "businessH2"), medicalOrMoving: num(v, "medicalH2") },
      charityMiles: num(v, "charityMiles"),
    });
    return [
      { label: "Business deduction", value: fmtUsd(r.businessDeduction) },
      { label: "Medical or moving deduction", value: fmtUsd(r.medicalMovingDeduction) },
      { label: "Charitable deduction", value: fmtUsd(r.charityDeduction) },
      { label: "Total mileage deduction", value: fmtUsd(r.totalDeduction), highlight: true },
    ];
  },
});
