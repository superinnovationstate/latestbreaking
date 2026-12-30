/**
 * 23. Medicare Part A, Part B & Part D Out-of-Pocket Cost Estimator (CMS 2026)
 */
import { MEDICARE_PART_A, MEDICARE_PART_B, MEDICARE_PART_D_OOP_CAP } from "../data/cms.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export const PART_B_COINSURANCE_RATE = 0.2;

export interface MedicareCostsInput {
  readonly year: RuleYear;
  readonly inpatientHospitalDays: number;
  readonly annualPartBCoveredServices: number;
  readonly annualPartDRxCostsBeforeCap: number;
  /** Plan premiums vary, so the reader supplies their own. */
  readonly partDMonthlyPremium: number;
}

export interface MedicareCostsResult {
  readonly partAOutOfPocket: number;
  readonly partBAnnualPremium: number;
  readonly partBOutOfPocket: number;
  readonly partDRxOutOfPocket: number;
  readonly totalEstimatedAnnualCost: number;
}

export function calculateMedicareCosts(input: MedicareCostsInput): MedicareCostsResult {
  const partA = MEDICARE_PART_A[input.year].value;
  const partB = MEDICARE_PART_B[input.year].value;
  const days = input.inpatientHospitalDays;
  if (!Number.isInteger(days) || days < 0 || days > 150) {
    throw new RangeError("Hospital days must be a whole number from 0 to 150");
  }
  assertFiniteNonNegative(input.annualPartBCoveredServices, "annualPartBCoveredServices");
  assertFiniteNonNegative(input.annualPartDRxCostsBeforeCap, "annualPartDRxCostsBeforeCap");
  assertFiniteNonNegative(input.partDMonthlyPremium, "partDMonthlyPremium");

  const coinsuranceDays = Math.max(0, Math.min(days, 90) - 60);
  const reserveDays = Math.max(0, days - 90);
  const partAOop =
    (days === 0 ? 0 : partA.inpatientDeductible) +
    coinsuranceDays * partA.coinsuranceDays61To90 +
    reserveDays * partA.coinsuranceLifetimeReserve;

  const partBAnnualPremium = partB.standardMonthlyPremium * 12;
  const partBDedPaid = Math.min(input.annualPartBCoveredServices, partB.annualDeductible);
  const partBCoins = Math.max(0, input.annualPartBCoveredServices - partB.annualDeductible) * PART_B_COINSURANCE_RATE;
  const partBOop = partBDedPaid + partBCoins;

  const partDAnnualPremium = input.partDMonthlyPremium * 12;
  const partDRxOutOfPocket = Math.min(input.annualPartDRxCostsBeforeCap, MEDICARE_PART_D_OOP_CAP[input.year].value);

  return {
    partAOutOfPocket: roundCents(partAOop),
    partBAnnualPremium: roundCents(partBAnnualPremium),
    partBOutOfPocket: roundCents(partBOop),
    partDRxOutOfPocket: roundCents(partDRxOutOfPocket),
    totalEstimatedAnnualCost: roundCents(partAOop + partBAnnualPremium + partBOop + partDAnnualPremium + partDRxOutOfPocket),
  };
}
