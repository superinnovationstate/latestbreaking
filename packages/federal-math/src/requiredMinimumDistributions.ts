/**
 * Wave 1 #5: Required Minimum Distributions
 * Authority: IRC § 401(a)(9); 26 CFR §§ 1.401(a)(9)-2 (starting age) and 1.401(a)(9)-9(c) (Uniform Lifetime Table)
 */
import { UNIFORM_LIFETIME_TABLE } from "../data/irsRmd.ts";
import { assertNonNegative, roundCents } from "./common.ts";

export interface RmdInput {
  readonly priorYearEndBalance: number;
  readonly distributionYear: number;
  readonly birthYear: number;
}

export interface RmdResult {
  /** The age the owner reaches during the distribution year. */
  readonly age: number;
  /** Null for people born before 1951, whose distributions began under earlier rules. */
  readonly rmdStartAge: 73 | 75 | null;
  readonly distributionPeriod: number | null;
  readonly requiredMinimumDistribution: number;
  readonly effectiveWithdrawalRate: number;
}

/** The starting age for people born in 1959 is proposed, not final. */
export function getRmdStartAge(birthYear: number): 73 | 75 | null {
  if (birthYear < 1951) return null;
  return birthYear < 1960 ? 73 : 75;
}

const OLDEST_TABLE_AGE = 120;

export function calculateRmd(input: RmdInput): RmdResult {
  const { priorYearEndBalance, distributionYear, birthYear } = input;
  assertNonNegative("priorYearEndBalance", priorYearEndBalance);
  const age = distributionYear - birthYear;
  // From 2026 on, everyone born before 1951 is at least 76, so their distributions have begun.
  if (distributionYear < 2026 || age < 0) throw new RangeError("The distribution year must be 2026 or later, and after the birth year.");
  const rmdStartAge = getRmdStartAge(birthYear);
  if (rmdStartAge !== null && age < rmdStartAge) {
    return { age, rmdStartAge, distributionPeriod: null, requiredMinimumDistribution: 0, effectiveWithdrawalRate: 0 };
  }
  const distributionPeriod = UNIFORM_LIFETIME_TABLE.value[Math.min(OLDEST_TABLE_AGE, age)]!;
  return {
    age,
    rmdStartAge,
    distributionPeriod,
    requiredMinimumDistribution: roundCents(priorYearEndBalance / distributionPeriod),
    effectiveWithdrawalRate: 1 / distributionPeriod,
  };
}
