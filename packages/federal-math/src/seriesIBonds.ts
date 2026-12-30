/**
 * Wave 1 #8: Series I Savings Bond Composite Rate & Redemption Value
 * Authority: 31 CFR § 359.13 (Composite Rate Formula), 31 CFR § 359.7 (3-month penalty < 5 years)
 */
import { assertNonNegative, roundCents, roundTo } from "./common.ts";

export interface SeriesIBondInput {
  /** Annual fixed rate as decimal (e.g. 0.012 for 1.20%). */
  readonly fixedRateDecimal: number;
  /** Semiannual inflation rate as decimal (e.g. 0.0156 for 1.56%). Can be negative during deflation. */
  readonly semiannualInflationDecimal: number;
  readonly principalUsd: number;
  readonly holdingMonths: number;
}

export interface SeriesIBondResult {
  readonly compositeRatePercent: number;
  readonly projectedValueUsd: number;
  readonly earlyRedemptionPenaltyApplied: boolean;
  readonly interestEarnedUsd: number;
}

/**
 * Exact statutory formula from 31 CFR § 359.13:
 *   Composite = Fixed + (2 × SemiannualInflation) + (Fixed × SemiannualInflation)
 * Rounded to nearest 0.01%, floored at 0.00%.
 */
export function calculateSeriesIBond(input: SeriesIBondInput): SeriesIBondResult {
  assertNonNegative("fixedRateDecimal", input.fixedRateDecimal);
  if (!Number.isFinite(input.semiannualInflationDecimal)) {
    throw new RangeError(`Non-finite semiannualInflationDecimal: ${input.semiannualInflationDecimal}`);
  }
  const { principalUsd: principal, holdingMonths: months } = input;
  assertNonNegative("principalUsd", principal);
  // A bond cannot be cashed in its first 12 months, and stops earning interest after 30 years.
  if (!Number.isInteger(months) || months < 12 || months > 360) {
    throw new RangeError(`holdingMonths must be an integer between 12 and 360, got ${months}`);
  }

  const f = input.fixedRateDecimal;
  const s = input.semiannualInflationDecimal;
  const rawCompositeDecimal = f + 2 * s + f * s;
  const unflooredCompositePercent = roundTo(rawCompositeDecimal * 100, 2);
  const compositeRatePercent = Math.max(0, unflooredCompositePercent);
  const compositeRateDecimal = compositeRatePercent / 100;

  // 31 CFR § 359.7: 3-month interest penalty if redeemed before 60 months (5 years)
  const earlyRedemptionPenaltyApplied = months < 60;
  const effectiveMonths = earlyRedemptionPenaltyApplied ? months - 3 : months;

  // Semiannual compounding (each 6-month period compounds at compositeRateDecimal / 2)
  const fullPeriods = Math.floor(effectiveMonths / 6);
  const remMonths = effectiveMonths % 6;
  const semiRate = compositeRateDecimal / 2;
  const afterFull = principal * Math.pow(1 + semiRate, fullPeriods);
  const projectedValueUsd = roundCents(afterFull * Math.pow(1 + semiRate, remMonths / 6));
  const interestEarnedUsd = roundCents(projectedValueUsd - principal);

  return {
    compositeRatePercent,
    projectedValueUsd,
    earlyRedemptionPenaltyApplied,
    interestEarnedUsd,
  };
}
