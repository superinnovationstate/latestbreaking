/**
 * Totals the agencies print themselves, copied from their documents. Each is computed here from several
 * constants, so a wrong bracket, rate or table cell shows up as a wrong total.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateChildTaxCreditAndEitc,
  calculateCpiPurchasingPower,
  calculateFafsaSai2026,
  calculateFederalIncomeTax,
  calculateFederalPovertyGuideline2026,
  calculateGsLocalityPay2026,
  calculateLongTermCapitalGains,
  calculateEstateAndGiftTax,
  calculateMedicareCosts,
  calculateMedicareIrmaa,
  calculateStandardMileage2026,
  calculateRetirementLimits,
  calculateSelfEmploymentTax,
  calculateSocialSecurityEarningsTest,
  calculateStudentLoanIdr2026,
  calculateTreasuryBillYield,
  calculateVaFundingFee,
  conformingCeiling,
  irmaaTiers,
  monthlyBasicPay2026,
} from "../src/index.ts";
import { CONFORMING_BASELINE } from "../data/fhfa.ts";
import { COLA_HISTORY, PIA_BEND_POINTS } from "../data/ssa.ts";
import type { RuleYear } from "../data/source.ts";
import { STANDARD_DEDUCTION } from "../data/irs.ts";
import { UNIFORM_LIFETIME_TABLE } from "../data/irsRmd.ts";

describe("Totals printed in the official documents", () => {
  it("IRS Rev. Procs. 2025-32 and 2026-35, Tables 1-4: tax at each bracket edge", () => {
    const printed = {
      2026: {
        married_filing_jointly: [[24_800, 2_480], [100_800, 11_600], [211_400, 35_932], [403_550, 82_048], [512_450, 116_896], [768_700, 206_583.5]],
        head_of_household: [[17_700, 1_770], [67_450, 7_740], [105_700, 16_155], [201_750, 39_207], [256_200, 56_631], [640_600, 191_171]],
        single: [[12_400, 1_240], [50_400, 5_800], [105_700, 17_966], [201_775, 41_024], [256_225, 58_448], [640_600, 192_979.25]],
        married_filing_separately: [[12_400, 1_240], [50_400, 5_800], [105_700, 17_966], [201_775, 41_024], [256_225, 58_448], [384_350, 103_291.75]],
      },
      2027: {
        married_filing_jointly: [[25_600, 2_560], [104_050, 11_974], [218_250, 37_098], [416_650, 84_714], [529_100, 120_698], [793_650, 213_290.5]],
        head_of_household: [[18_250, 1_825], [69_650, 7_993], [109_100, 16_672], [208_300, 40_480], [264_550, 58_480], [661_350, 197_360]],
        single: [[12_800, 1_280], [52_025, 5_987], [109_125, 18_549], [208_325, 42_357], [264_550, 60_349], [661_375, 199_237.75]],
        married_filing_separately: [[12_800, 1_280], [52_025, 5_987], [109_125, 18_549], [208_325, 42_357], [264_550, 60_349], [396_825, 106_645.25]],
      },
    } as const;
    for (const year of [2026, 2027] as const) {
      const tables = printed[year];
      for (const [filingStatus, rows] of Object.entries(tables) as ReadonlyArray<[keyof typeof tables, readonly (readonly [number, number])[]]>) {
        for (const [i, [taxableIncome, tax]] of rows.entries()) {
          const grossIncome = taxableIncome + STANDARD_DEDUCTION[year].value[filingStatus];
          const where = `${year} ${filingStatus} ${taxableIncome}`;
          const atEdge = calculateFederalIncomeTax({ year, filingStatus, grossIncome, deductionMode: "standard" });
          assert.deepEqual([atEdge.taxableIncome, atEdge.federalTax], [taxableIncome, tax], where);
          // The next dollar is taxed at the next rate, so the edge itself is in the right place.
          const above = calculateFederalIncomeTax({ year, filingStatus, grossIncome: grossIncome + 100, deductionMode: "standard" });
          assert.equal(Math.round((above.federalTax - tax) * 100) / 100, [12, 22, 24, 32, 35, 37][i], `above ${where}`);
        }
      }
    }
  });

  it("IRS Rev. Procs. 2025-32 (4.06) and 2026-35 (3.06): the EITC maximum and its completed phaseout", () => {
    const eitc = (year: RuleYear, filingStatus: "single" | "married_filing_jointly", qualifyingChildrenUnder17: number, income: number) =>
      calculateChildTaxCreditAndEitc({ year, filingStatus, earnedIncome: income, magi: income, qualifyingChildrenUnder17, otherDependents: 0, investmentIncome: 0 }).eitcAmount;
    // Children, earned income amount, maximum credit, completed phaseout for other filers and for joint filers.
    for (const [year, children, earned, maximum, otherEnd, jointEnd] of [
      [2026, 0, 8_680, 664, 19_540, 26_820],
      [2026, 1, 13_020, 4_427, 51_593, 58_863],
      [2026, 2, 18_290, 7_316, 58_629, 65_899],
      [2026, 3, 18_290, 8_231, 62_974, 70_244],
      [2027, 0, 8_960, 685, 20_164, 27_684],
      [2027, 1, 13_450, 4_573, 53_277, 60_787],
      [2027, 2, 18_880, 7_552, 60_519, 68_029],
      [2027, 3, 18_880, 8_496, 65_002, 72_512],
    ] as const) {
      const where = `${year}, ${children} children`;
      assert.ok(Math.abs(eitc(year, "single", children, earned) - maximum) < 1, `${where}, maximum`);
      for (const [status, end] of [["single", otherEnd], ["married_filing_jointly", jointEnd]] as const) {
        assert.ok(eitc(year, status, children, end - 10) > 0, `${where}, ${status}, just below the end`);
        assert.ok(eitc(year, status, children, end) < 0.25, `${where}, ${status}, at the end`);
      }
    }
  });

  it("IRS Rev. Procs. 2025-32 (4.03) and 2026-35 (3.03): capital gains thresholds for every status", () => {
    for (const [year, filingStatus, zeroMax, fifteenMax] of [
      [2026, "single", 49_450, 545_500],
      [2026, "married_filing_jointly", 98_900, 613_700],
      [2026, "married_filing_separately", 49_450, 306_850],
      [2026, "head_of_household", 66_200, 579_600],
      [2027, "single", 51_050, 563_200],
      [2027, "married_filing_jointly", 102_100, 633_600],
      [2027, "married_filing_separately", 51_050, 316_800],
      [2027, "head_of_household", 68_350, 598_400],
    ] as const) {
      const r = calculateLongTermCapitalGains({ year, filingStatus, taxableOrdinaryIncome: 0, longTermCapitalGains: fifteenMax + 1_000 });
      assert.deepEqual([r.gainsAtZeroPercent, r.gainsAtFifteenPercent, r.gainsAtTwentyPercent], [zeroMax, fifteenMax - zeroMax, 1_000], `${year} ${filingStatus}`);
    }
  });

  it("IRS Notice 2026-66 and Rev. Proc. 2026-24: 2027 contribution limits by age and income", () => {
    const limits = (ageAtYearEnd: number, modifiedAgi: number) =>
      calculateRetirementLimits({ year: 2027, ageAtYearEnd, filingStatus: "single", modifiedAgi, hsaCoverage: "family" });
    assert.deepEqual([40, 50, 60, 63, 64].map((age) => limits(age, 0).elective401kTotal), [25_500, 34_000, 37_250, 37_250, 34_000]);
    assert.deepEqual([158_000, 173_000].map((agi) => limits(40, agi).rothIraAllowedLimit), [7_500, 0]);
    assert.deepEqual([limits(40, 0).hsaTotal, limits(55, 0).hsaTotal], [9_000, 10_000]);
  });

  it("CMS 2026 and 2027 fact sheets: total Part B premium in every income tier, and the edge of each tier", () => {
    const printed = {
      2026: { totals: [202.9, 284.1, 405.8, 527.5, 649.2, 689.9], partD: [0, 14.5, 37.5, 60.4, 83.3, 91], singleEdges: [109_000, 137_000, 171_000, 205_000] },
      2027: { totals: [209.4, 293.1, 418.8, 544.4, 670, 711.8], partD: [0, 15.4, 39.7, 64, 88.3, 96.4], singleEdges: [112_000, 141_000, 177_000, 212_000] },
    } as const;
    for (const year of [2026, 2027] as const) {
      const { totals, partD, singleEdges } = printed[year];
      for (const [filingStatus, scale] of [["single", 1], ["married_filing_jointly", 2]] as const) {
        const at = (lookbackMagiUsd: number) => calculateMedicareIrmaa({ year, filingStatus, lookbackMagiUsd });
        for (const [i, edge] of singleEdges.entries()) {
          assert.deepEqual([at(edge * scale).partBTotalMonthly, at(edge * scale).partDIrmaaMonthly], [totals[i], partD[i]], `${year} ${filingStatus} at ${edge * scale}`);
          assert.equal(at(edge * scale + 1).partBTotalMonthly, totals[i + 1], `${year} ${filingStatus} above ${edge * scale}`);
        }
        assert.deepEqual(irmaaTiers(year, filingStatus).map((t) => t.partDSurchargeMonthly), partD);
      }
    }
    const separate = (year: RuleYear, lookbackMagiUsd: number) =>
      calculateMedicareIrmaa({ year, filingStatus: "married_filing_separately_lived_together", lookbackMagiUsd }).partBTotalMonthly;
    assert.deepEqual([separate(2027, 112_000), separate(2027, 387_999), separate(2027, 388_000)], [209.4, 670, 711.8]);
    assert.deepEqual([separate(2026, 390_999), separate(2026, 391_000)], [649.2, 689.9]);
  });

  it("CMS 2027 fact sheet and rate announcement: a 65-day stay, Part B and the drug cap", () => {
    const r = calculateMedicareCosts({ year: 2027, inpatientHospitalDays: 65, annualPartBCoveredServices: 5_292, annualPartDRxCostsBeforeCap: 6_000, partDMonthlyPremium: 0 });
    // $1,776 + 5 days at $444; $292 + 20% of $5,000; the $2,400 cap.
    assert.deepEqual([r.partAOutOfPocket, r.partBOutOfPocket, r.partDRxOutOfPocket], [3_996, 1_292, 2_400]);
  });

  it("IRS mileage announcements for 2026: each half of the year has its own rates", () => {
    const miles = { business: 1_000, medicalOrMoving: 1_000 };
    const none = { business: 0, medicalOrMoving: 0 };
    const deductions = (januaryToJune: typeof miles, julyToDecember: typeof miles) => {
      const r = calculateStandardMileage2026({ januaryToJune, julyToDecember, charityMiles: 1_000 });
      return [r.businessDeduction, r.medicalMovingDeduction, r.charityDeduction];
    };
    assert.deepEqual(deductions(miles, none), [725, 205, 140]);
    assert.deepEqual(deductions(none, miles), [760, 235, 140]);
  });

  it("OPM Salary Table 2026-DCB: steps 1 and 10 of every grade, with the pay cap", () => {
    const step1 = [30_249, 34_011, 37_112, 41_659, 46_610, 51_957, 57_736, 63_940, 70_623, 77_771, 85_447, 102_415, 121_785, 143_913, 169_279];
    const step10 = [37_835, 42_798, 48_251, 54_160, 60_593, 67_543, 75_059, 83_119, 91_815, 101_097, 111_087, 133_142, 158_322, 187_093, 197_200];
    const pay = (step: number) => step1.map((_, i) => calculateGsLocalityPay2026({ grade: i + 1, step, locality: "washington_dc" }).annualSalary);
    assert.deepEqual(pay(1), step1);
    assert.deepEqual(pay(10), step10);
    assert.equal(calculateGsLocalityPay2026({ grade: 13, step: 5, locality: "washington_dc" }).annualSalary, 138_024);
  });

  it("Executive Order Schedule 8: basic pay changes only after the stated years", () => {
    assert.equal(monthlyBasicPay2026("E-5", 0), 3_342.9);
    assert.equal(monthlyBasicPay2026("E-5", 2), 3_342.9, "exactly 2 years is still '2 or less'");
    assert.equal(monthlyBasicPay2026("E-5", 2.1), 3_598.2);
    assert.equal(monthlyBasicPay2026("E-5", 7), 4_110);
    assert.equal(monthlyBasicPay2026("O-5", 23), 12_394.8);
    assert.equal(monthlyBasicPay2026("E-7", 40), 7_067.4);
  });

  it("SSA notices for 2026 and 2027: wage base, bend points, earnings test and every COLA", () => {
    assert.deepEqual([PIA_BEND_POINTS[2026].value, PIA_BEND_POINTS[2027].value], [{ first: 1_286, second: 7_749 }, { first: 1_340, second: 8_077 }]);
    const withheld = (year: RuleYear, fraStatus: "under_fra_all_year" | "reaches_fra_this_year", annualEarnedIncome: number) =>
      calculateSocialSecurityEarningsTest({ year, fraStatus, annualEarnedIncome, annualGrossSocialSecurityBenefit: 100_000 }).annualBenefitWithheld;
    for (const [year, under, reaching] of [[2026, 24_480, 65_160], [2027, 25_560, 67_920]] as const) {
      assert.deepEqual([withheld(year, "under_fra_all_year", under), withheld(year, "under_fra_all_year", under + 2)], [0, 1], String(year));
      assert.deepEqual([withheld(year, "reaches_fra_this_year", reaching), withheld(year, "reaches_fra_this_year", reaching + 3)], [0, 1], String(year));
    }
    for (const [year, wageBase] of [[2026, 184_500], [2027, 192_300]] as const) {
      const r = calculateSelfEmploymentTax({ year, filingStatus: "single", netBusinessProfit: 1_000_000, w2SocialSecurityWages: 0 });
      assert.equal(r.oasdiTax, Math.round(wageBase * 12.4) / 100, String(year));
    }
    for (const row of COLA_HISTORY.value) {
      assert.equal(Math.round((row.currentAverage / row.baseAverage - 1) * 1000) / 10, row.colaPercent, String(row.effectiveYear));
    }
    assert.equal(COLA_HISTORY.value.at(-1)!.colaPercent, 3.6);
  });

  it("HHS 2026 guidelines: published amounts for one and four people in each region", () => {
    for (const [region, one, four] of [
      ["contiguous_48_dc", 15_960, 33_000],
      ["alaska", 19_950, 41_250],
      ["hawaii", 18_360, 37_950],
    ] as const) {
      const fpl = (householdSize: number) => calculateFederalPovertyGuideline2026({ region, householdSize, householdIncome: 0 }).fpl100;
      assert.deepEqual([fpl(1), fpl(4)], [one, four], region);
    }
  });

  it("FHFA addenda for 2026 and 2027: baselines, and a ceiling of 150%", () => {
    assert.deepEqual(CONFORMING_BASELINE[2026].value, { 1: 832_750, 2: 1_066_250, 3: 1_288_800, 4: 1_601_750 });
    assert.deepEqual(CONFORMING_BASELINE[2027].value, { 1: 855_400, 2: 1_095_250, 3: 1_323_900, 4: 1_645_350 });
    assert.deepEqual([conformingCeiling(2026, 1), conformingCeiling(2027, 1)], [1_249_125, 1_283_100]);
    // FHFA prints the exact 2027 increase and rounds each limit down to $50.
    for (const units of [1, 2, 3, 4] as const) {
      const exact: number = CONFORMING_BASELINE[2026].value[units] * 1.027243946;
      const rounding: number = exact - CONFORMING_BASELINE[2027].value[units];
      assert.ok(rounding >= -50 && rounding < 100, `${units} units: ${rounding}`);
    }
  });

  it("IRS Rev. Proc. 2026-35, sections 3.44 and 3.46: 2027 estate and gift amounts", () => {
    const r = calculateEstateAndGiftTax({ year: 2027, grossEstate: 15_480_000, priorTaxableGifts: 0, deceasedSpouseUnusedExclusion: 0, currentYearAnnualGiftsToSingleDonee: 20_000 });
    assert.deepEqual([r.availableExclusion, r.taxablePortionOfCurrentGift, r.estimatedFederalEstateTax], [15_480_000, 0, 0]);
  });

  it("VA funding fee table: every purchase rate and down payment band", () => {
    const fee = (loanType: "purchase_first_use" | "purchase_subsequent_use", downPct: number) =>
      calculateVaFundingFee({ loanType, homePrice: 100_000, downPaymentAmount: downPct * 1000, exemptDisabledOrPurpleHeart: false }).fundingFeeRatePct;
    assert.deepEqual([0, 4.999, 5, 9.999, 10].map((d) => fee("purchase_first_use", d)), [2.15, 2.15, 1.5, 1.5, 1.25]);
    assert.deepEqual([0, 4.999, 5, 9.999, 10].map((d) => fee("purchase_subsequent_use", d)), [3.3, 3.3, 1.5, 1.5, 1.25]);
  });

  it("ED SAI guide, Formula A: a family of four, line by line", () => {
    const r = calculateFafsaSai2026({
      familySize: 4,
      singleParentHousehold: false,
      region: "contiguous_48_dc",
      parentAdjustedGrossIncome: 75_000,
      parentEarnedIncome: 75_000,
      studentAdjustedGrossIncome: 0,
      federalIncomeTaxPaid: 5_000,
      parentReportableNetAssets: 20_000,
    });
    // 75,000 - 5,000 - (1,088 + 4,650) - 44,880 - 5,000 = 14,382; plus 12% of 20,000 = 16,782.
    assert.equal(r.payrollTaxAllowance, 5_738);
    assert.equal(r.incomeProtectionAllowance, 44_880);
    assert.equal(r.employmentExpenseAllowance, 5_000);
    assert.equal(r.parentAdjustedAvailableIncome, 16_782);
    // -1,870 + 22% of (16,782 + 8,500) = 3,692.
    assert.equal(r.estimatedSai, 3_692);
    assert.deepEqual([r.pellBasis, r.estimatedPellGrant], ["calculated", 3_705]);
  });

  it("20 U.S.C. 1087e(q): the RAP rate applies to all of AGI", () => {
    const rap = (adjustedGrossIncome: number, dependents = 0) =>
      calculateStudentLoanIdr2026({
        plan: "rap",
        adjustedGrossIncome,
        dependents,
        familySize: 1,
        region: "contiguous_48_dc",
        totalLoanBalance: 50_000,
        weightedInterestRatePct: 6,
      }).idrMonthlyPayment;
    assert.equal(rap(10_000), 10);
    assert.equal(rap(20_000), 16.67); // 1%
    assert.equal(rap(65_000), 325); // 6%
    assert.equal(rap(65_000, 2), 225); // less $50 for each dependent
    assert.equal(rap(120_000), 1_000); // capped at 10%
  });

  it("34 CFR 685.209(g): small IBR, PAYE and ICR payments become $0, $5 or $10", () => {
    const pay = (plan: "ibr_new_10pct" | "paye_10pct" | "icr_20pct", adjustedGrossIncome: number) =>
      calculateStudentLoanIdr2026({
        plan,
        adjustedGrossIncome,
        dependents: 0,
        familySize: 1,
        region: "contiguous_48_dc",
        totalLoanBalance: 50_000,
        weightedInterestRatePct: 6,
      }).idrMonthlyPayment;
    // 150% of $15,960 is $23,940; each further $120 of income adds $1 a month at 10%.
    assert.deepEqual([23_940, 24_539, 24_540, 25_139, 25_140, 25_260].map((agi) => pay("ibr_new_10pct", agi)), [0, 0, 10, 10, 10, 11]);
    assert.deepEqual([24_539, 24_540].map((agi) => pay("paye_10pct", agi)), [0, 10]);
    // 100% of the guideline is $15,960; each further $60 adds $1 a month at 20%.
    assert.deepEqual([15_960, 15_961, 16_260, 16_320].map((agi) => pay("icr_20pct", agi)), [0, 5, 5, 6]);
  });

  it("31 CFR Part 356, Appendix B: the 52-week bill issued June 7, 1990", () => {
    const bill = calculateTreasuryBillYield({ parValueUsd: 100, discountRateDecimal: 0.0765, daysToMaturity: 364, yearBasis: 365 });
    assert.equal(bill.pricePer100, 92.265);
    assert.equal(bill.investmentRatePercent, 8.237);
  });

  it("BLS and IRS series: spot values and a steady direction", () => {
    assert.equal(calculateCpiPurchasingPower({ amountUsd: 100, baseYear: 2000, targetYear: 2025 }).adjustedAmountUsd, 186.96);
    assert.throws(() => calculateCpiPurchasingPower({ amountUsd: 100, baseYear: 2000, targetYear: 2026 }), RangeError);
    const table = UNIFORM_LIFETIME_TABLE.value;
    for (let age = 73; age <= 120; age++) assert.ok(table[age]! < table[age - 1]!, `age ${age}`);
    assert.deepEqual([table[72], table[90], table[120]], [27.4, 12.2, 2.0]);
  });
});
