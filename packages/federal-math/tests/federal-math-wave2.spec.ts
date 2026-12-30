import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateChildTaxCreditAndEitc,
  calculateConformingLoanLimit,
  calculateEstateAndGiftTax,
  calculateFafsaSai2026,
  calculateFederalPovertyGuideline2026,
  calculateGsLocalityPay2026,
  calculateMedicareCosts,
  calculateMilitaryCompensation2026,
  calculateSelfEmploymentTax,
  calculateSocialSecurityEarningsTest,
  calculateStandardMileage2026,
  calculateStudentLoanIdr2026,
  calculateTaxableSocialSecurity,
  calculateTreasuryYieldCurve,
  calculateVaFundingFee,
} from "../src/index.ts";

describe("@latestbreaking/us-federal-math Wave 2 (IDs 16–30) Statutory Golden Vectors", () => {
  it("16. Self-Employment (Schedule SE) & FICA Tax (IRC §§ 1401–1402)", () => {
    const r = calculateSelfEmploymentTax({ year: 2026, filingStatus: "single", netBusinessProfit: 100_000, w2SocialSecurityWages: 0 });
    assert.equal(r.taxableSeEarnings, 92_350);
    assert.equal(r.oasdiTax, 11_451.4);
    assert.equal(r.medicareTax, 2_678.15);
    assert.equal(r.additionalMedicareTax, 0);
    assert.equal(r.totalSeTax, 14_129.55);
    assert.equal(r.deductibleHalfSeTax, 7_064.78);

    // High earner with W-2 wages already exceeding $184,500 OASDI cap pays 0 OASDI + Additional Medicare
    const high = calculateSelfEmploymentTax({
      year: 2026,
      filingStatus: "single",
      netBusinessProfit: 100_000,
      w2SocialSecurityWages: 200_000,
    });
    assert.equal(high.oasdiTax, 0);
    assert.equal(high.additionalMedicareTax, 831.15);
  });

  it("17. Child Tax Credit & EITC (IRC §§ 24 & 32)", () => {
    const mid = calculateChildTaxCreditAndEitc({
      year: 2026,
      filingStatus: "married_filing_jointly",
      earnedIncome: 410_500,
      magi: 410_500,
      qualifyingChildrenUnder17: 2,
      otherDependents: 0,
      investmentIncome: 0,
    });
    // $10,500 over $400k -> 11 steps * $50 = $550 reduction from $4,400 -> $3,850
    assert.equal(mid.netChildTaxCredit, 3_850);
    assert.equal(mid.eitcAmount, 0);

    const low = calculateChildTaxCreditAndEitc({
      year: 2026,
      filingStatus: "head_of_household",
      earnedIncome: 22_000,
      magi: 22_000,
      qualifyingChildrenUnder17: 2,
      otherDependents: 0,
      investmentIncome: 0,
    });
    assert.equal(low.eitcAmount, 7_316);
    assert.equal(low.netChildTaxCredit, 4_400);
  });

  it("18. IRS Standard Mileage Deduction Rates (2026)", () => {
    // The IRS raised the business and medical rates on July 1, 2026.
    const half = { business: 10_000, medicalOrMoving: 1_000 };
    const none = { business: 0, medicalOrMoving: 0 };
    const first = calculateStandardMileage2026({ januaryToJune: half, julyToDecember: none, charityMiles: 500 });
    assert.deepEqual([first.businessDeduction, first.medicalMovingDeduction, first.charityDeduction, first.totalDeduction], [7_250, 205, 70, 7_525]);
    const second = calculateStandardMileage2026({ januaryToJune: none, julyToDecember: half, charityMiles: 0 });
    assert.deepEqual([second.businessDeduction, second.medicalMovingDeduction, second.totalDeduction], [7_600, 235, 7_835]);
    const both = calculateStandardMileage2026({ januaryToJune: half, julyToDecember: half, charityMiles: 0 });
    assert.equal(both.totalDeduction, 7_455 + 7_835);
  });

  it("19. Federal Estate & Gift Tax Exemption (IRC §§ 2010 & 2503)", () => {
    const r = calculateEstateAndGiftTax({
      year: 2026,
      grossEstate: 18_000_000,
      priorTaxableGifts: 500_000,
      deceasedSpouseUnusedExclusion: 0,
      currentYearAnnualGiftsToSingleDonee: 29_000,
    });
    // Annual gift exclusion $19k -> $10k taxable gift -> $18.51M total -> $3.51M excess * 40% = $1,404,000
    assert.equal(r.taxablePortionOfCurrentGift, 10_000);
    assert.equal(r.excessOverExclusion, 3_510_000);
    assert.equal(r.estimatedFederalEstateTax, 1_404_000);
  });

  it("20. Treasury Par Yield Curve & Implied 2Y->10Y Forward", () => {
    const r = calculateTreasuryYieldCurve({
      yield3MonthPct: 4.2,
      yield2YearPct: 4.0,
      yield10YearPct: 4.5,
      yield30YearPct: 4.8,
      targetTenorYears: 6,
    });
    assert.equal(r.spread2s10sBps, 50);
    assert.equal(r.spread3m10yBps, 30);
    assert.equal(r.interpolatedYieldPct, 4.25);
    assert.equal(r.implied8YearForward2Y10YPct.toFixed(3), "4.625");
  });

  it("21. Taxable Social Security Benefits (IRC § 86)", () => {
    const low = calculateTaxableSocialSecurity({
      filingStatus: "single_or_hoh",
      annualSocialSecurityBenefits: 24_000,
      otherModifiedAgi: 10_000,
      taxExemptInterest: 0,
    });
    assert.equal(low.provisionalIncome, 22_000);
    assert.equal(low.taxableBenefits, 0);

    const high = calculateTaxableSocialSecurity({
      filingStatus: "married_filing_jointly",
      annualSocialSecurityBenefits: 40_000,
      otherModifiedAgi: 100_000,
      taxExemptInterest: 0,
    });
    assert.equal(high.taxableBenefits, 34_000); // exact 85% cap
    assert.equal(high.taxablePercentage, 85);
  });

  it("22. Social Security Retirement Earnings Test (42 U.S.C. § 403(f))", () => {
    const under = calculateSocialSecurityEarningsTest({
      year: 2026,
      fraStatus: "under_fra_all_year",
      annualEarnedIncome: 34_480,
      annualGrossSocialSecurityBenefit: 24_000,
    });
    assert.equal(under.excessEarnings, 10_000);
    assert.equal(under.annualBenefitWithheld, 5_000);
    assert.equal(under.netAnnualBenefitPaid, 19_000);

    const atFra = calculateSocialSecurityEarningsTest({
      year: 2026,
      fraStatus: "at_or_above_fra",
      annualEarnedIncome: 250_000,
      annualGrossSocialSecurityBenefit: 30_000,
    });
    assert.equal(atFra.annualBenefitWithheld, 0);
  });

  it("23. Medicare Part A, B & D Out-of-Pocket Costs (CMS 2026)", () => {
    const r = calculateMedicareCosts({
      year: 2026,
      inpatientHospitalDays: 65,
      annualPartBCoveredServices: 5_283,
      annualPartDRxCostsBeforeCap: 6_000,
      partDMonthlyPremium: 40,
    });
    // Part A: $1,736 + 5 days at $434 = $3,906. Part B: $283 + 20% of $5,000 = $1,283. Part D stops at $2,100.
    assert.equal(r.partAOutOfPocket, 3_906);
    assert.equal(r.partBOutOfPocket, 1_283);
    assert.equal(r.partDRxOutOfPocket, 2_100);
  });

  it("24. VA Home Loan Funding Fee (38 U.S.C. § 3729)", () => {
    const r = calculateVaFundingFee({
      loanType: "purchase_first_use",
      homePrice: 400_000,
      downPaymentAmount: 0,
      exemptDisabledOrPurpleHeart: false,
    });
    assert.equal(r.fundingFeeRatePct, 2.15);
    assert.equal(r.fundingFeeAmount, 8_600);
    assert.equal(r.totalLoanAmount, 408_600);

    const exempt = calculateVaFundingFee({
      loanType: "purchase_subsequent_use",
      homePrice: 400_000,
      downPaymentAmount: 0,
      exemptDisabledOrPurpleHeart: true,
    });
    assert.equal(exempt.fundingFeeAmount, 0);
  });

  it("25. Federal Student Loan IDR Payment Calculator (34 CFR § 685.209)", () => {
    const r = calculateStudentLoanIdr2026({
      plan: "ibr_new_10pct",
      adjustedGrossIncome: 65_000,
      familySize: 1,
      dependents: 0,
      region: "contiguous_48_dc",
      totalLoanBalance: 50_000,
      weightedInterestRatePct: 6.0,
    });
    // 150% of $15,960 = $23,940; discretionary = $41,060; 10% / 12 = $342.17
    assert.deepEqual(r.basis, { kind: "discretionary", povertyThreshold: 23_940, annualIncome: 41_060 });
    assert.equal(r.idrMonthlyPayment, 342.17);
  });

  it("26. FAFSA Student Aid Index (SAI) & Pell Grant (20 U.S.C. § 1087oo)", () => {
    const low = calculateFafsaSai2026({
      familySize: 4,
      singleParentHousehold: true,
      region: "contiguous_48_dc",
      parentAdjustedGrossIncome: 20_000,
      parentEarnedIncome: 20_000,
      federalIncomeTaxPaid: 0,
      parentReportableNetAssets: 0,
      studentAdjustedGrossIncome: 0,
    });
    assert.equal(low.pellBasis, "maximum");
    assert.equal(low.estimatedPellGrant, 7_395);
    assert.equal(low.estimatedSai, -1_500);
  });

  it("27. HHS Federal Poverty Guidelines (2026)", () => {
    const r = calculateFederalPovertyGuideline2026({
      region: "contiguous_48_dc",
      householdSize: 4,
      householdIncome: 49_500,
    });
    // $15,960 + 3 * $5,680 = $33,000
    assert.equal(r.fpl100, 33_000);
    assert.equal(r.fpl150Idr, 49_500);
    assert.equal(r.incomePctOfFpl, 150);
  });

  it("28. OPM General Schedule (GS) Locality Pay (5 U.S.C. §§ 5332, 5304)", () => {
    const gs13 = calculateGsLocalityPay2026({ grade: 13, step: 1, locality: "washington_dc" });
    assert.equal(gs13.baseSalary, 90_925);
    assert.equal(gs13.annualSalary, 121_785);
    assert.equal(gs13.cappedAtExIv, false);

    // GS-15 Step 10 in San Francisco hits the statutory EX-IV pay cap ($197,200)
    const capped = calculateGsLocalityPay2026({ grade: 15, step: 10, locality: "san_francisco" });
    assert.equal(capped.cappedAtExIv, true);
    assert.equal(capped.annualSalary, 197_200);
  });

  it("29. Military Base Pay, BAS & BAH Estimator (DoD DTMO / DFAS 2026)", () => {
    // Basic pay and BAS from the official tables; the reader supplies the BAH rate.
    const r = calculateMilitaryCompensation2026({ payGrade: "O-3", yearsOfService: 6, monthlyBah: 3_000 });
    assert.equal(r.monthlyBasePay, 7_382.7);
    assert.equal(r.monthlyBasTaxFree, 328.48);
    assert.equal(r.monthlyBahTaxFree, 3_000);
    assert.equal(r.totalMonthlyCompensation, 10_711.18);
    assert.equal(calculateMilitaryCompensation2026({ payGrade: "E-5", yearsOfService: 6, monthlyBah: 0 }).monthlyBasTaxFree, 476.95);
  });

  it("30. FHFA Conforming Loan Limits (HERA 2026)", () => {
    const r = calculateConformingLoanLimit({
      year: 2026,
      units: 1,
      countyTier: "baseline",
      purchasePrice: 950_000,
      downPaymentAmount: 100_000,
    });
    assert.equal(r.conformingLimit, 832_750);
    assert.equal(r.isConforming, false);
    assert.equal(r.amountOverLimit, 17_250);
    assert.equal(r.minDownPaymentToStayConforming, 117_250);
  });
});
