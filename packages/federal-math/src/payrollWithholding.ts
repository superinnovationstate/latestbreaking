/**
 * Wave 1 #2: Federal Payroll Withholding Tables (IRS Publication 15-T, 2026)
 * Authority: IRC §§ 3402, 3101; IRS Publication 15-T (2026) Percentage Method for Automated Payroll Systems
 */
import { assertNonNegative, roundCents } from "./common.ts";
import { STANDARD_DEDUCTION } from "../data/irs.ts";
import { OASDI_WAGE_BASE } from "../data/ssa.ts";
import type { RuleYear } from "../data/source.ts";
import { incomeTaxBrackets } from "./federalIncomeTax.ts";

export type PayFrequency = "weekly" | "biweekly" | "semimonthly" | "monthly";
export type W4FilingStatus = "single_or_mfs" | "married_filing_jointly" | "head_of_household";

export interface PayrollWithholdingInput {
  readonly year: RuleYear;
  readonly payFrequency: PayFrequency;
  readonly grossPayPerPeriod: number;
  readonly preTaxDeductionsPerPeriod: number;
  readonly w4Status: W4FilingStatus;
  readonly step2CheckboxChecked: boolean;
  readonly step3DependentCreditsAnnual: number;
  readonly step4aOtherIncomeAnnual: number;
  readonly step4bDeductionsAnnual: number;
  readonly step4cExtraWithholdingPerPeriod: number;
  readonly ytdFicaWagesPrior: number;
}

export interface PayrollWithholdingResult {
  readonly federalIncomeTaxWithholding: number;
  readonly socialSecurityTax: number;
  readonly medicareTax: number;
  readonly additionalMedicareTax: number;
  readonly totalTaxesWithheld: number;
  readonly netPayPerPeriod: number;
}

export const PAY_PERIODS_PER_YEAR: Readonly<Record<PayFrequency, number>> = Object.freeze({
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
});

export const OASDI_EMPLOYEE_RATE = 0.062;
export const MEDICARE_EMPLOYEE_RATE = 0.0145;
export const ADDITIONAL_MEDICARE_THRESHOLD_SINGLE = 200000;
export const ADDITIONAL_MEDICARE_RATE = 0.009;

export function calculatePayrollWithholding(input: PayrollWithholdingInput): PayrollWithholdingResult {
  assertNonNegative("grossPayPerPeriod", input.grossPayPerPeriod);
  const preTax = input.preTaxDeductionsPerPeriod;
  assertNonNegative("preTaxDeductionsPerPeriod", preTax);
  const step3 = input.step3DependentCreditsAnnual;
  const step4a = input.step4aOtherIncomeAnnual;
  const step4b = input.step4bDeductionsAnnual;
  const step4c = input.step4cExtraWithholdingPerPeriod;
  const ytdPrior = input.ytdFicaWagesPrior;
  assertNonNegative("step3DependentCreditsAnnual", step3);
  assertNonNegative("step4aOtherIncomeAnnual", step4a);
  assertNonNegative("step4bDeductionsAnnual", step4b);
  assertNonNegative("step4cExtraWithholdingPerPeriod", step4c);
  assertNonNegative("ytdFicaWagesPrior", ytdPrior);

  const periods = PAY_PERIODS_PER_YEAR[input.payFrequency];
  const taxableWagesPerPeriod = roundCents(Math.max(0, input.grossPayPerPeriod - preTax));

  // IRS Pub 15-T Step 1: Adjust employee's wage amount
  const annualizedWages = taxableWagesPerPeriod * periods;
  const mappedStatus =
    input.w4Status === "married_filing_jointly"
      ? "married_filing_jointly"
      : input.w4Status === "head_of_household"
        ? "head_of_household"
        : "single";

  const step2Checked = input.step2CheckboxChecked;
  // Pub. 15-T's worksheet subtracts part of the standard deduction and its tables hold the rest, so
  // subtracting the whole deduction from the statutory brackets gives the same tentative withholding.
  const standardDeduction = STANDARD_DEDUCTION[input.year].value[mappedStatus];
  const tableStdDeduction = step2Checked ? standardDeduction / 2 : standardDeduction;

  const adjustedAnnualWage = roundCents(
    Math.max(0, annualizedWages + step4a - step4b - tableStdDeduction),
  );

  // Step 2: Compute tentative annual withholding using the year's exact brackets (halved widths if Step 2 checkbox is checked)
  const brackets = incomeTaxBrackets(input.year, mappedStatus);
  const widthFactor = step2Checked ? 0.5 : 1.0;
  const tentativeAnnualTax = brackets.reduce(
    (tax, b) => tax + Math.max(0, Math.min(adjustedAnnualWage, b.max * widthFactor) - b.min * widthFactor) * b.rate,
    0,
  );

  // Step 3 & Step 4(c)
  const annualAfterCredits = Math.max(0, tentativeAnnualTax - step3);
  const federalIncomeTaxWithholding = roundCents(annualAfterCredits / periods + step4c);

  // FICA (OASDI 6.2% up to the wage base + Medicare 1.45% + 0.9% employer-withheld over $200,000 YTD)
  const remainingOasdiRoom = Math.max(0, OASDI_WAGE_BASE[input.year].value - ytdPrior);
  const oasdiTaxable = Math.min(input.grossPayPerPeriod, remainingOasdiRoom);
  const socialSecurityTax = roundCents(oasdiTaxable * OASDI_EMPLOYEE_RATE);
  const medicareTax = roundCents(input.grossPayPerPeriod * MEDICARE_EMPLOYEE_RATE);

  const ytdAfter = ytdPrior + input.grossPayPerPeriod;
  const addlMedTaxable = Math.max(0, ytdAfter - Math.max(ytdPrior, ADDITIONAL_MEDICARE_THRESHOLD_SINGLE));
  const additionalMedicareTax = roundCents(addlMedTaxable * ADDITIONAL_MEDICARE_RATE);

  const totalTaxesWithheld = roundCents(
    federalIncomeTaxWithholding + socialSecurityTax + medicareTax + additionalMedicareTax,
  );
  const netPayPerPeriod = roundCents(Math.max(0, input.grossPayPerPeriod - preTax - totalTaxesWithheld));

  return {
    federalIncomeTaxWithholding,
    socialSecurityTax,
    medicareTax,
    additionalMedicareTax,
    totalTaxesWithheld,
    netPayPerPeriod,
  };
}
