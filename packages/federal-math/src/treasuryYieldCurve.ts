/**
 * 20. U.S. Treasury Par Yield Curve & Spread / Implied Forward Calculator
 * Source: U.S. Department of the Treasury Daily Par Yield Curve Rates (17 U.S.C. § 105)
 */
import { assertFiniteNonNegative } from "./common.ts";

export interface TreasuryCurvePoint {
  readonly tenorYears: number;
  readonly yieldPct: number;
}

export interface TreasuryYieldCurveInput {
  readonly yield3MonthPct: number;
  readonly yield2YearPct: number;
  readonly yield10YearPct: number;
  readonly yield30YearPct: number;
  readonly targetTenorYears: number;
}

export interface TreasuryYieldCurveResult {
  readonly spread2s10sBps: number;
  readonly spread3m10yBps: number;
  readonly interpolatedYieldPct: number;
  readonly implied8YearForward2Y10YPct: number;
}

export function calculateTreasuryYieldCurve(input: TreasuryYieldCurveInput): TreasuryYieldCurveResult {
  assertFiniteNonNegative(input.yield3MonthPct, "yield3MonthPct");
  assertFiniteNonNegative(input.yield2YearPct, "yield2YearPct");
  assertFiniteNonNegative(input.yield10YearPct, "yield10YearPct");
  assertFiniteNonNegative(input.yield30YearPct, "yield30YearPct");
  if (!Number.isFinite(input.targetTenorYears) || input.targetTenorYears < 0.25 || input.targetTenorYears > 30) {
    throw new RangeError("targetTenorYears must be between 0.25 and 30");
  }

  const pts: readonly TreasuryCurvePoint[] = [
    { tenorYears: 0.25, yieldPct: input.yield3MonthPct },
    { tenorYears: 2, yieldPct: input.yield2YearPct },
    { tenorYears: 10, yieldPct: input.yield10YearPct },
    { tenorYears: 30, yieldPct: input.yield30YearPct },
  ];

  // Piecewise linear interpolation along official CMT points
  const after = Math.max(1, pts.findIndex((p) => input.targetTenorYears <= p.tenorYears));
  const [a, b] = [pts[after - 1]!, pts[after]!];
  const share = (input.targetTenorYears - a.tenorYears) / (b.tenorYears - a.tenorYears);
  const interpolated = a.yieldPct + share * (b.yieldPct - a.yieldPct);

  // Approximate implied 8-year forward rate starting in 2 years (semiannual compounding)
  const r2 = input.yield2YearPct / 100;
  const r10 = input.yield10YearPct / 100;
  const ratio = Math.pow(1 + r10 / 2, 20) / Math.pow(1 + r2 / 2, 4);
  const fwd2y10y = (Math.pow(ratio, 1 / 16) - 1) * 2 * 100;

  const spread2s10sBps = Math.round((input.yield10YearPct - input.yield2YearPct) * 100);
  const spread3m10yBps = Math.round((input.yield10YearPct - input.yield3MonthPct) * 100);

  return {
    spread2s10sBps,
    spread3m10yBps,
    interpolatedYieldPct: interpolated,
    implied8YearForward2Y10YPct: fwd2y10y,
  };
}
