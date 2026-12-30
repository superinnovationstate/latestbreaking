/**
 * The calculator library's own limits. The form checks its fields first, so a reader never meets these; they
 * stop a page, table or example from being built with a figure the rules do not cover.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import * as math from "../../packages/federal-math/src/index.ts";
import { assertNonNegative, floorDime, roundTo } from "../../packages/federal-math/src/common.ts";

const refuses = (what: string, call: () => unknown): void => void assert.throws(call, RangeError, what);

describe("Calculator library purity", () => {
  it("needs nothing but itself: no package, file, network, clock, chance or page", () => {
    const root = "packages/federal-math";
    const files = ["src", "data"].flatMap((dir) => fs.readdirSync(path.join(root, dir)).map((name) => path.join(root, dir, name)));
    assert.ok(files.length > 35, `only ${files.length} files`);
    for (const file of files) {
      const code = fs.readFileSync(file, "utf8").replace(/\/\*[^]*?\*\/|\/\/.*$/gm, "");
      for (const [, target] of code.matchAll(/\bfrom\s+"([^"]+)"|\bimport\s*\(?\s*"([^"]+)"/g)) {
        assert.ok(target?.startsWith(".") && !path.relative(root, path.join(path.dirname(file), target)).startsWith(".."), `${file} imports ${target}`);
      }
      const impure = /\b(?:Date\.now|new Date\(\)|Math\.random|globalThis|(?:crypto|process|window|document|localStorage)\.|(?:fetch|require|setTimeout)\()/.exec(code);
      assert.equal(impure?.[0], undefined, file);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as object;
    assert.ok(!Object.keys(manifest).some((key) => /dependencies$/i.test(key)));
  });
});

describe("Calculator library limits", () => {
  it("refuse amounts below zero and amounts that are not numbers", () => {
    for (const bad of [-0.01, Number.NaN, Number.POSITIVE_INFINITY]) refuses(String(bad), () => assertNonNegative("amount", bad));
    assertNonNegative("amount", 0);
    for (const round of [(n: number) => roundTo(n, 2), floorDime]) refuses("infinite", () => round(Number.POSITIVE_INFINITY));
    assert.deepEqual([roundTo(1.005, 2), roundTo(-1.005, 2), roundTo(2.5, 0), floorDime(0.3), floorDime(0.39)], [1.01, -1.01, 3, 0.3, 0.3]);
  });

  it("accept whole numbers inside each rule's range and nothing else", () => {
    const { calculateChildTaxCreditAndEitc: credits, calculateMedicareCosts: medicare } = math;
    const family = { year: 2026, filingStatus: "single", earnedIncome: 0, magi: 0, qualifyingChildrenUnder17: 0, otherDependents: 0, investmentIncome: 0 } as const;
    const stay = { year: 2026, annualPartBCoveredServices: 0, annualPartDRxCostsBeforeCap: 0, partDMonthlyPremium: 0 } as const;
    const loan = { plan: "rap", adjustedGrossIncome: 0, familySize: 1, region: "alaska", totalLoanBalance: 0, weightedInterestRatePct: 0 } as const;
    const bond = { fixedRateDecimal: 0, semiannualInflationDecimal: 0, principalUsd: 100 };
    const bill = { parValueUsd: 100, discountRateDecimal: 0, yearBasis: 365 } as const;
    const ranges: ReadonlyArray<readonly [name: string, min: number, max: number, call: (n: number) => unknown]> = [
      ["children", 0, 10, (n) => credits({ ...family, qualifyingChildrenUnder17: n })],
      ["other dependents", 0, 10, (n) => credits({ ...family, otherDependents: n })],
      ["hospital days", 0, 150, (n) => medicare({ ...stay, inpatientHospitalDays: n })],
      ["loan dependents", 0, 20, (n) => math.calculateStudentLoanIdr2026({ ...loan, dependents: n })],
      ["bond months", 12, 360, (n) => math.calculateSeriesIBond({ ...bond, holdingMonths: n })],
      ["bill days", 1, 366, (n) => math.calculateTreasuryBillYield({ ...bill, daysToMaturity: n })],
      ["household size", 1, 20, (n) => math.povertyGuideline(math.HHS_POVERTY_2026.value, "alaska", n)],
      ["FAFSA family size", 2, 20, (n) => math.saiIncomeProtectionAllowance(n)],
    ];
    const open = new Set(["children", "other dependents", "loan dependents"]); // No rule sets a highest number.
    for (const [name, min, max, call] of ranges) {
      call(min);
      call(max);
      refuses(`${name} ${min - 1}`, () => call(min - 1));
      refuses(`${name} ${min + 0.5}`, () => call(min + 0.5));
      if (!open.has(name)) refuses(`${name} ${max + 1}`, () => call(max + 1));
    }
  });

  it("accept each rule's first and last year, age, rate and rating", () => {
    const rmd = (birthYear: number, distributionYear: number) => math.calculateRmd({ priorYearEndBalance: 100, birthYear, distributionYear });
    assert.equal(rmd(2026, 2026).age, 0);
    refuses("a year with other rules", () => rmd(1950, 2025));
    refuses("before birth", () => rmd(2028, 2027));

    assert.deepEqual([2024, 2025, 2028, 2029].map((year) => math.seniorDeduction(year, "single", 0, 1)), [0, 6_000, 6_000, 0]);

    assert.equal(math.getFullRetirementAgeMonths(1943), 792);
    refuses("born in 1942", () => math.getFullRetirementAgeMonths(1942));
    assert.deepEqual([744, 840].map((age) => math.computeSsaAdjustmentFactor(age, 804)), [0.7, 1.24]);
    for (const age of [743, 841]) refuses(`claiming at ${age} months`, () => math.computeSsaAdjustmentFactor(age, 804));
    const claims = (piaAtFraMonthlyUsd: number) =>
      math.calculateSsaClaimingBreakeven({ birthYear: 1965, piaAtFraMonthlyUsd, earlyClaimAgeMonths: 744, lateClaimAgeMonths: 840 }).breakevenAgeMonths;
    assert.deepEqual([claims(0), claims(1)], [null, 840], "no gain never breaks even; $1 against nothing does at once");

    assert.equal(math.monthlyBasicPay2026("E-7", 40), 7_067.4);
    refuses("41 years of service", () => math.monthlyBasicPay2026("E-7", 40.1));

    const rating = (ratingPercent: number) => math.calculateVaCombinedDisability([{ ratingPercent, side: "none" }]).finalVaRatingPercent;
    assert.deepEqual([rating(0), rating(100)], [0, 100]);
    for (const bad of [-10, 15, 110]) refuses(`a rating of ${bad}`, () => rating(bad));

    const cola = (baseQ3Average: number) => math.calculateSocialSecurityCola({ baseQ3Average, currentQ3Average: 1, currentMonthlyBenefitUsd: 100 });
    assert.equal(cola(0.5).statutoryColaPercent, 100);
    for (const bad of [0, Number.NaN]) refuses(`an index of ${bad}`, () => cola(bad));

    const curve = (targetTenorYears: number) =>
      math.calculateTreasuryYieldCurve({ yield3MonthPct: 1, yield2YearPct: 2, yield10YearPct: 3, yield30YearPct: 4, targetTenorYears }).interpolatedYieldPct;
    assert.deepEqual([curve(0.25), curve(30)], [1, 4]);
    for (const bad of [0.24, 30.1, Number.NaN]) refuses(`a tenor of ${bad}`, () => curve(bad));
  });

  it("price bills on either side of half a year, and refuse a bill that costs nothing", () => {
    const bill = (daysToMaturity: number, yearBasis: 365 | 366, discountRateDecimal = 0.045) =>
      math.calculateTreasuryBillYield({ parValueUsd: 10_000, daysToMaturity, yearBasis, discountRateDecimal });
    // 183 days is half of 366 and more than half of 365, so the two formulas meet here. Worked out from appendix B.
    assert.deepEqual([bill(183, 366).investmentRatePercent, bill(183, 365).investmentRatePercent], [4.682, 4.669]);
    // The price has six decimals before anything else is taken from it.
    assert.deepEqual([bill(28, 365, 0.0377).pricePer100, bill(360, 365, 0.995).pricePer100], [99.706778, 0.5]);
    refuses("a price of zero", () => bill(360, 365, 1));
  });

  it("read a missing itemized amount as nothing", () => {
    const r = math.calculateFederalIncomeTax({ year: 2026, filingStatus: "single", grossIncome: 10_000, deductionMode: "itemized" });
    assert.deepEqual([r.deductionUsed, r.taxableIncome, r.federalTax], [0, 10_000, 1_000]);
  });
});
