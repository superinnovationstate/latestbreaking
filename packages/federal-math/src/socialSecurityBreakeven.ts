/**
 * Wave 1 #11: Social Security claiming age and breakeven
 * Authority: 42 U.S.C. §§ 402(q), 402(w), 416(l); 20 CFR §§ 404.313, 404.409, 404.410
 */
import { assertNonNegative, floorDime, roundCents } from "./common.ts";

export interface SsaClaimingInput {
  readonly birthYear: number;
  readonly piaAtFraMonthlyUsd: number;
  /** Claiming age in whole months (e.g. 744 = age 62, 804 = age 67, 840 = age 70). */
  readonly earlyClaimAgeMonths: number;
  readonly lateClaimAgeMonths: number;
}

export interface SsaClaimingOption {
  readonly adjustmentFactor: number;
  readonly monthlyBenefitUsd: number;
  readonly totalByAge85Usd: number;
}

export interface SsaClaimingBreakevenResult {
  readonly fullRetirementAgeMonths: number;
  readonly earlyOption: SsaClaimingOption;
  readonly lateOption: SsaClaimingOption;
  readonly breakevenAgeMonths: number | null;
}

const AGE_62 = 744;
const AGE_70 = 840;
const AGE_85 = 1_020;
/** Earlier birth years earn smaller delayed retirement credits, and everyone born in them is past 70. */
const FIRST_BIRTH_YEAR = 1943;

/** 20 CFR § 404.409(a): 66 for 1943-1954, then two months more for each birth year until 67. */
export function getFullRetirementAgeMonths(birthYear: number): number {
  if (birthYear < FIRST_BIRTH_YEAR) throw new RangeError(`Birth years before ${FIRST_BIRTH_YEAR} follow other rules.`);
  return 792 + 2 * Math.min(6, Math.max(0, birthYear - 1954));
}

/** Early: 5/9 of 1% for each of the first 36 months and 5/12 of 1% beyond them. Late: 2/3 of 1% a month. */
export function computeSsaAdjustmentFactor(claimAgeMonths: number, fraMonths: number): number {
  if (claimAgeMonths < AGE_62 || claimAgeMonths > AGE_70) throw new RangeError("Benefits can start from age 62, and credits stop at age 70.");
  const early = Math.max(0, fraMonths - claimAgeMonths);
  const late = Math.max(0, claimAgeMonths - fraMonths);
  return 1 + (late * 24 - Math.min(36, early) * 20 - Math.max(0, early - 36) * 15) / 3_600;
}

export function calculateSsaClaimingBreakeven(input: SsaClaimingInput): SsaClaimingBreakevenResult {
  const { piaAtFraMonthlyUsd, earlyClaimAgeMonths, lateClaimAgeMonths } = input;
  assertNonNegative("piaAtFraMonthlyUsd", piaAtFraMonthlyUsd);
  if (lateClaimAgeMonths <= earlyClaimAgeMonths) throw new RangeError("Choose a later claiming age that is after the earlier one.");
  const fullRetirementAgeMonths = getFullRetirementAgeMonths(input.birthYear);

  const option = (claimAgeMonths: number): SsaClaimingOption => {
    const adjustmentFactor = computeSsaAdjustmentFactor(claimAgeMonths, fullRetirementAgeMonths);
    // The adjusted amount is rounded down to a dime, and the payment to a whole dollar.
    const monthlyBenefitUsd = Math.floor(floorDime(piaAtFraMonthlyUsd * adjustmentFactor));
    return { adjustmentFactor, monthlyBenefitUsd, totalByAge85Usd: roundCents((AGE_85 - claimAgeMonths) * monthlyBenefitUsd) };
  };
  const earlyOption = option(earlyClaimAgeMonths);
  const lateOption = option(lateClaimAgeMonths);

  const monthlyGain = lateOption.monthlyBenefitUsd - earlyOption.monthlyBenefitUsd;
  const headStart = (lateClaimAgeMonths - earlyClaimAgeMonths) * earlyOption.monthlyBenefitUsd;
  return {
    fullRetirementAgeMonths,
    earlyOption,
    lateOption,
    breakevenAgeMonths: monthlyGain > 0 ? lateClaimAgeMonths + Math.ceil(headStart / monthlyGain) : null,
  };
}
