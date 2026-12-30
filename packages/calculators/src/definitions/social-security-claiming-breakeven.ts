import { calculateSsaClaimingBreakeven } from "../../../federal-math/src/socialSecurityBreakeven.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "social-security-claiming-breakeven",
  heading: "Social Security Claiming Age & Breakeven Calculator",
  citation: "42 U.S.C. §§ 402(q), 402(w), 416(l)",
  fields: [
    { id: "birthYear", label: "Birth year", kind: "number", defaultValue: "1965", min: 1943, max: 2005, multipleOf: 1 },
    { id: "piaAtFraMonthlyUsd", label: "Monthly PIA at Full Retirement Age ($)", kind: "number", defaultValue: "3000", min: 100, max: MAX_DOLLARS },
    {
      id: "earlyAge",
      label: "Earlier claiming age",
      kind: "select",
      defaultValue: "744",
      options: [
        { value: "744", label: "Age 62" },
        { value: "756", label: "Age 63" },
        { value: "768", label: "Age 64" },
        { value: "780", label: "Age 65" },
        { value: "792", label: "Age 66" },
        { value: "804", label: "Age 67" },
      ],
    },
    {
      id: "lateAge",
      label: "Later claiming age",
      kind: "select",
      defaultValue: "840",
      options: [
        { value: "804", label: "Age 67" },
        { value: "816", label: "Age 68" },
        { value: "828", label: "Age 69" },
        { value: "840", label: "Age 70" },
      ],
    },
  ],
  compute: (v) => {
    const r = calculateSsaClaimingBreakeven({
      birthYear: num(v, "birthYear"),
      piaAtFraMonthlyUsd: num(v, "piaAtFraMonthlyUsd"),
      earlyClaimAgeMonths: num(v, "earlyAge"),
      lateClaimAgeMonths: num(v, "lateAge"),
    });
    const { fullRetirementAgeMonths: full, earlyOption: early, lateOption: late, breakevenAgeMonths: even } = r;
    return [
      { label: "Full Retirement Age (FRA)", value: full % 12 === 0 ? String(full / 12) : `${Math.floor(full / 12)} and ${full % 12} months` },
      { label: "Earlier claim monthly benefit", value: `${fmtUsd(early.monthlyBenefitUsd)} (${fmtPct(early.adjustmentFactor * 100, 1)} of PIA)` },
      { label: "Later claim monthly benefit", value: `${fmtUsd(late.monthlyBenefitUsd)} (${fmtPct(late.adjustmentFactor * 100, 1)} of PIA)`, highlight: true },
      { label: "Cumulative breakeven age", value: even === null ? "None" : `Age ${(even / 12).toFixed(1)}`, highlight: true },
      { label: "Cumulative total by age 85 (earlier)", value: fmtUsd(early.totalByAge85Usd) },
      { label: "Cumulative total by age 85 (later)", value: fmtUsd(late.totalByAge85Usd) },
    ];
  },
});
