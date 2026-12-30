import { calculateFederalPovertyGuideline2026, type PovertyRegion } from "../../../federal-math/src/federalPovertyGuidelines.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "federal-poverty-guidelines",
  heading: "2026 Federal Poverty Guidelines Calculator",
  citation: "HHS ASPE 2026 Federal Poverty Guidelines (42 U.S.C. § 9902(2))",
  fields: [
    {
      id: "region",
      label: "Jurisdiction",
      kind: "select",
      defaultValue: "contiguous_48_dc",
      options: [
        { value: "contiguous_48_dc", label: "48 Contiguous States & D.C." },
        { value: "alaska", label: "Alaska" },
        { value: "hawaii", label: "Hawaii" },
      ],
    },
    { id: "size", label: "Household size", kind: "number", defaultValue: "4", min: 1, max: 20, multipleOf: 1 },
    { id: "income", label: "Annual household income ($)", kind: "number", defaultValue: "50000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateFederalPovertyGuideline2026({
      region: (v["region"] ?? "contiguous_48_dc") as PovertyRegion,
      householdSize: num(v, "size"),
      householdIncome: num(v, "income"),
    });
    return [
      { label: "100% Federal Poverty Level", value: fmtUsd(r.fpl100) },
      { label: "138% FPL (Medicaid Expansion)", value: fmtUsd(r.fpl138Medicaid) },
      { label: "150% FPL (Student Loan IDR)", value: fmtUsd(r.fpl150Idr) },
      { label: "400% FPL (ACA Benchmark)", value: fmtUsd(r.fpl400Aca) },
      { label: "Your income as % of FPL", value: fmtPct(r.incomePctOfFpl, 1), highlight: true },
    ];
  },
});
