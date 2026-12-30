import { calculateTreasuryYieldCurve } from "../../../federal-math/src/treasuryYieldCurve.ts";
import { defineCalculator, fmtPct, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "treasury-par-yield-curve",
  heading: "Treasury Par Yield Curve & Spread Calculator",
  citation: "U.S. Department of the Treasury Daily CMT Par Yield Curve",
  fields: [
    { id: "y3m", label: "3-Month CMT yield (%)", kind: "number", defaultValue: "4.20", min: 0, max: 25 },
    { id: "y2y", label: "2-Year CMT yield (%)", kind: "number", defaultValue: "4.00", min: 0, max: 25 },
    { id: "y10y", label: "10-Year CMT yield (%)", kind: "number", defaultValue: "4.50", min: 0, max: 25 },
    { id: "y30y", label: "30-Year CMT yield (%)", kind: "number", defaultValue: "4.80", min: 0, max: 25 },
    { id: "tenor", label: "Target interpolation tenor (years)", kind: "number", defaultValue: "6", min: 0.25, max: 30 },
  ],
  compute: (v) => {
    const r = calculateTreasuryYieldCurve({
      yield3MonthPct: num(v, "y3m"),
      yield2YearPct: num(v, "y2y"),
      yield10YearPct: num(v, "y10y"),
      yield30YearPct: num(v, "y30y"),
      targetTenorYears: num(v, "tenor"),
    });
    return [
      { label: "2s10s curve spread", value: `${r.spread2s10sBps} bps (${r.spread2s10sBps < 0 ? "Inverted" : r.spread2s10sBps === 0 ? "Flat" : "Positive"})`, highlight: true },
      { label: "3m10y curve spread", value: `${r.spread3m10yBps} bps` },
      { label: "Interpolated target yield", value: fmtPct(r.interpolatedYieldPct, 3) },
      { label: "Implied 8-yr forward (2Y→10Y)", value: fmtPct(r.implied8YearForward2Y10YPct, 3) },
    ];
  },
});
