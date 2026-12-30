/**
 * 30. FHFA Conforming Loan Limits Calculator (HERA 12 U.S.C. § 1717(b)(2) — 2026)
 */
import { CONFORMING_BASELINE, HIGH_COST_CEILING_MULTIPLE } from "../data/fhfa.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

/** High-cost ceiling, also the statutory baseline for Alaska, Hawaii, Guam and the U.S. Virgin Islands. */
export function conformingCeiling(year: RuleYear, units: 1 | 2 | 3 | 4): number {
  return CONFORMING_BASELINE[year].value[units] * HIGH_COST_CEILING_MULTIPLE;
}

export type CountyCostTier = "baseline" | "high_cost_ceiling" | "alaska_hawaii";

export interface ConformingLoanLimitInput {
  readonly year: RuleYear;
  readonly units: 1 | 2 | 3 | 4;
  readonly countyTier: CountyCostTier;
  readonly purchasePrice: number;
  readonly downPaymentAmount: number;
}

export interface ConformingLoanLimitResult {
  readonly conformingLimit: number;
  readonly requestedLoanAmount: number;
  readonly ltvPct: number;
  readonly isConforming: boolean;
  readonly amountOverLimit: number;
  readonly minDownPaymentToStayConforming: number;
}

export function calculateConformingLoanLimit(input: ConformingLoanLimitInput): ConformingLoanLimitResult {
  assertFiniteNonNegative(input.purchasePrice, "purchasePrice");
  assertFiniteNonNegative(input.downPaymentAmount, "downPaymentAmount");

  const conformingLimit =
    input.countyTier === "baseline" ? CONFORMING_BASELINE[input.year].value[input.units] : conformingCeiling(input.year, input.units);

  const requestedLoanAmount = Math.max(0, input.purchasePrice - input.downPaymentAmount);
  const ltvPct = input.purchasePrice > 0 ? (requestedLoanAmount / input.purchasePrice) * 100 : 0;
  const isConforming = requestedLoanAmount <= conformingLimit;
  const amountOverLimit = Math.max(0, requestedLoanAmount - conformingLimit);
  const minDownPaymentToStayConforming = Math.max(0, input.purchasePrice - conformingLimit);

  return {
    conformingLimit,
    requestedLoanAmount: roundCents(requestedLoanAmount),
    ltvPct,
    isConforming,
    amountOverLimit: roundCents(amountOverLimit),
    minDownPaymentToStayConforming: roundCents(minDownPaymentToStayConforming),
  };
}
