/**
 * 18. IRS standard mileage rates for 2026 (IRC §§ 162, 170(i), 213, 217). The business and medical rates
 * changed on July 1, 2026, so those miles are entered for each half of the year.
 */
import { STANDARD_MILEAGE_2026 } from "../data/irs.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export interface HalfYearMiles {
  readonly business: number;
  readonly medicalOrMoving: number;
}

export interface StandardMileageInput {
  readonly januaryToJune: HalfYearMiles;
  readonly julyToDecember: HalfYearMiles;
  readonly charityMiles: number;
}

export interface StandardMileageResult {
  readonly businessDeduction: number;
  readonly medicalMovingDeduction: number;
  readonly charityDeduction: number;
  readonly totalDeduction: number;
}

export function calculateStandardMileage2026(input: StandardMileageInput): StandardMileageResult {
  const rates = STANDARD_MILEAGE_2026.value;
  const amountFor = (use: keyof HalfYearMiles): number => {
    assertFiniteNonNegative(input.januaryToJune[use], `januaryToJune.${use}`);
    assertFiniteNonNegative(input.julyToDecember[use], `julyToDecember.${use}`);
    return roundCents(input.januaryToJune[use] * rates.januaryToJune[use] + input.julyToDecember[use] * rates.julyToDecember[use]);
  };
  assertFiniteNonNegative(input.charityMiles, "charityMiles");
  const businessDeduction = amountFor("business");
  const medicalMovingDeduction = amountFor("medicalOrMoving");
  // Fixed by statute, so the same in both halves.
  const charityDeduction = roundCents(input.charityMiles * rates.julyToDecember.charity);
  return {
    businessDeduction,
    medicalMovingDeduction,
    charityDeduction,
    totalDeduction: roundCents(businessDeduction + medicalMovingDeduction + charityDeduction),
  };
}
