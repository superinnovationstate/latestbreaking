/**
 * Wave 1 #9: Treasury Bill Auction Yield, Price & Bond Equivalent Yield (31 CFR Part 356 App. B)
 * Authority: 31 CFR Part 356, Appendix B (Uniform Offering Circular)
 */
import { assertNonNegative, roundCents, roundTo } from "./common.ts";

export interface TreasuryBillInput {
  /** Face (par) value in USD (multiples of $100). */
  readonly parValueUsd: number;
  /** High discount rate as decimal (e.g. 0.0425 for 4.25%). */
  readonly discountRateDecimal: number;
  /** Days from issue date to maturity date (e.g. 28, 56, 91, 119, 182, 364). */
  readonly daysToMaturity: number;
  /** 366 if the year after the issue date contains a February 29, otherwise 365 (31 CFR Part 356 App. B). */
  readonly yearBasis: 365 | 366;
}

export interface TreasuryBillResult {
  readonly pricePer100: number;
  readonly purchasePriceUsd: number;
  readonly discountAmountUsd: number;
  readonly investmentRatePercent: number;
  readonly effectiveAnnualYieldPercent: number;
}

export function calculateTreasuryBillYield(input: TreasuryBillInput): TreasuryBillResult {
  assertNonNegative("parValueUsd", input.parValueUsd);
  assertNonNegative("discountRateDecimal", input.discountRateDecimal);
  if (!Number.isInteger(input.daysToMaturity) || input.daysToMaturity < 1 || input.daysToMaturity > 366) {
    throw new RangeError(`daysToMaturity must be integer 1..366, got ${input.daysToMaturity}`);
  }

  const r = input.daysToMaturity;
  const d = input.discountRateDecimal;
  const y = input.yearBasis;

  // 31 CFR Part 356 App. B: P = 100 * (1 - (r * d) / 360)
  // The price is rounded to six places first, and every other figure is taken from it.
  const pricePer100 = roundTo(100 * (1 - (r * d) / 360), 6);
  if (pricePer100 <= 0) throw new RangeError("At this discount rate the bill would cost nothing. Enter a lower rate.");
  const purchasePriceUsd = roundCents((input.parValueUsd / 100) * pricePer100);
  const discountAmountUsd = roundCents(input.parValueUsd - purchasePriceUsd);

  // Investment Rate (Bond Equivalent Yield) per 31 CFR Part 356 App. B:
  // Up to half a year: i = ((100 - P) / P) * (y / r). Longer: the quadratic that allows for a coupon at half a year.
  let investmentRateDecimal: number;
  if (r <= y / 2) {
    investmentRateDecimal = ((100 - pricePer100) / pricePer100) * (y / r);
  } else {
    const t = r / y;
    const disc = Math.sqrt(t * t - (2 * t - 1) * (1 - 100 / pricePer100));
    investmentRateDecimal = (-t + disc) / (t - 0.5);
  }

  const eayDecimal = Math.pow(100 / pricePer100, y / r) - 1;

  return {
    pricePer100,
    purchasePriceUsd,
    discountAmountUsd,
    investmentRatePercent: roundTo(investmentRateDecimal * 100, 3),
    effectiveAnnualYieldPercent: eayDecimal * 100,
  };
}
