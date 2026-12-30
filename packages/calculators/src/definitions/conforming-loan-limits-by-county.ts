import { calculateConformingLoanLimit, type CountyCostTier } from "../../../federal-math/src/conformingLoanLimits.ts";
import { CURRENT_YEAR, defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "conforming-loan-limits-by-county",
  heading: "Conforming Loan Limits Calculator",
  citation: "HERA, 12 U.S.C. § 1717(b)(2); FHFA loan limit values for 2026 and 2027",
  fields: [
    yearField("Limit year", CURRENT_YEAR),
    {
      id: "units",
      label: "Property units",
      kind: "select",
      defaultValue: "1",
      options: [
        { value: "1", label: "1-Unit Single Family" },
        { value: "2", label: "2-Unit Duplex" },
        { value: "3", label: "3-Unit Triplex" },
        { value: "4", label: "4-Unit Fourplex" },
      ],
    },
    {
      id: "tier",
      label: "County cost tier",
      kind: "select",
      defaultValue: "baseline",
      options: [
        { value: "baseline", label: "Baseline county" },
        { value: "high_cost_ceiling", label: "County at the high-cost ceiling (150%)" },
        { value: "alaska_hawaii", label: "Alaska / Hawaii Statutory Area (150%)" },
      ],
    },
    { id: "price", label: "Property purchase price ($)", kind: "number", defaultValue: "950000", min: 0, max: MAX_DOLLARS },
    { id: "down", label: "Down payment ($)", kind: "number", defaultValue: "120000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateConformingLoanLimit({
      year: ruleYear(v),
      units: Number(v["units"] ?? "1") as 1 | 2 | 3 | 4,
      countyTier: (v["tier"] ?? "baseline") as CountyCostTier,
      purchasePrice: num(v, "price"),
      downPaymentAmount: num(v, "down"),
    });
    return [
      { label: "Conforming limit", value: fmtUsd(r.conformingLimit) },
      { label: "Requested mortgage amount", value: `${fmtUsd(r.requestedLoanAmount)} (${fmtPct(r.ltvPct, 1)} LTV)` },
      { label: "Conforming status", value: r.isConforming ? "Conforming (Fannie/Freddie eligible)" : `Jumbo (Over by ${fmtUsd(r.amountOverLimit)})`, highlight: true },
      { label: "Min down payment to stay conforming", value: fmtUsd(r.minDownPaymentToStayConforming) },
    ];
  },
});
