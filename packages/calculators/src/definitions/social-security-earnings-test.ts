import { calculateSocialSecurityEarningsTest, type FraStatus } from "../../../federal-math/src/socialSecurityEarningsTest.ts";
import { CURRENT_YEAR, defineCalculator, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "social-security-earnings-test",
  heading: "Social Security Earnings Test Calculator",
  citation: "42 U.S.C. § 403(f); SSA exempt amounts for 2026 and 2027",
  fields: [
    yearField("Year", CURRENT_YEAR),
    {
      id: "fraStatus",
      label: "Full Retirement Age (FRA) status in that year",
      kind: "select",
      defaultValue: "under_fra_all_year",
      options: [
        { value: "under_fra_all_year", label: "Under FRA all year" },
        { value: "reaches_fra_this_year", label: "Reaching FRA during the year" },
        { value: "at_or_above_fra", label: "At or above FRA (no limit)" },
      ],
    },
    { id: "earned", label: "Annual earned income ($)", kind: "number", defaultValue: "40000", min: 0, max: MAX_DOLLARS },
    { id: "benefit", label: "Annual gross Social Security benefit ($)", kind: "number", defaultValue: "24000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateSocialSecurityEarningsTest({
      year: ruleYear(v),
      fraStatus: (v["fraStatus"] ?? "under_fra_all_year") as FraStatus,
      annualEarnedIncome: num(v, "earned"),
      annualGrossSocialSecurityBenefit: num(v, "benefit"),
    });
    return [
      { label: "Statutory rule", value: r.reductionFormula },
      { label: "Excess earned income", value: fmtUsd(r.excessEarnings) },
      { label: "Annual benefits withheld", value: fmtUsd(r.annualBenefitWithheld), highlight: true },
      { label: "Net annual benefits paid", value: fmtUsd(r.netAnnualBenefitPaid) },
    ];
  },
});
