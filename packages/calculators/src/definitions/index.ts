/** Every Step 0 calculator, keyed by slug. Node-side only: each browser bundle imports one definition (R3.13). */
import type { CalculatorDefinition } from "./definition.ts";
import { calculator as federalIncomeTaxBrackets } from "./federal-income-tax-brackets.ts";
import { calculator as payrollWithholdingTables } from "./payroll-withholding-tables.ts";
import { calculator as longTermCapitalGainsTax } from "./long-term-capital-gains-tax.ts";
import { calculator as netInvestmentIncomeTax } from "./net-investment-income-tax.ts";
import { calculator as requiredMinimumDistributions } from "./required-minimum-distributions.ts";
import { calculator as retirement401kIraHsaLimits } from "./retirement-401k-ira-hsa-limits.ts";
import { calculator as estimatedTaxSafeHarbor } from "./estimated-tax-safe-harbor.ts";
import { calculator as seriesISavingsBondRates } from "./series-i-savings-bond-rates.ts";
import { calculator as treasuryBillAuctionYields } from "./treasury-bill-auction-yields.ts";
import { calculator as socialSecurityPiaBendPoints } from "./social-security-pia-bend-points.ts";
import { calculator as socialSecurityClaimingBreakeven } from "./social-security-claiming-breakeven.ts";
import { calculator as socialSecurityColaAdjustments } from "./social-security-cola-adjustments.ts";
import { calculator as medicarePartBIrmaaBrackets } from "./medicare-part-b-irmaa-brackets.ts";
import { calculator as vaCombinedDisabilityRating } from "./va-combined-disability-rating.ts";
import { calculator as cpiUPurchasingPower } from "./cpi-u-purchasing-power.ts";
import { calculator as selfEmploymentFicaTax } from "./self-employment-fica-tax.ts";
import { calculator as childTaxCreditAndEitc } from "./child-tax-credit-and-eitc.ts";
import { calculator as standardMileageDeductionRates } from "./standard-mileage-deduction-rates.ts";
import { calculator as estateAndGiftTaxExemption } from "./estate-and-gift-tax-exemption.ts";
import { calculator as treasuryParYieldCurve } from "./treasury-par-yield-curve.ts";
import { calculator as socialSecurityTaxableBenefits } from "./social-security-taxable-benefits.ts";
import { calculator as socialSecurityEarningsTest } from "./social-security-earnings-test.ts";
import { calculator as medicarePartABDCosts } from "./medicare-part-a-b-d-costs.ts";
import { calculator as vaHomeLoanFundingFee } from "./va-home-loan-funding-fee.ts";
import { calculator as federalStudentLoanIdrPayments } from "./federal-student-loan-idr-payments.ts";
import { calculator as fafsaStudentAidIndex } from "./fafsa-student-aid-index.ts";
import { calculator as federalPovertyGuidelines } from "./federal-poverty-guidelines.ts";
import { calculator as generalScheduleLocalityPay } from "./general-schedule-locality-pay.ts";
import { calculator as militaryBahAndBasePay } from "./military-bah-and-base-pay.ts";
import { calculator as conformingLoanLimitsByCounty } from "./conforming-loan-limits-by-county.ts";

export const CALCULATORS: Readonly<Record<string, CalculatorDefinition>> = Object.freeze({
  "federal-income-tax-brackets": federalIncomeTaxBrackets,
  "payroll-withholding-tables": payrollWithholdingTables,
  "long-term-capital-gains-tax": longTermCapitalGainsTax,
  "net-investment-income-tax": netInvestmentIncomeTax,
  "required-minimum-distributions": requiredMinimumDistributions,
  "retirement-401k-ira-hsa-limits": retirement401kIraHsaLimits,
  "estimated-tax-safe-harbor": estimatedTaxSafeHarbor,
  "series-i-savings-bond-rates": seriesISavingsBondRates,
  "treasury-bill-auction-yields": treasuryBillAuctionYields,
  "social-security-pia-bend-points": socialSecurityPiaBendPoints,
  "social-security-claiming-breakeven": socialSecurityClaimingBreakeven,
  "social-security-cola-adjustments": socialSecurityColaAdjustments,
  "medicare-part-b-irmaa-brackets": medicarePartBIrmaaBrackets,
  "va-combined-disability-rating": vaCombinedDisabilityRating,
  "cpi-u-purchasing-power": cpiUPurchasingPower,
  "self-employment-fica-tax": selfEmploymentFicaTax,
  "child-tax-credit-and-eitc": childTaxCreditAndEitc,
  "standard-mileage-deduction-rates": standardMileageDeductionRates,
  "estate-and-gift-tax-exemption": estateAndGiftTaxExemption,
  "treasury-par-yield-curve": treasuryParYieldCurve,
  "social-security-taxable-benefits": socialSecurityTaxableBenefits,
  "social-security-earnings-test": socialSecurityEarningsTest,
  "medicare-part-a-b-d-costs": medicarePartABDCosts,
  "va-home-loan-funding-fee": vaHomeLoanFundingFee,
  "federal-student-loan-idr-payments": federalStudentLoanIdrPayments,
  "fafsa-student-aid-index": fafsaStudentAidIndex,
  "federal-poverty-guidelines": federalPovertyGuidelines,
  "general-schedule-locality-pay": generalScheduleLocalityPay,
  "military-bah-and-base-pay": militaryBahAndBasePay,
  "conforming-loan-limits-by-county": conformingLoanLimitsByCounty,
});
