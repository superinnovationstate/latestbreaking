import { calculateSocialSecurityPia } from "../../../federal-math/src/socialSecurityPia.ts";
import { CURRENT_YEAR, defineCalculator, fmtPct, fmtUsd, fmtUsd0, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "social-security-pia-bend-points",
  heading: "Social Security PIA Bend Points Calculator",
  citation: "42 U.S.C. § 415(a)(1)(A); SSA bend points for 2026 and 2027",
  fields: [
    yearField("Year you turn 62", CURRENT_YEAR),
    { id: "aimeUsd", label: "Average Indexed Monthly Earnings (AIME $)", kind: "number", defaultValue: "6000", min: 0, max: 20_000 },
  ],
  compute: (v) => {
    const r = calculateSocialSecurityPia({ year: ruleYear(v), aimeUsd: num(v, "aimeUsd") });
    const [first, second] = [fmtUsd0(r.bendPoint1), fmtUsd0(r.bendPoint2)];
    return [
      { label: `90% of first ${first}`, value: fmtUsd(r.tier1Amount) },
      { label: `32% of ${first} to ${second}`, value: fmtUsd(r.tier2Amount) },
      { label: `15% above ${second}`, value: fmtUsd(r.tier3Amount) },
      { label: "Monthly PIA at Full Retirement Age", value: fmtUsd(r.piaMonthlyUsd), highlight: true },
      { label: "AIME replacement rate", value: fmtPct(r.replacementRatePercent, 2) },
    ];
  },
});
