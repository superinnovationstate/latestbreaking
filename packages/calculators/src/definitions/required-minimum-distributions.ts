import { calculateRmd } from "../../../federal-math/src/requiredMinimumDistributions.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "required-minimum-distributions",
  heading: "Required Minimum Distribution (RMD) Calculator",
  citation: "IRC § 401(a)(9); Treas. Reg. § 1.401(a)(9)-9 (Uniform Lifetime Table III)",
  fields: [
    { id: "priorYearEndBalance", label: "Dec 31 prior-year account balance ($)", kind: "number", defaultValue: "530000", min: 0, max: MAX_DOLLARS },
    { id: "birthYear", label: "Birth year", kind: "number", defaultValue: "1954", min: 1907, max: 2000, multipleOf: 1 },
    { id: "distributionYear", label: "Year of the distribution", kind: "number", defaultValue: "2027", min: 2026, max: 2060, multipleOf: 1 },
  ],
  compute: (v) => {
    const r = calculateRmd({
      priorYearEndBalance: num(v, "priorYearEndBalance"),
      birthYear: num(v, "birthYear"),
      distributionYear: num(v, "distributionYear"),
    });
    const { distributionPeriod: period } = r;
    return [
      { label: "Age reached that year", value: String(r.age) },
      { label: "Age at which distributions start", value: r.rmdStartAge === null ? "Already started" : String(r.rmdStartAge) },
      { label: "Distribution required that year?", value: period === null ? "No" : "Yes" },
      { label: "Uniform Lifetime Table period", value: period === null ? "None" : `${period.toFixed(1)} years` },
      { label: "Required Minimum Distribution", value: fmtUsd(r.requiredMinimumDistribution), highlight: true },
      { label: "Share of the balance", value: fmtPct(r.effectiveWithdrawalRate * 100, 2) },
    ];
  },
});
