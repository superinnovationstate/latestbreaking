/**
 * Wave 1 #15: BLS CPI-U Purchasing Power & Cumulative Inflation Calculator
 * Authority: BLS Consumer Price Index for All Urban Consumers (Series CUUR0000SA0, 1982-84=100)
 */
import { CPI_U_ANNUAL_AVERAGE } from "../data/blsCpi.ts";
import { assertNonNegative, roundCents, roundTo } from "./common.ts";

export interface CpiPurchasingPowerInput {
  readonly amountUsd: number;
  readonly baseYear: number;
  readonly targetYear: number;
}

export interface CpiPurchasingPowerResult {
  readonly baseYear: number;
  readonly targetYear: number;
  readonly baseCpi: number;
  readonly targetCpi: number;
  readonly adjustedAmountUsd: number;
  readonly cumulativeInflationPercent: number;
  readonly annualizedInflationPercent: number | null;
}

export function calculateCpiPurchasingPower(input: CpiPurchasingPowerInput): CpiPurchasingPowerResult {
  assertNonNegative("amountUsd", input.amountUsd);
  const baseCpi = CPI_U_ANNUAL_AVERAGE.value[input.baseYear];
  const targetCpi = CPI_U_ANNUAL_AVERAGE.value[input.targetYear];

  if (baseCpi === undefined) {
    throw new RangeError(`Missing or invalid CPI-U index for baseYear ${input.baseYear}`);
  }
  if (targetCpi === undefined) {
    throw new RangeError(`Missing or invalid CPI-U index for targetYear ${input.targetYear}`);
  }

  const ratio = targetCpi / baseCpi;
  const adjustedAmountUsd = roundCents(input.amountUsd * ratio);
  const cumulativeInflationPercent = roundTo((ratio - 1) * 100, 2);

  // Going back in time, both the ratio and the number of years turn over, so the yearly rate is the same.
  const years = input.targetYear - input.baseYear;
  const annualizedInflationPercent = years === 0 ? null : (Math.pow(ratio, 1 / years) - 1) * 100;

  return {
    baseYear: input.baseYear,
    targetYear: input.targetYear,
    baseCpi,
    targetCpi,
    adjustedAmountUsd,
    cumulativeInflationPercent,
    annualizedInflationPercent,
  };
}
