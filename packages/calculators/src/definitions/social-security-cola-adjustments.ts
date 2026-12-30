import { calculateSocialSecurityCola } from "../../../federal-math/src/socialSecurityCola.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "social-security-cola-adjustments",
  heading: "Social Security COLA (CPI-W Q3) Calculator",
  citation: "42 U.S.C. § 415(i); BLS CPI-W CWUR0000SA0",
  fields: [
    { id: "currentMonthlyBenefitUsd", label: "Current monthly Social Security benefit ($)", kind: "number", defaultValue: "2000", min: 0, max: MAX_DOLLARS },
    { id: "baseQ3", label: "Prior-year Q3 CPI-W average", kind: "number", defaultValue: "317.265", min: 1, max: 1_000 },
    { id: "currQ3", label: "Current-year Q3 CPI-W average", kind: "number", defaultValue: "328.746", min: 1, max: 1_000 },
  ],
  compute: (v) => {
    const r = calculateSocialSecurityCola({
      baseQ3Average: num(v, "baseQ3"),
      currentQ3Average: num(v, "currQ3"),
      currentMonthlyBenefitUsd: num(v, "currentMonthlyBenefitUsd"),
    });
    return [
      { label: "Statutory COLA percentage", value: fmtPct(r.statutoryColaPercent, 1), highlight: true },
      { label: "New monthly PIA (floored to $0.10)", value: fmtUsd(r.adjustedPiaMonthlyUsd), highlight: true },
      { label: "Monthly increase", value: fmtUsd(r.monthlyIncreaseUsd) },
      { label: "Annual increase", value: fmtUsd(r.annualIncreaseUsd) },
    ];
  },
});
