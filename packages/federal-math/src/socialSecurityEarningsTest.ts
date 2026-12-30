/**
 * 22. Social Security Retirement Earnings Test (42 U.S.C. § 403(f) — 2026 SSA Limits)
 */
import { EARNINGS_TEST } from "../data/ssa.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export type FraStatus = "under_fra_all_year" | "reaches_fra_this_year" | "at_or_above_fra";

export interface SocialSecurityEarningsTestInput {
  readonly year: RuleYear;
  readonly fraStatus: FraStatus;
  readonly annualEarnedIncome: number;
  readonly annualGrossSocialSecurityBenefit: number;
}

export interface SocialSecurityEarningsTestResult {
  readonly excessEarnings: number;
  readonly annualBenefitWithheld: number;
  readonly netAnnualBenefitPaid: number;
  readonly reductionFormula: string;
}

export function calculateSocialSecurityEarningsTest(
  input: SocialSecurityEarningsTestInput,
): SocialSecurityEarningsTestResult {
  assertFiniteNonNegative(input.annualEarnedIncome, "annualEarnedIncome");
  assertFiniteNonNegative(input.annualGrossSocialSecurityBenefit, "annualGrossSocialSecurityBenefit");

  if (input.fraStatus === "at_or_above_fra") {
    return {
      excessEarnings: 0,
      annualBenefitWithheld: 0,
      netAnnualBenefitPaid: roundCents(input.annualGrossSocialSecurityBenefit),
      reductionFormula: "No earnings limit at or after Full Retirement Age",
    };
  }

  const isYearOfFra = input.fraStatus === "reaches_fra_this_year";
  const exemptLimit = isYearOfFra ? EARNINGS_TEST[input.year].value.yearOfFraAnnual : EARNINGS_TEST[input.year].value.underFraAnnual;
  const divisor = isYearOfFra ? 3 : 2;
  const excessEarnings = Math.max(0, input.annualEarnedIncome - exemptLimit);
  const rawWithheld = Math.floor(excessEarnings / divisor);
  const annualBenefitWithheld = Math.min(input.annualGrossSocialSecurityBenefit, rawWithheld);

  return {
    excessEarnings: roundCents(excessEarnings),
    annualBenefitWithheld: roundCents(annualBenefitWithheld),
    netAnnualBenefitPaid: roundCents(Math.max(0, input.annualGrossSocialSecurityBenefit - annualBenefitWithheld)),
    reductionFormula: `$1 withheld per $${divisor} above $${exemptLimit.toLocaleString("en-US")}`,
  };
}
