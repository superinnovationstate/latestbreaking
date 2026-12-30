/**
 * Wave 1 #7: Estimated Tax Safe Harbor (Form 1040-ES / Form 2210)
 * Authority: IRC § 6654(d)(1)(B) & § 6654(e)(1)
 */
import { assertNonNegative, roundCents, type FilingStatus } from "./common.ts";

export interface EstimatedTaxSafeHarborInput {
  readonly filingStatus: FilingStatus;
  readonly priorYearAgi: number;
  readonly priorYearTotalTax: number;
  readonly estimatedCurrentYearTax: number;
  readonly expectedCurrentYearWithholding: number;
}

export interface EstimatedTaxSafeHarborResult {
  readonly priorYearMultiplier: 1.0 | 1.1;
  readonly ninetyPercentCurrentYear: number;
  readonly priorYearSafeHarbor: number;
  readonly requiredAnnualPayment: number;
  readonly remainingEstimatedTaxNeeded: number;
  readonly quarterlyInstallment: number;
}

export function calculateEstimatedTaxSafeHarbor(input: EstimatedTaxSafeHarborInput): EstimatedTaxSafeHarborResult {
  assertNonNegative("priorYearAgi", input.priorYearAgi);
  assertNonNegative("priorYearTotalTax", input.priorYearTotalTax);
  assertNonNegative("estimatedCurrentYearTax", input.estimatedCurrentYearTax);
  assertNonNegative("expectedCurrentYearWithholding", input.expectedCurrentYearWithholding);

  const highIncomeThreshold = input.filingStatus === "married_filing_separately" ? 75000 : 150000;
  const priorYearMultiplier: 1.0 | 1.1 = input.priorYearAgi > highIncomeThreshold ? 1.1 : 1.0;

  const ninetyPercentCurrentYear = roundCents(input.estimatedCurrentYearTax * 0.9);
  const priorYearSafeHarbor = roundCents(input.priorYearTotalTax * priorYearMultiplier);

  // IRC § 6654(e)(1): No underpayment penalty if current year tax minus withholding < $1,000
  const deMinimisExempt = roundCents(input.estimatedCurrentYearTax - input.expectedCurrentYearWithholding) < 1000;

  const requiredAnnualPayment = deMinimisExempt
    ? 0
    : roundCents(Math.min(ninetyPercentCurrentYear, priorYearSafeHarbor));
  const remainingEstimatedTaxNeeded = deMinimisExempt
    ? 0
    : roundCents(Math.max(0, requiredAnnualPayment - input.expectedCurrentYearWithholding));
  const quarterlyInstallment = roundCents(remainingEstimatedTaxNeeded / 4);

  return {
    priorYearMultiplier,
    ninetyPercentCurrentYear,
    priorYearSafeHarbor,
    requiredAnnualPayment,
    remainingEstimatedTaxNeeded,
    quarterlyInstallment,
  };
}
