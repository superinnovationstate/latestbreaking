/**
 * 16. Self-Employment (Schedule SE) & FICA Tax Calculator (IRS / SSA — IRC §§ 1401–1402)
 * TY 2026 OASDI Wage Base: $184,500
 */
import { OASDI_WAGE_BASE } from "../data/ssa.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents, type FilingStatus } from "./common.ts";

export const SE_NET_EARNINGS_FACTOR = 0.9235;
export const SE_OASDI_RATE = 0.124;
export const SE_MEDICARE_RATE = 0.029;
export const SE_ADDITIONAL_MEDICARE_RATE = 0.009;

export const ADDITIONAL_MEDICARE_THRESHOLD: Readonly<Record<FilingStatus, number>> = Object.freeze({
  single: 200_000,
  head_of_household: 200_000,
  married_filing_jointly: 250_000,
  married_filing_separately: 125_000,
});

export interface SelfEmploymentTaxInput {
  readonly year: RuleYear;
  readonly filingStatus: FilingStatus;
  readonly netBusinessProfit: number;
  readonly w2SocialSecurityWages: number;
}

export interface SelfEmploymentTaxResult {
  readonly taxableSeEarnings: number;
  readonly oasdiTax: number;
  readonly medicareTax: number;
  readonly additionalMedicareTax: number;
  readonly totalSeTax: number;
  readonly deductibleHalfSeTax: number;
}

export function calculateSelfEmploymentTax(input: SelfEmploymentTaxInput): SelfEmploymentTaxResult {
  assertFiniteNonNegative(input.netBusinessProfit, "netBusinessProfit");
  const w2Wages = input.w2SocialSecurityWages;
  assertFiniteNonNegative(w2Wages, "w2SocialSecurityWages");

  // Schedule SE: if net earnings < $400, zero SE tax
  const taxableSeEarnings = input.netBusinessProfit * SE_NET_EARNINGS_FACTOR;
  if (taxableSeEarnings < 400) {
    return {
      taxableSeEarnings: roundCents(taxableSeEarnings),
      oasdiTax: 0,
      medicareTax: 0,
      additionalMedicareTax: 0,
      totalSeTax: 0,
      deductibleHalfSeTax: 0,
    };
  }

  const remainingOasdiRoom = Math.max(0, OASDI_WAGE_BASE[input.year].value - w2Wages);
  const oasdiTaxable = Math.min(taxableSeEarnings, remainingOasdiRoom);
  const oasdiTax = oasdiTaxable * SE_OASDI_RATE;
  const medicareTax = taxableSeEarnings * SE_MEDICARE_RATE;

  const threshold = ADDITIONAL_MEDICARE_THRESHOLD[input.filingStatus];
  const combinedMedicareBase = w2Wages + taxableSeEarnings;
  const addlBase = Math.max(0, combinedMedicareBase - Math.max(threshold, w2Wages));
  const additionalMedicareTax = addlBase * SE_ADDITIONAL_MEDICARE_RATE;

  const coreSeTax = oasdiTax + medicareTax;
  const deductibleHalfSeTax = coreSeTax * 0.5; // Additional Medicare tax is NOT included in the 50% deduction (IRC § 164(f))

  return {
    taxableSeEarnings: roundCents(taxableSeEarnings),
    oasdiTax: roundCents(oasdiTax),
    medicareTax: roundCents(medicareTax),
    additionalMedicareTax: roundCents(additionalMedicareTax),
    totalSeTax: roundCents(coreSeTax + additionalMedicareTax),
    deductibleHalfSeTax: roundCents(deductibleHalfSeTax),
  };
}
