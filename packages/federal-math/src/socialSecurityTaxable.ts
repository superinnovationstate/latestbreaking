/**
 * 21. Taxable Social Security Benefits (IRC § 86; Publication 915, Worksheet 1)
 */
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export type SsTaxFilingStatus = "single_or_hoh" | "married_filing_jointly" | "married_filing_separately_lived_together";

export interface TaxableSocialSecurityInput {
  readonly filingStatus: SsTaxFilingStatus;
  readonly annualSocialSecurityBenefits: number;
  readonly otherModifiedAgi: number;
  readonly taxExemptInterest: number;
}

export interface TaxableSocialSecurityResult {
  readonly provisionalIncome: number;
  readonly baseThreshold: number;
  readonly adjustedBaseThreshold: number;
  readonly taxableBenefits: number;
  readonly taxablePercentage: number;
}

/** IRC § 86(c). Set by Congress in 1983 and 1993 and never indexed. */
const THRESHOLDS: Readonly<Record<SsTaxFilingStatus, readonly [base: number, adjustedBase: number]>> = {
  single_or_hoh: [25_000, 34_000],
  married_filing_jointly: [32_000, 44_000],
  married_filing_separately_lived_together: [0, 0],
};

export function calculateTaxableSocialSecurity(input: TaxableSocialSecurityInput): TaxableSocialSecurityResult {
  const { annualSocialSecurityBenefits: benefits, otherModifiedAgi, taxExemptInterest } = input;
  assertFiniteNonNegative(benefits, "annualSocialSecurityBenefits");
  assertFiniteNonNegative(otherModifiedAgi, "otherModifiedAgi");
  assertFiniteNonNegative(taxExemptInterest, "taxExemptInterest");
  const provisionalIncome = otherModifiedAgi + taxExemptInterest + benefits / 2;
  const [base, adjustedBase] = THRESHOLDS[input.filingStatus];

  // Half of the income between the two limits, and 85% of the income above the second.
  const halfTier = Math.min(benefits, Math.max(0, Math.min(provisionalIncome, adjustedBase) - base)) / 2;
  const upperTier = Math.max(0, provisionalIncome - adjustedBase) * 0.85;
  const taxable = Math.min(benefits * 0.85, halfTier + upperTier);
  return {
    provisionalIncome: roundCents(provisionalIncome),
    baseThreshold: base,
    adjustedBaseThreshold: adjustedBase,
    taxableBenefits: roundCents(taxable),
    taxablePercentage: benefits === 0 ? 0 : (taxable / benefits) * 100,
  };
}
