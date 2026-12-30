/**
 * 27. HHS Federal Poverty Guidelines (42 U.S.C. § 9902(2))
 * Also used by #25 (income-driven repayment) and, with the 2024 table, by #26 (FAFSA).
 */
import { HHS_POVERTY_2026, type PovertyRegion, type PovertyTable } from "../data/hhsPoverty.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export type { PovertyRegion } from "../data/hhsPoverty.ts";

export interface FederalPovertyInput {
  readonly region: PovertyRegion;
  readonly householdSize: number;
  readonly householdIncome: number;
}

export interface FederalPovertyResult {
  readonly fpl100: number;
  readonly fpl138Medicaid: number;
  readonly fpl150Idr: number;
  readonly fpl400Aca: number;
  readonly incomePctOfFpl: number;
}

export function povertyGuideline(table: PovertyTable, region: PovertyRegion, householdSize: number): number {
  if (!Number.isInteger(householdSize) || householdSize < 1 || householdSize > 20) {
    throw new RangeError(`Household size must be a whole number from 1 to 20, got ${householdSize}`);
  }
  return table[region].first + (householdSize - 1) * table[region].perAdditional;
}

export function calculateFederalPovertyGuideline2026(input: FederalPovertyInput): FederalPovertyResult {
  assertFiniteNonNegative(input.householdIncome, "householdIncome");
  const fpl100 = povertyGuideline(HHS_POVERTY_2026.value, input.region, input.householdSize);
  return {
    fpl100,
    fpl138Medicaid: roundCents(fpl100 * 1.38),
    fpl150Idr: roundCents(fpl100 * 1.5),
    fpl400Aca: roundCents(fpl100 * 4.0),
    incomePctOfFpl: (input.householdIncome / fpl100) * 100,
  };
}
