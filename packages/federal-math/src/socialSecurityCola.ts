/**
 * Wave 1 #12: Social Security Cost-of-Living Adjustment (COLA) Formula
 * Authority: 42 U.S.C. § 415(i) (CPI-W Q3-over-Q3 average comparison)
 */
import { assertNonNegative, floorDime, roundCents, roundTo } from "./common.ts";

export interface SsaColaInput {
  /** Average CPI-W for July to September (CWUR0000SA0), as SSA prints it: three decimals. */
  readonly baseQ3Average: number;
  readonly currentQ3Average: number;
  /** Current monthly PIA / benefit prior to COLA. */
  readonly currentMonthlyBenefitUsd: number;
}

export interface SsaColaResult {
  /** Official statutory COLA rounded to nearest 0.1%, floored at 0.0% per 42 U.S.C. § 415(i). */
  readonly statutoryColaPercent: number;
  readonly adjustedPiaMonthlyUsd: number;
  readonly monthlyIncreaseUsd: number;
  readonly annualIncreaseUsd: number;
}

export function calculateSocialSecurityCola(input: SsaColaInput): SsaColaResult {
  assertNonNegative("currentMonthlyBenefitUsd", input.currentMonthlyBenefitUsd);
  const { baseQ3Average, currentQ3Average } = input;
  assertNonNegative("currentQ3Average", currentQ3Average);
  assertNonNegative("baseQ3Average", baseQ3Average);

  const statutoryColaPercent = Math.max(0, roundTo((currentQ3Average / baseQ3Average - 1) * 100, 1));

  const adjustedPiaMonthlyUsd = floorDime(input.currentMonthlyBenefitUsd * (1 + statutoryColaPercent / 100));
  const monthlyIncreaseUsd = roundCents(adjustedPiaMonthlyUsd - input.currentMonthlyBenefitUsd);

  return {
    statutoryColaPercent,
    adjustedPiaMonthlyUsd,
    monthlyIncreaseUsd,
    annualIncreaseUsd: roundCents(monthlyIncreaseUsd * 12),
  };
}
