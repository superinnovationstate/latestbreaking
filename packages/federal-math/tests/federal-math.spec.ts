import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateFederalIncomeTax,
  calculatePayrollWithholding,
  calculateLongTermCapitalGains,
  calculateNiit,
  calculateRmd,
  calculateRetirementLimits,
  calculateEstimatedTaxSafeHarbor,
  calculateSeriesIBond,
  calculateTreasuryBillYield,
  calculateSocialSecurityPia,
  calculateSsaClaimingBreakeven,
  calculateSocialSecurityCola,
  calculateMedicareIrmaa,
  calculateVaCombinedDisability,
  calculateCpiPurchasingPower,
} from "../src/index.ts";

describe("@latestbreaking/us-federal-math Wave 1 Statutory Golden Vectors (15 modules)", () => {
  it("1. Federal Income Tax Brackets 2026 (Single & MFJ)", () => {
    const single = calculateFederalIncomeTax({
      year: 2026,
      filingStatus: "single",
      grossIncome: 100000,
      deductionMode: "standard",
    });
    // Taxable = 100,000 - 16,100 = 83,900
    // 10% on 12,400 = 1,240
    // 12% on (50,400 - 12,400 = 38,000) = 4,560
    // 22% on (83,900 - 50,400 = 33,500) = 7,370
    // Total = 13,170.00
    assert.equal(single.deductionUsed, 16100);
    assert.equal(single.taxableIncome, 83900);
    assert.equal(single.federalTax, 13170);
    assert.equal(single.marginalRate, 0.22);

    const mfjSenior = calculateFederalIncomeTax({
      year: 2026,
      filingStatus: "married_filing_jointly",
      grossIncome: 120000,
      deductionMode: "standard",
      age65OrOlderCount: 2,
    });
    assert.equal(mfjSenior.deductionUsed, 32200 + 2 * 1650);
  });

  it("2. Payroll Withholding Tables 2026 (IRS Pub 15-T + OASDI cap)", () => {
    const biweekly = calculatePayrollWithholding({
      year: 2026,
      payFrequency: "biweekly",
      grossPayPerPeriod: 4000,
      preTaxDeductionsPerPeriod: 300,
      w4Status: "single_or_mfs",
      step2CheckboxChecked: false,
      step3DependentCreditsAnnual: 0,
      step4aOtherIncomeAnnual: 0,
      step4bDeductionsAnnual: 0,
      step4cExtraWithholdingPerPeriod: 0,
      ytdFicaWagesPrior: 0,
    });
    // 3,700 x 26 - 16,100 = 80,100; 5,800 + 22% of 29,700 = 12,334; / 26
    assert.equal(biweekly.federalIncomeTaxWithholding, 474.38);
    assert.equal(biweekly.socialSecurityTax, 248); // 4000 * 0.062
    assert.equal(biweekly.medicareTax, 58); // 4000 * 0.0145
    assert.equal(biweekly.additionalMedicareTax, 0);

    // High earner crossing $184,500 OASDI cap and $200,000 Additional Medicare threshold
    const highEarner = calculatePayrollWithholding({
      year: 2026,
      payFrequency: "monthly",
      grossPayPerPeriod: 25000,
      preTaxDeductionsPerPeriod: 0,
      w4Status: "single_or_mfs",
      step2CheckboxChecked: false,
      step3DependentCreditsAnnual: 0,
      step4aOtherIncomeAnnual: 0,
      step4bDeductionsAnnual: 0,
      step4cExtraWithholdingPerPeriod: 0,
      ytdFicaWagesPrior: 180000,
    });
    assert.equal(highEarner.socialSecurityTax, 279); // (184500 - 180000) * 0.062 = 4500 * 0.062
    assert.equal(highEarner.additionalMedicareTax, 45); // (205000 - 200000) * 0.009
  });

  it("3. Long-Term Capital Gains 2026 stacking (0% / 15% / 20%)", () => {
    const res = calculateLongTermCapitalGains({
      year: 2026,
      filingStatus: "single",
      taxableOrdinaryIncome: 40000,
      longTermCapitalGains: 20000,
    });
    // 0% room = 49,450 - 40,000 = 9,450; 15% = 10,550 -> tax = 1,582.50
    assert.equal(res.gainsAtZeroPercent, 9450);
    assert.equal(res.gainsAtFifteenPercent, 10550);
    assert.equal(res.gainsAtTwentyPercent, 0);
    assert.equal(res.totalLtcgTax, 1582.5);
  });

  it("4. Net Investment Income Tax (IRC § 1411 — 3.8%)", () => {
    const res = calculateNiit({
      filingStatus: "married_filing_jointly",
      modifiedAgi: 290000,
      netInvestmentIncome: 60000,
    });
    // Lesser of NII (60,000) and MAGI excess (290,000 - 250,000 = 40,000) => 40,000 * 3.8% = 1,520
    assert.equal(res.taxableBase, 40000);
    assert.equal(res.niitTax, 1520);
  });

  it("5. Required Minimum Distributions (Uniform Lifetime Table III & SECURE 2.0)", () => {
    const age73 = calculateRmd({
      priorYearEndBalance: 530000,
      distributionYear: 2026,
      birthYear: 1953,
    });
    assert.equal(age73.rmdStartAge, 73);
    assert.equal(age73.age, 73);
    assert.equal(age73.distributionPeriod, 26.5);
    assert.equal(age73.requiredMinimumDistribution, 20000);

    const born1961 = calculateRmd({
      priorYearEndBalance: 500000,
      distributionYear: 2034,
      birthYear: 1961,
    });
    assert.equal(born1961.rmdStartAge, 75);
    assert.equal(born1961.distributionPeriod, null);
    assert.equal(born1961.requiredMinimumDistribution, 0);
  });

  it("6. 401(k), IRA & HSA Contribution Limits 2026 (including SECURE 2.0 ages 60-63)", () => {
    const age61 = calculateRetirementLimits({
      year: 2026,
      ageAtYearEnd: 61,
      filingStatus: "single",
      modifiedAgi: 140000,
      hsaCoverage: "self_only",
    });
    assert.equal(age61.elective401kTotal, 24500 + 11250);
    assert.equal(age61.iraTotal, 8600);
    assert.equal(age61.rothIraAllowedLimit, 8600);
    assert.equal(age61.hsaTotal, 5400); // 4400 + 1000
  });

  it("7. Estimated Tax Safe Harbor (IRC § 6654 110% high-income rule & $1,000 exemption)", () => {
    const highInc = calculateEstimatedTaxSafeHarbor({
      filingStatus: "single",
      priorYearAgi: 180000,
      priorYearTotalTax: 30000,
      estimatedCurrentYearTax: 40000,
      expectedCurrentYearWithholding: 25000,
    });
    assert.equal(highInc.priorYearMultiplier, 1.1);
    assert.equal(highInc.priorYearSafeHarbor, 33000);
    assert.equal(highInc.ninetyPercentCurrentYear, 36000);
    assert.equal(highInc.requiredAnnualPayment, 33000);
    assert.equal(highInc.remainingEstimatedTaxNeeded, 8000);
    assert.equal(highInc.quarterlyInstallment, 2000);
  });

  it("8. Series I Savings Bond Composite Rate (31 CFR § 359.13)", () => {
    // Example: 1.20% fixed + 1.56% semiannual inflation -> 0.012 + 0.0312 + 0.0001872 = 4.33872% -> 4.34%
    const res = calculateSeriesIBond({
      fixedRateDecimal: 0.012,
      semiannualInflationDecimal: 0.0156,
      principalUsd: 10000,
      holdingMonths: 12,
    });
    assert.equal(res.compositeRatePercent, 4.34);
    assert.equal(res.earlyRedemptionPenaltyApplied, true);

    // Deflation floor check (31 CFR § 359.13 floors composite at 0.00%)
    const floored = calculateSeriesIBond({
      fixedRateDecimal: 0.005,
      semiannualInflationDecimal: -0.02,
      principalUsd: 100,
      holdingMonths: 12,
    });
    assert.equal(floored.compositeRatePercent, 0);
  });

  it("9. Treasury Bill Auction Yield & Price (31 CFR Part 356 App. B)", () => {
    // 13-week (91-day) T-Bill at 4.50% discount rate, $10,000 par:
    // P = 100 * (1 - 91 * 0.045 / 360) = 98.8625 -> $9,886.25
    const tbill = calculateTreasuryBillYield({
      parValueUsd: 10000,
      discountRateDecimal: 0.045,
      daysToMaturity: 91,
      yearBasis: 365,
    });
    assert.equal(tbill.pricePer100, 98.8625);
    assert.equal(tbill.purchasePriceUsd, 9886.25);
    assert.equal(tbill.discountAmountUsd, 113.75);
    assert.equal(tbill.investmentRatePercent, 4.615);
  });

  it("10. Social Security PIA Bend Points 2026 (42 U.S.C. § 415(a) floor to $0.10)", () => {
    const res = calculateSocialSecurityPia({ year: 2026, aimeUsd: 6000.89 });
    // Floored AIME = 6000
    // 0.90 * 1286 = 1157.40
    // 0.32 * (6000 - 1286 = 4714) = 1508.48
    // Total = 2665.88 -> floored to $0.10 = 2665.80
    assert.deepEqual([res.tier1Amount, res.tier2Amount, res.tier3Amount], [1157.4, 1508.48, 0]);
    assert.equal(res.piaMonthlyUsd, 2665.8);
  });

  it("11. Social Security Claiming Breakeven (Age 62 vs 70 for 1960+ cohort, FRA 67)", () => {
    const res = calculateSsaClaimingBreakeven({
      birthYear: 1965,
      piaAtFraMonthlyUsd: 3000,
      earlyClaimAgeMonths: 62 * 12,
      lateClaimAgeMonths: 70 * 12,
    });
    assert.equal(res.fullRetirementAgeMonths, 67 * 12);
    // 60 months early: 36 * 5/9% + 24 * 5/12% = 20% + 10% = 30% reduction -> 0.70 * 3000 = 2100
    assert.equal(res.earlyOption.adjustmentFactor, 0.7);
    assert.equal(res.earlyOption.monthlyBenefitUsd, 2100);
    // 36 months delayed: 36 * 2/3% = +24% -> 1.24 * 3000 = 3720
    assert.equal(res.lateOption.adjustmentFactor, 1.24);
    assert.equal(res.lateOption.monthlyBenefitUsd, 3720);
    // Foregone = 96 * 2100 = 201,600; gain = 1620/mo -> ceil(124.44) = 125 months after age 70 = 80.42 yrs
    assert.equal(res.breakevenAgeMonths, 840 + 125);
  });

  it("12. Social Security COLA Formula (42 U.S.C. § 415(i) Q3 CPI-W)", () => {
    const res = calculateSocialSecurityCola({
      baseQ3Average: 308.729,
      currentQ3Average: 317.265,
      currentMonthlyBenefitUsd: 2000,
    });
    assert.equal(res.statutoryColaPercent, 2.8);
    assert.equal(res.adjustedPiaMonthlyUsd, 2056);
  });

  it("13. Medicare Part B & D IRMAA Brackets 2026 ($1 cliff precision)", () => {
    const tier1 = calculateMedicareIrmaa({ year: 2026, filingStatus: "single", lookbackMagiUsd: 109000 });
    assert.equal(tier1.tier, 1);
    assert.equal(tier1.partBIrmaaMonthly, 0);
    assert.equal(tier1.nextCliffMagiUsd, 109001);

    const tier2 = calculateMedicareIrmaa({ year: 2026, filingStatus: "single", lookbackMagiUsd: 109001 });
    assert.equal(tier2.tier, 2);
    assert.equal(tier2.partBIrmaaMonthly, 81.2);
    assert.equal(tier2.partDIrmaaMonthly, 14.5);
  });

  it("14. VA Combined Disability Rating & Bilateral Factor (38 CFR §§ 4.25, 4.26)", () => {
    // Classic 38 CFR § 4.25 test: 50% + 30% -> 50 + 50*0.30 = 65 -> rounds UP to 70%
    const basic = calculateVaCombinedDisability([{ ratingPercent: 50, side: "none" }, { ratingPercent: 30, side: "none" }]);
    assert.equal(basic.rawCombinedPercent, 65);
    assert.equal(basic.finalVaRatingPercent, 70);

    // Bilateral factor 38 CFR § 4.26: Left leg 20% + Right leg 10% -> 28%, +10% bilateral = 30.8 -> 31%
    // Combined with non-bilateral 50%: 50 + (50 * 0.31) = 65.5 -> 66 -> 70%
    const bilateral = calculateVaCombinedDisability([
      { ratingPercent: 50, side: "none" },
      { ratingPercent: 20, side: "left_leg" },
      { ratingPercent: 10, side: "right_leg" },
    ]);
    assert.deepEqual(bilateral.bilateral, { base: 28, bonus: 2.8, value: 31 });
    assert.equal(bilateral.rawCombinedPercent, 66);
    assert.equal(bilateral.finalVaRatingPercent, 70);
  });

  it("15. BLS CPI-U Purchasing Power (CUUR0000SA0)", () => {
    const res = calculateCpiPurchasingPower({
      amountUsd: 100,
      baseYear: 2000,
      targetYear: 2024,
    });
    // 100 * (313.689 / 172.2) = 182.1655 -> 182.17
    assert.equal(res.adjustedAmountUsd, 182.17);
    assert.equal(res.cumulativeInflationPercent, 82.17);
  });
});
