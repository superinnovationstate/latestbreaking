import { calculateSeriesIBond } from "../../../federal-math/src/seriesIBonds.ts";
import { defineCalculator, fmtPct, fmtUsd, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "series-i-savings-bond-rates",
  heading: "Series I Savings Bond Composite Rate Calculator",
  citation: "31 CFR §§ 359.7, 359.13 (TreasuryDirect)",
  fields: [
    { id: "fixedRatePct", label: "Fixed rate (%)", kind: "number", defaultValue: "1.40", min: 0, max: 15 },
    { id: "semiInflationPct", label: "Semiannual inflation rate (%)", kind: "number", defaultValue: "2.04", min: -10, max: 15 },
    { id: "principalUsd", label: "Bond purchase amount ($)", kind: "number", defaultValue: "10000", min: 25, max: 10_000 },
    { id: "holdingMonths", label: "Holding period (months)", kind: "number", defaultValue: "12", min: 12, max: 360, multipleOf: 1 },
  ],
  compute: (v) => {
    const r = calculateSeriesIBond({
      fixedRateDecimal: num(v, "fixedRatePct") / 100,
      semiannualInflationDecimal: num(v, "semiInflationPct") / 100,
      principalUsd: num(v, "principalUsd"),
      holdingMonths: num(v, "holdingMonths"),
    });
    return [
      { label: "Statutory composite rate (31 CFR § 359.13)", value: fmtPct(r.compositeRatePercent, 2), highlight: true },
      { label: "3-month early redemption penalty (< 5 yrs)", value: r.earlyRedemptionPenaltyApplied ? "Applied" : "None (5+ years)" },
      { label: "Projected redemption value", value: fmtUsd(r.projectedValueUsd), highlight: true },
      { label: "Interest earned", value: fmtUsd(r.interestEarnedUsd) },
    ];
  },
});
