import type { PovertyRegion } from "../../../federal-math/data/hhsPoverty.ts";
import { calculateFafsaSai2026, type FafsaSaiResult } from "../../../federal-math/src/fafsaSai.ts";
import { defineCalculator, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

const PELL_BASIS: Readonly<Record<FafsaSaiResult["pellBasis"], string>> = {
  maximum: "Maximum Pell",
  calculated: "Maximum award minus SAI",
  minimum: "Minimum Pell",
  none: "Not eligible on these figures",
};

export const calculator = defineCalculator({
  slug: "fafsa-student-aid-index",
  heading: "2026–27 Student Aid Index (SAI) & Pell Grant Calculator",
  citation: "20 U.S.C. § 1087oo; ED 2026–27 SAI and Pell Grant Eligibility Guide, Formula A",
  fields: [
    { id: "familySize", label: "Family size", kind: "number", defaultValue: "4", min: 2, max: 20, multipleOf: 1 },
    {
      id: "singleParent",
      label: "Parent household",
      kind: "select",
      defaultValue: "no",
      options: [
        { value: "no", label: "Married, filing jointly" },
        { value: "yes", label: "Single parent" },
      ],
    },
    {
      id: "region",
      label: "State of legal residence",
      kind: "select",
      defaultValue: "contiguous_48_dc",
      options: [
        { value: "contiguous_48_dc", label: "48 contiguous states, D.C. & other" },
        { value: "alaska", label: "Alaska" },
        { value: "hawaii", label: "Hawaii" },
      ],
    },
    { id: "parentAgi", label: "Parents' 2024 Adjusted Gross Income ($)", kind: "number", defaultValue: "75000", min: 0, max: MAX_DOLLARS },
    { id: "earned", label: "Parents' 2024 income earned from work ($)", kind: "number", defaultValue: "75000", min: 0, max: MAX_DOLLARS },
    { id: "fedTax", label: "Parents' 2024 federal income tax paid ($)", kind: "number", defaultValue: "5000", min: 0, max: MAX_DOLLARS },
    { id: "assets", label: "Parents' reportable net assets ($)", kind: "number", defaultValue: "20000", min: 0, max: MAX_DOLLARS },
    { id: "studentAgi", label: "Student's 2024 income ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateFafsaSai2026({
      familySize: num(v, "familySize"),
      singleParentHousehold: v["singleParent"] === "yes",
      region: (v["region"] ?? "contiguous_48_dc") as PovertyRegion,
      parentAdjustedGrossIncome: num(v, "parentAgi"),
      parentEarnedIncome: num(v, "earned"),
      federalIncomeTaxPaid: num(v, "fedTax"),
      parentReportableNetAssets: num(v, "assets"),
      studentAdjustedGrossIncome: num(v, "studentAgi"),
    });
    return [
      { label: "Income Protection Allowance", value: fmtUsd(r.incomeProtectionAllowance) },
      { label: "Parents' adjusted available income", value: fmtUsd(r.parentAdjustedAvailableIncome) },
      { label: "Estimated Student Aid Index (SAI)", value: r.estimatedSai.toLocaleString("en-US"), highlight: true },
      { label: "Pell Grant basis", value: PELL_BASIS[r.pellBasis] },
      { label: "Estimated full-time Pell Grant", value: fmtUsd(r.estimatedPellGrant) },
    ];
  },
});
