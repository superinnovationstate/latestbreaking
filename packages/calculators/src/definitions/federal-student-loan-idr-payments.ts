import type { PovertyRegion } from "../../../federal-math/data/hhsPoverty.ts";
import { calculateStudentLoanIdr2026, type RepaymentPlan } from "../../../federal-math/src/studentLoanIdr.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num, type OutputRow } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "federal-student-loan-idr-payments",
  heading: "2026 Federal Student Loan Income-Driven Payment Calculator",
  citation: "34 CFR § 685.209; 20 U.S.C. § 1087e(q); 2026 HHS poverty guidelines",
  fields: [
    {
      id: "plan",
      label: "Repayment plan",
      kind: "select",
      defaultValue: "rap",
      options: [
        { value: "rap", label: "RAP (open since July 1, 2026)" },
        { value: "ibr_new_10pct", label: "IBR, new borrower on or after July 1, 2014 (10%)" },
        { value: "ibr_old_15pct", label: "IBR, earlier borrower (15%)" },
        { value: "paye_10pct", label: "PAYE (10%)" },
        { value: "icr_20pct", label: "ICR (20% formula)" },
      ],
    },
    { id: "agi", label: "Adjusted Gross Income ($)", kind: "number", defaultValue: "65000", min: 0, max: MAX_DOLLARS },
    { id: "familySize", label: "Family size (IBR, PAYE, ICR)", kind: "number", defaultValue: "1", min: 1, max: 20, multipleOf: 1 },
    { id: "dependents", label: "Dependents on your tax return (RAP)", kind: "number", defaultValue: "0", min: 0, max: 20, multipleOf: 1 },
    {
      id: "region",
      label: "State of residence",
      kind: "select",
      defaultValue: "contiguous_48_dc",
      options: [
        { value: "contiguous_48_dc", label: "48 contiguous states & D.C." },
        { value: "alaska", label: "Alaska" },
        { value: "hawaii", label: "Hawaii" },
      ],
    },
    { id: "balance", label: "Total federal loan balance ($)", kind: "number", defaultValue: "45000", min: 0, max: MAX_DOLLARS },
    { id: "rate", label: "Weighted interest rate (%)", kind: "number", defaultValue: "6.0", min: 0, max: 15 },
  ],
  compute: (v) => {
    const r = calculateStudentLoanIdr2026({
      plan: (v["plan"] ?? "rap") as RepaymentPlan,
      adjustedGrossIncome: num(v, "agi"),
      familySize: num(v, "familySize"),
      region: (v["region"] ?? "contiguous_48_dc") as PovertyRegion,
      dependents: num(v, "dependents"),
      totalLoanBalance: num(v, "balance"),
      weightedInterestRatePct: num(v, "rate"),
    });
    const basis: readonly OutputRow[] =
      r.basis.kind === "agi"
        ? [{ label: "RAP rate applied to all of AGI", value: fmtPct(r.basis.ratePercent, 0) }]
        : [
            { label: "Protected poverty allowance", value: fmtUsd(r.basis.povertyThreshold) },
            { label: "Annual discretionary income", value: fmtUsd(r.basis.annualIncome) },
          ];
    return [
      ...basis,
      { label: "Standard 10-year monthly payment", value: fmtUsd(r.standard10YearMonthlyPayment) },
      { label: "Estimated monthly payment", value: fmtUsd(r.idrMonthlyPayment), highlight: true },
    ];
  },
});
