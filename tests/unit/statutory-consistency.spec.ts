/**
 * Every dollar amount and percentage a utility page states must come from the sourced constants in
 * packages/federal-math/data, from the law itself (listed below), or from an example worked out here.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import { ALL_UTILITY_PAGES, missingSigningPrerequisites, REVIEW_PENDING } from "../../packages/compiler/src/index.ts";
import { getAllowedHostnamesForAgency } from "../../packages/contracts/src/sourceRef.ts";
import type { PageSourceDocument } from "../../packages/contracts/src/types.ts";
import type { DataSource } from "../../packages/federal-math/data/source.ts";
import * as math from "../../packages/federal-math/src/index.ts";

/** Amounts Congress or a regulation fixed and does not index, or that define a unit such as a $100 par value. */
const FIXED_BY_LAW: Readonly<Record<string, readonly number[]>> = {
  "cpi-u-purchasing-power": [88, 40, 23, 11], // Congressional Research Service, R44667 and IF12164
  "federal-income-tax-brackets": [75_000, 150_000, 175_000, 250_000], // IRC § 151(d)(5)(C), and where its deduction ends
  "net-investment-income-tax": [3.8, 0.9, 125_000, 200_000, 250_000], // IRC §§ 1411(a)-(b), 1401(b)(2)
  "long-term-capital-gains-tax": [15, 20, 25, 28, 3.8, 3_000, 1_500, 250_000, 500_000], // IRC §§ 1(h), 1411, 1211(b), 121(b)
  "payroll-withholding-tables": [6.2, 1.45, 0.9, 200_000, 22, 37, 1_000_000], // IRC §§ 3101, 3102(f); Treas. Reg. § 31.3402(g)-1
  "required-minimum-distributions": [5, 10, 25], // IRC §§ 401(a)(9)(C)(ii), 4974
  "retirement-401k-ira-hsa-limits": [0, 6, 10, 200], // IRC §§ 408A(c)(3), 219(g)(2), 4973
  "estimated-tax-safe-harbor": [1_000, 150_000, 75_000, 90, 100, 110], // IRC § 6654(d)-(e)
  "series-i-savings-bond-rates": [0.01, 25, 10_000], // 31 CFR § 359.13; 31 CFR Part 363
  "treasury-bill-auction-yields": [100, 10_000_000], // 31 CFR Part 356: price per $100, $100 increments, noncompetitive limit
  "social-security-pia-bend-points": [90, 32, 15, 0.1], // 42 U.S.C. § 415(a)
  "social-security-claiming-breakeven": [1, 8], // 20 CFR §§ 404.410, 404.313: monthly steps are fractions of 1%
  "social-security-cola-adjustments": [0, 0.1, 1, 28, 88], // 42 U.S.C. § 415(i): rounding, no negative adjustment; population shares from CRS R44667
  "medicare-part-b-irmaa-brackets": [1, 25, 35, 50, 65, 80, 85], // $1 over a threshold; 42 U.S.C. § 1395r(a), (i)(3)(C)
  "medicare-part-a-b-d-costs": [20], // 42 U.S.C. § 1395l(a)(1)
  "treasury-par-yield-curve": [1], // 1% = 100 basis points
  "va-combined-disability-rating": [0, 10, 30, 60, 70, 100], // 38 CFR §§ 4.25-4.26, 4.16, 4.31; 38 U.S.C. § 1115
  "self-employment-fica-tax": [0, 400, 92.35, 12.4, 2.9, 15.3, 0.9, 50, 125_000, 200_000, 250_000], // IRC §§ 1401-1402, 164(f)
  "standard-mileage-deduction-rates": [7.5, 0.5, 35, 2.5], // IRC §§ 213(a), 170(b)(1)(I); Notice 2026-10 § 4 (depreciation), and its rise over 2025
  "child-tax-credit-and-eitc": [400_000, 200_000, 2_500, 15, 50, 1_000], // IRC § 24(b), (d), (h)
  "estate-and-gift-tax-exemption": [40, 1_000], // IRC §§ 2001(c), 2503(b)(2)
  "social-security-taxable-benefits": [0, 25_000, 34_000, 32_000, 44_000, 50, 85, 6_000], // IRC §§ 86(b)-(c), 151(d)(5)(C)
  "va-home-loan-funding-fee": [5, 10, 100], // 38 U.S.C. § 3729(b): down payment bands, and loans up to the full price
  "federal-student-loan-idr-payments": [0, 5, 10], // 34 CFR § 685.209(g)(1)(iii)
  "fafsa-student-aid-index": [5, 20], // awards are rounded to the nearest $5; 20 U.S.C. § 1087oo(h)
  "federal-poverty-guidelines": [100, 133, 138, 150, 250, 400], // 42 U.S.C. §§ 1396a(a)(10)(A)(i)(VIII), (e)(14)(I), 18071; 26 U.S.C. § 36B
  "conforming-loan-limits-by-county": [115, 150, 50, 417_000], // 12 U.S.C. § 1717(b)(2); FHFA rounding, and its 2006-2016 baseline
  "general-schedule-locality-pay": [2_087, 3], // 5 U.S.C. § 5504(b); OPM's "approximately 3 percent" per step
};

/** Figures that only illustrate a rule, each recomputed from the library. */
function illustrations(slug: string): readonly number[] {
  switch (slug) {
    case "federal-income-tax-brackets": {
      const r = math.calculateFederalIncomeTax({ year: 2026, filingStatus: "single", grossIncome: 100_000, deductionMode: "standard" });
      const slices = [12_400 * 0.1, 38_000 * 0.12, 33_500 * 0.22];
      assert.equal(slices.reduce((a, b) => a + b), r.federalTax);
      const [atLine, aboveLine] = [66_500, 66_600].map((grossIncome) =>
        math.calculateFederalIncomeTax({ year: 2026, filingStatus: "single", grossIncome, deductionMode: "standard" }),
      );
      assert.equal(atLine!.taxableIncome, 50_400);
      const next = math.calculateFederalIncomeTax({ year: 2027, filingStatus: "single", grossIncome: 100_000, deductionMode: "standard" });
      const crossing = [aboveLine!.taxableIncome, 100, aboveLine!.federalTax - atLine!.federalTax];
      const { perPerson, incomeLimit, jointIncomeLimit, reductionRate } = math.SENIOR_DEDUCTION.value;
      const [endsAt, jointEndsAt] = [incomeLimit, jointIncomeLimit].map((limit) => limit + perPerson / reductionRate);
      assert.deepEqual([math.seniorDeduction(2026, "single", endsAt!, 1), math.seniorDeduction(2026, "married_filing_jointly", jointEndsAt!, 2)], [0, 0]);
      const seniors = [perPerson * 2, endsAt!, jointEndsAt!];
      return [...seniors, 100_000, r.taxableIncome, r.federalTax, (r.federalTax / 100_000) * 100, ...slices, ...crossing, next.federalTax];
    }
    case "payroll-withholding-tables":
      return [(math.OASDI_WAGE_BASE[2027].value - math.OASDI_WAGE_BASE[2026].value) * math.OASDI_EMPLOYEE_RATE];
    case "net-investment-income-tax": {
      const index = math.CPI_U_ANNUAL_AVERAGE.value;
      const growth = index[2025]! / index[2013]!;
      return [Math.round((200_000 * growth) / 100) * 100, Math.round((growth - 1) * 100)];
    }
    case "estimated-tax-safe-harbor": {
      const r = math.calculateEstimatedTaxSafeHarbor({
        filingStatus: "single",
        priorYearAgi: 160_000,
        priorYearTotalTax: 24_000,
        estimatedCurrentYearTax: 40_000,
        expectedCurrentYearWithholding: 0,
      });
      return [160_000, 24_000, 40_000, r.ninetyPercentCurrentYear, r.requiredAnnualPayment, r.quarterlyInstallment, 40_000 - r.requiredAnnualPayment];
    }
    case "long-term-capital-gains-tax": {
      const r = math.calculateLongTermCapitalGains({ year: 2026, filingStatus: "single", taxableOrdinaryIncome: 40_000, longTermCapitalGains: 20_000 });
      return [40_000, r.gainsAtZeroPercent, math.LTCG_THRESHOLDS[2026].value.single.zeroMax + math.STANDARD_DEDUCTION[2026].value.single];
    }
    case "retirement-401k-ira-hsa-limits": {
      const { deferral, catchUp60To63 } = math.RETIREMENT_LIMITS[2027].value;
      return [deferral + catchUp60To63];
    }
    case "series-i-savings-bond-rates": {
      const r = math.calculateSeriesIBond({ fixedRateDecimal: 0.012, semiannualInflationDecimal: 0.0156, principalUsd: 100, holdingMonths: 12 });
      // Fixed and semiannual inflation rates from the TreasuryDirect rate tables, checked 2026-12-23.
      const composite = (fixed: number, inflation: number): number =>
        math.calculateSeriesIBond({ fixedRateDecimal: fixed / 100, semiannualInflationDecimal: inflation / 100, principalUsd: 100, holdingMonths: 12 })
          .compositeRatePercent;
      assert.equal(composite(3.6, -2.78), 0);
      return [1.2, 1.56, r.compositeRatePercent, 1.4, 2.04, composite(1.4, 2.04), 0.9, composite(0.9, 2.04), 3.6, 2.78, 0];
    }
    case "treasury-bill-auction-yields": {
      const r = math.calculateTreasuryBillYield({ parValueUsd: 10_000, discountRateDecimal: 0.045, daysToMaturity: 91, yearBasis: 365 });
      return [10_000, 4.5, r.purchasePriceUsd, 10_000 - r.purchasePriceUsd];
    }
    case "social-security-pia-bend-points": {
      const { first, second } = math.PIA_BEND_POINTS[2027].value;
      const [atFirst, atSecond] = [first, second].map((aimeUsd) => math.calculateSocialSecurityPia({ year: 2027, aimeUsd }).piaMonthlyUsd);
      return [atFirst!, atSecond!, Math.round((atSecond! / second) * 1000) / 10];
    }
    case "social-security-cola-adjustments": {
      const history = math.COLA_HISTORY.value;
      const last = history.at(-1)!;
      const [before, after] = [math.OASDI_WAGE_BASE[2026].value, math.OASDI_WAGE_BASE[2027].value];
      return [
        before,
        after,
        Math.round((after / before - 1) * 1000) / 10,
        Math.round((last.currentAverage / last.baseAverage - 1) * 10_000) / 100,
        history.reduce((sum, r) => sum + r.colaPercent, 0),
        Math.round((history.reduce((product, r) => product * (1 + r.colaPercent / 100), 1) - 1) * 1000) / 10,
      ];
    }
    case "medicare-part-b-irmaa-brackets": {
      const [at, over] = [112_000, 112_001].map((lookbackMagiUsd) => math.calculateMedicareIrmaa({ year: 2027, filingStatus: "single", lookbackMagiUsd }));
      return [112_001, over!.totalAnnualPartBAndIrmaaUsd - at!.totalAnnualPartBAndIrmaaUsd];
    }
    case "self-employment-fica-tax": {
      const r = math.calculateSelfEmploymentTax({ year: 2026, filingStatus: "single", netBusinessProfit: 60_000, w2SocialSecurityWages: 150_000 });
      const rate = math.SE_NET_EARNINGS_FACTOR * (math.SE_OASDI_RATE + math.SE_MEDICARE_RATE) * 100;
      const atLimit = math.RULE_YEARS.flatMap((year) => {
        const base = math.OASDI_WAGE_BASE[year].value;
        return [Math.round(base / math.SE_NET_EARNINGS_FACTOR / 100) * 100, base * math.SE_OASDI_RATE];
      });
      return [150_000, r.oasdiTax / math.SE_OASDI_RATE, Math.round(rate * 100) / 100, ...atLimit];
    }
    case "child-tax-credit-and-eitc":
      return math.RULE_YEARS.flatMap((year) =>
        math.EITC[year].value.flatMap((e) => [e.phaseOutStart, e.phaseOutStartJoint].map((start) => Math.round(start + e.maxCredit / e.phaseOutRate))),
      );
    case "standard-mileage-deduction-rates": {
      const half = { business: 5_000, medicalOrMoving: 0 };
      const r = math.calculateStandardMileage2026({ januaryToJune: half, julyToDecember: half, charityMiles: 0 });
      return [r.businessDeduction, 10_000 * math.STANDARD_MILEAGE_2026.value.januaryToJune.business];
    }
    case "treasury-par-yield-curve": {
      const r = math.calculateTreasuryYieldCurve({ yield3MonthPct: 4, yield2YearPct: 4, yield10YearPct: 4.5, yield30YearPct: 4.8, targetTenorYears: 6 });
      return [4, 4.5, Math.round(r.implied8YearForward2Y10YPct * 100) / 100];
    }
    case "social-security-taxable-benefits": {
      const index = math.CPI_U_ANNUAL_AVERAGE.value;
      return [Math.round((25_000 * index[2025]!) / index[1984]! / 500) * 500, 1.85];
    }
    case "social-security-earnings-test": {
      const r = math.calculateSocialSecurityEarningsTest({
        year: 2027,
        fraStatus: "under_fra_all_year",
        annualEarnedIncome: 40_000,
        annualGrossSocialSecurityBenefit: 24_000,
      });
      return [40_000, 24_000, r.excessEarnings, r.annualBenefitWithheld, r.netAnnualBenefitPaid, math.EARNINGS_TEST[2027].value.underFraAnnual / 12];
    }
    case "medicare-part-a-b-d-costs": {
      const r = math.calculateMedicareCosts({
        year: 2027,
        inpatientHospitalDays: 65,
        annualPartBCoveredServices: 0,
        annualPartDRxCostsBeforeCap: 0,
        partDMonthlyPremium: 0,
      });
      return [r.partAOutOfPocket, r.partBAnnualPremium];
    }
    case "va-home-loan-funding-fee": {
      const fee = (downPaymentAmount: number): math.VaFundingFeeResult =>
        math.calculateVaFundingFee({ loanType: "purchase_first_use", homePrice: 400_000, downPaymentAmount, exemptDisabledOrPurpleHeart: false });
      const [none, five] = [fee(0), fee(20_000)];
      return [400_000, none.fundingFeeAmount, none.totalLoanAmount, five.totalLoanAmount - five.fundingFeeAmount, five.fundingFeeAmount];
    }
    case "fafsa-student-aid-index": {
      const f = math.SAI_FORMULA_A_2026_27.value;
      return [math.PELL_2026_27.value.maximum * 2, f.parentAssetRate * f.parentContribution[0]!.rate * 100];
    }
    case "federal-poverty-guidelines": {
      const r = math.calculateFederalPovertyGuideline2026({ region: "contiguous_48_dc", householdSize: 4, householdIncome: 0 });
      return [r.fpl138Medicaid, r.fpl400Aca];
    }
    case "military-bah-and-base-pay": {
      const r = math.calculateMilitaryCompensation2026({ payGrade: "E-5", yearsOfService: 7, monthlyBah: 0 });
      return [r.monthlyBasePay, r.totalMonthlyCompensation];
    }
    case "social-security-claiming-breakeven": {
      const r = math.calculateSsaClaimingBreakeven({ birthYear: 1965, piaAtFraMonthlyUsd: 1000, earlyClaimAgeMonths: 744, lateClaimAgeMonths: 840 });
      // The late benefit is 124 / 70 of the early one: 77.1% more.
      const more = (r.lateOption.adjustmentFactor / r.earlyOption.adjustmentFactor - 1) * 100;
      const [early, late] = [1_000 * r.earlyOption.adjustmentFactor, 1_000 * r.lateOption.adjustmentFactor];
      const headStart = 96 * early;
      assert.equal(Math.round(headStart / (late - early)), 124); // months after age 70, as the text says
      return [
        ...[r.earlyOption.adjustmentFactor * 100, r.lateOption.adjustmentFactor * 100, 30, 24, 8, 100, Math.round(more * 10) / 10],
        ...[1_000, early, late, headStart, late - early],
      ];
    }
    case "va-combined-disability-rating": {
      const combine = (...ratings: readonly number[]) => math.calculateVaCombinedDisability(ratings.map((ratingPercent) => ({ ratingPercent, side: "none" })));
      const r = combine(40, 40);
      assert.deepEqual([r.rawCombinedPercent, r.finalVaRatingPercent], [64, 60]);
      const next = combine(50, 30);
      const legs = math.calculateVaCombinedDisability([
        { ratingPercent: 50, side: "none" },
        { ratingPercent: 20, side: "right_leg" },
        { ratingPercent: 10, side: "left_leg" },
      ]);
      assert.deepEqual([legs.rawCombinedPercent, legs.finalVaRatingPercent], [66, 70]);
      const { bilateral } = legs;
      assert.ok(bilateral);
      const high = combine(90, 50);
      assert.deepEqual([high.rawCombinedPercent, high.finalVaRatingPercent], [95, 100]);
      return [
        ...[40, 50, 30, 20, 64, 80, 90, next.rawCombinedPercent, next.finalVaRatingPercent, high.rawCombinedPercent],
        ...[bilateral.base, bilateral.base + bilateral.bonus, bilateral.value, legs.rawCombinedPercent],
      ];
    }
    case "cpi-u-purchasing-power": {
      const r = math.calculateCpiPurchasingPower({ amountUsd: 100, baseYear: 2000, targetYear: 2025 });
      const index = math.CPI_U_ANNUAL_AVERAGE.value;
      const lastYear = Math.round((index[2025]! / index[2024]! - 1) * 1000) / 10;
      return [100, r.adjustedAmountUsd, lastYear];
    }
    case "estate-and-gift-tax-exemption": {
      const { basicExclusion, annualGiftExclusion } = math.ESTATE_GIFT[2027].value;
      const gift = math.calculateEstateAndGiftTax({ year: 2027, grossEstate: 0, priorTaxableGifts: 0, deceasedSpouseUnusedExclusion: 0, currentYearAnnualGiftsToSingleDonee: 70_000 });
      const [bought, worth] = [10_000, 100_000];
      return [annualGiftExclusion * 2, basicExclusion * 2, 70_000, gift.taxablePortionOfCurrentGift, bought, worth, worth - bought];
    }
    case "federal-student-loan-idr-payments": {
      const [none, one, two] = [0, 1, 2].map((dependents) => math.rapMonthlyPayment(65_000, dependents));
      const [below, above] = [60_000, 60_001].map((agi) => math.rapMonthlyPayment(agi, 0));
      const single = math.povertyGuideline(math.HHS_POVERTY_2026.value, "contiguous_48_dc", 1);
      return [
        ...[20_000, 100_000], // RAP bracket edges at 1% and 10%
        ...[65_000, none!.ratePercent, none!.monthly * 12, none!.monthly, one!.monthly, two!.monthly],
        ...[60_000, below!.ratePercent, below!.monthly, 60_001, Math.round(above!.monthly)],
        ...[single * 1.5, 0],
      ];
    }
    case "conforming-loan-limits-by-county": {
      const rise = (math.CONFORMING_BASELINE[2027].value[1] / math.CONFORMING_BASELINE[2026].value[1] - 1) * 100;
      return [math.conformingCeiling(2027, 1), Math.round(rise * 100) / 100]; // FHFA prints 2.72439460%
    }
    default:
      return [];
  }
}

function numbersIn(value: unknown, into = new Set<number>()): Set<number> {
  if (typeof value === "number") into.add(value);
  else if (typeof value === "object" && value !== null) Object.values(value).forEach((v) => numbersIn(v, into));
  return into;
}

type YearlyExport = Readonly<Record<math.RuleYear, SourcedExport>>;
const isYearly = (v: unknown): v is YearlyExport =>
  typeof v === "object" && v !== null && math.RULE_YEARS.every((year) => year in v && isSourced((v as Record<number, unknown>)[year]));

interface SourcedExport {
  readonly source: DataSource;
  readonly value: unknown;
}
const DATA_FILES = fs.readdirSync("packages/federal-math/data").filter((f) => f !== "source.ts");
const exportsByFile = new Map<string, Record<string, unknown>>();
for (const file of DATA_FILES) {
  exportsByFile.set(file, (await import(`../../packages/federal-math/data/${file}`)) as Record<string, unknown>);
}
const isSourced = (v: unknown): v is SourcedExport => typeof v === "object" && v !== null && "source" in v && "value" in v;
const FIGURE_RE = /\$(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)%|(\d[\d,]*(?:\.\d+)?) cents/g;
const figureValue = (m: RegExpMatchArray): number => Number((m[1] ?? m[2] ?? m[3]!).replaceAll(",", ""));
const IMPORT_RE = /from "(\.\.?\/[^"]+)"/g;

/** The data files a calculator reaches through its imports. */
function dataFilesFor(slug: string): ReadonlySet<string> {
  const found = new Set<string>();
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    if (path.basename(path.dirname(file)) === "data") found.add(path.basename(file));
    for (const m of fs.readFileSync(file, "utf8").matchAll(IMPORT_RE)) visit(path.join(path.dirname(file), m[1]!));
  };
  visit(path.join("packages/calculators/src/definitions", `${slug}.ts`));
  return found;
}

/** Only the figures behind this page count, so an unrelated table cannot vouch for a typo. */
function sourcedNumbersFor(slug: string): ReadonlySet<number> {
  const files = [...dataFilesFor(slug)].filter((f) => exportsByFile.has(f));
  return numbersIn(files.flatMap((f) => Object.values(exportsByFile.get(f)!).map((v) => (isSourced(v) ? v.value : v))));
}

/** "$32", "32%" and "32 cents" are different figures. */
const figureKey = (m: RegExpMatchArray): string => `${m[1] !== undefined ? "$" : m[2] !== undefined ? "%" : "¢"}${figureValue(m)}`;
/** The paragraph that introduces a list. */
const introOf = (page: PageSourceDocument, index: number): string => {
  const before = page.blocks[index - 1];
  return before?.kind === "paragraph" ? before.text : "";
};
const figuresIn = (cells: readonly string[]): ReadonlySet<string> => new Set([...cells.join(" ").matchAll(FIGURE_RE)].map(figureKey));

/**
 * Figures in the page's own generated tables. Neither generator contains a typed amount (tested below).
 * Last year's are kept apart: prose may state one only in a sentence that names the year.
 */
function generatedNumbersFor(page: PageSourceDocument): { readonly current: ReadonlySet<string>; readonly lastYear: ReadonlySet<string> } {
  const yearly = page.yearOverYear?.kind === "table" ? page.yearOverYear.rows : [];
  return {
    current: figuresIn([...page.calculator!.fallbackRows.flat(), ...yearly.flatMap(([, , now, change]) => [now!, change!])]),
    lastYear: figuresIn(yearly.map(([, before]) => before!)),
  };
}

/** The earlier year in the page's comparison table. */
const lastYearOf = (page: PageSourceDocument): string => (page.yearOverYear?.kind === "table" && page.yearOverYear.headers[1]?.startsWith("2026") ? "2026" : "2025");

/** Figures that belong to one rule year only. A sentence about them has to say which year it means. */
function figuresOfOneYear(slug: string): ReadonlyMap<number, math.RuleYear> {
  const yearly = [...dataFilesFor(slug)].flatMap((f) => Object.values(exportsByFile.get(f) ?? {})).filter(isYearly);
  const [a, b] = math.RULE_YEARS;
  const [inA, inB] = [a, b].map((year) => numbersIn(yearly.map((v) => v[year].value)));
  return new Map([...[...inA!].filter((n) => !inB!.has(n)).map((n) => [n, a] as const), ...[...inB!].filter((n) => !inA!.has(n)).map((n) => [n, b] as const)]);
}

function proseOf(page: PageSourceDocument): readonly string[] {
  const calculator = CALCULATORS[page.slug]!;
  return [
    page.title,
    page.metaDescription,
    page.leadSummary,
    ...page.sources.map((s) => s.documentTitle),
    ...(page.yearOverYear?.kind === "not_indexed" ? [page.yearOverYear.explanation] : []),
    ...page.blocks.flatMap((b, i): readonly string[] => {
      switch (b.kind) {
        case "paragraph":
        case "heading":
          return [b.text];
        case "formula":
          return [`${b.label}: ${b.expression}. ${b.notes}`];
        case "callout":
          return [b.title, b.body];
        case "list":
          return b.items.map((item) => `${introOf(page, i)} ${item}`);
        case "table":
          return []; // generated, like the reference table
        default:
          throw new Error(`Utility pages have no '${b.kind}' blocks yet; add its text here`);
      }
    }),
    calculator.heading,
    calculator.citation,
    ...calculator.fields.map((f) => f.label),
  ];
}

describe("Statutory figures", () => {
  it("records a complete, official source for every constant", () => {
    let count = 0;
    for (const [file, exported] of exportsByFile) {
      const constants = Object.entries(exported).flatMap(([name, v]) =>
        isYearly(v) ? math.RULE_YEARS.map((year) => [`${name} ${year}`, v[year]] as const) : [[name, v] as const],
      );
      for (const [name, value] of constants) {
        if (!isSourced(value)) continue;
        count++;
        const { source } = value;
        assert.ok(source.title.length > 5 && source.locator.length > 3, `${file} ${name}`);
        assert.match(source.checkedOnUtcDate, /^\d{4}-\d{2}-\d{2}$/, name);
        assert.equal(source.checkedAgainst, "primary_document", `${file} ${name} has not been checked against the agency's own document`);
        const host = new URL(source.url).hostname;
        const official = getAllowedHostnamesForAgency(source.agency);
        assert.ok(
          official.includes(host) || host.endsWith(".gov") || host.endsWith(".mil"),
          `${name} cites ${host}`,
        );
      }
    }
    assert.ok(count >= 45, `only ${count} sourced constants`);
  });

  it("states no dollar amount or percentage that is not sourced, fixed by law, or recomputed here", () => {
    const unknown: string[] = [];
    for (const page of ALL_UTILITY_PAGES) {
      const generated = generatedNumbersFor(page);
      const sourcedNumbers = sourcedNumbersFor(page.slug);
      const allowed = [...(FIXED_BY_LAW[page.slug] ?? []), ...illustrations(page.slug)];
      // A rate stored as 0.32 vouches for "32%" and "32 cents", and not for "$32".
      const isKnown = (n: number, isDollars: boolean): boolean =>
        sourcedNumbers.has(n) ||
        (!isDollars && [...sourcedNumbers].some((x) => Math.abs(x * 100 - n) < 1e-9)) ||
        allowed.some((x) => Math.abs(x - n) < 0.005);
      for (const text of proseOf(page)) {
        for (const sentence of text.split(/(?<=[.?!])\s+/)) {
          for (const m of sentence.matchAll(FIGURE_RE)) {
            const inTables = generated.current.has(figureKey(m));
            const namesLastYear = generated.lastYear.has(figureKey(m)) && new RegExp(`\\b${lastYearOf(page)}\\b`).test(sentence);
            if (!inTables && !namesLastYear && !isKnown(figureValue(m), m[1] !== undefined)) unknown.push(`${page.slug}: ${m[0]}`);
          }
        }
      }
    }
    assert.deepEqual([...new Set(unknown)], []);
  });

  it("names the year beside every figure that is right for one year only", () => {
    const unnamed: string[] = [];
    for (const page of ALL_UTILITY_PAGES) {
      const oneYear = figuresOfOneYear(page.slug);
      const alsoFixed = new Set(FIXED_BY_LAW[page.slug]);
      for (const text of proseOf(page)) {
        for (const m of text.matchAll(FIGURE_RE)) {
          const year = m[1] !== undefined && !alsoFixed.has(figureValue(m)) ? oneYear.get(figureValue(m)) : undefined;
          if (year !== undefined && !text.includes(String(year))) unnamed.push(`${page.slug}: ${m[0]} is a ${year} figure`);
        }
      }
    }
    assert.deepEqual(unnamed, []);
  });

  it("types no indexed amount into the generated tables by hand", () => {
    const allowed = new Set([...Object.values(FIXED_BY_LAW).flat(), 0, 1, 2, 3, 100, 3_000]); // $3,000 is the example benefit
    for (const [file, permitted] of [["referenceTables.ts", allowed], ["yearOverYear.ts", new Set<number>()]] as const) {
      const source = fs.readFileSync(`packages/compiler/src/content/${file}`, "utf8");
      const typed = [...source.matchAll(/\$(\d[\d,]*)/g)].map((m) => Number(m[1]!.replaceAll(",", "")));
      assert.deepEqual(typed.filter((n) => !permitted.has(n)), [], file);
    }
  });

  it("compares each indexed page with last year, and cites the document the older figures came from", () => {
    const tables = ALL_UTILITY_PAGES.filter((p) => p.yearOverYear?.kind === "table");
    assert.equal(tables.length, 19);
    for (const page of tables) {
      if (page.yearOverYear?.kind !== "table") continue;
      for (const row of page.yearOverYear.rows) {
        const [, before, after, change] = row;
        const [from, to] = [before!, after!].map((cell) => Number(cell.replace(/[^\d.]/g, "")));
        if (!/^[+−]\d+\.\d%$|^No change$/.test(change!)) continue; // the COLA and RAP rows are worded
        const expected = from === to ? "No change" : `${to! > from! ? "+" : "−"}${Math.abs((to! / from! - 1) * 100).toFixed(1)}%`;
        assert.equal(change, expected, `${page.slug}: ${row.join(" | ")}`);
      }
      if (page.slug !== "social-security-cola-adjustments") assert.ok(page.sources.length >= 2, page.slug);
    }
    const worded = tables.flatMap((p) => (p.yearOverYear?.kind === "table" ? p.yearOverYear.rows : [])).filter((r) => !/%$|^No change$/.test(r[3]!));
    assert.deepEqual(worded.map((r) => r[3]), ["+0.8 points", "New on July 1, 2026"]);
  });

  it("states both years' figures as the agencies published them", () => {
    // Typed again here from the primary documents, independently of packages/federal-math/data.
    const published: ReadonlyArray<readonly [slug: string, label: string, before: string, after: string]> = [
      ["federal-income-tax-brackets", "Standard deduction, single", "$16,100", "$16,600"],
      ["federal-income-tax-brackets", "12% bracket ends, single", "$50,400", "$52,025"],
      ["payroll-withholding-tables", "Social Security wage base", "$184,500", "$192,300"],
      ["long-term-capital-gains-tax", "0% rate ends, joint", "$98,900", "$102,100"],
      ["retirement-401k-ira-hsa-limits", "401(k) employee deferral", "$24,500", "$25,500"],
      ["retirement-401k-ira-hsa-limits", "HSA, family", "$8,750", "$9,000"],
      ["social-security-pia-bend-points", "Second bend point", "$7,749", "$8,077"],
      ["social-security-cola-adjustments", "Adjustment", "2.8%", "3.6%"],
      ["medicare-part-b-irmaa-brackets", "Standard Part B premium", "$202.90", "$209.40"],
      ["medicare-part-b-irmaa-brackets", "Tier 4 ends, joint", "$410,000", "$424,000"],
      ["self-employment-fica-tax", "Earnings subject to Social Security tax", "$184,500", "$192,300"],
      ["child-tax-credit-and-eitc", "Largest EITC, 3 or more children", "$8,231", "$8,496"],
      ["child-tax-credit-and-eitc", "Child Tax Credit, per child", "$2,200", "$2,300"],
      ["standard-mileage-deduction-rates", "Business, January to June", "70.0 cents", "72.5 cents"],
      ["standard-mileage-deduction-rates", "Business, July to December", "70.0 cents", "76.0 cents"],
      ["standard-mileage-deduction-rates", "Medical or moving, July to December", "21.0 cents", "23.5 cents"],
      ["estate-and-gift-tax-exemption", "Basic exclusion amount", "$15,000,000", "$15,480,000"],
      ["social-security-earnings-test", "Under full retirement age, per year", "$24,480", "$25,560"],
      ["medicare-part-a-b-d-costs", "Skilled nursing days 21 to 100, per day", "$217", "$222"],
      ["medicare-part-a-b-d-costs", "Part D out-of-pocket cap, per year", "$2,100", "$2,400"],
      ["federal-student-loan-idr-payments", "Family of 1", "$23,475", "$23,940"],
      ["fafsa-student-aid-index", "Income protection, family of 4", "$43,870", "$44,880"],
      ["federal-poverty-guidelines", "Alaska, household of 4", "$40,190", "$41,250"],
      ["general-schedule-locality-pay", "GS-13", "$90,025", "$90,925"],
      ["military-bah-and-base-pay", "E-5, over 8 years", "$4,142.40", "$4,299.90"],
      ["conforming-loan-limits-by-county", "2 units", "$1,066,250", "$1,095,250"],
    ];
    for (const [slug, label, before, after] of published) {
      const yearly = ALL_UTILITY_PAGES.find((p) => p.slug === slug)!.yearOverYear;
      assert.ok(yearly?.kind === "table", slug);
      assert.deepEqual(yearly.rows.find((row) => row[0] === label)?.slice(1, 3), [before, after], `${slug}: ${label}`);
    }
  });

  it("finds the single percentage each agency applied to a whole table", () => {
    // One raise or index lifted every amount in these tables, so a mistyped figure on either side stands out.
    const rises: ReadonlyArray<readonly [slug: string, rows: RegExp, percent: number, tolerance: number]> = [
      ["conforming-loan-limits-by-county", /unit/, 2.724, 0.01],
      ["general-schedule-locality-pay", /^GS-/, 1.0, 0.02],
      ["military-bah-and-base-pay", /^[EO]-/, 3.8, 0.03],
      ["medicare-part-b-irmaa-brackets", /premium|Part B surcharge/, 3.18, 0.11],
      ["long-term-capital-gains-tax", /rate ends/, 3.24, 0.02],
      ["federal-income-tax-brackets", /bracket ends/, 3.23, 0.03],
      ["fafsa-student-aid-index", /Income protection/, 2.3, 0.03],
    ];
    for (const [slug, pattern, percent, tolerance] of rises) {
      const yearly = ALL_UTILITY_PAGES.find((p) => p.slug === slug)!.yearOverYear;
      assert.ok(yearly?.kind === "table", slug);
      const rows = yearly.rows.filter((row) => pattern.test(row[0]!));
      assert.ok(rows.length >= 5, slug);
      for (const row of rows) {
        const [before, after] = [row[1]!, row[2]!].map((cell) => Number(cell.replace(/[$,]/g, "")));
        const rise = (after! / before! - 1) * 100;
        assert.ok(Math.abs(rise - percent) <= tolerance, `${slug}: ${row.join(" | ")} rose by ${rise.toFixed(3)}%`);
      }
    }
  });

  it("leaves only the named reviewer and the signature to a person on all 30 pages", () => {
    assert.equal(ALL_UTILITY_PAGES.length, 30);
    for (const page of ALL_UTILITY_PAGES) assert.deepEqual(missingSigningPrerequisites(page), [REVIEW_PENDING], page.slug);
  });

  it("gives every block on a page its own heading id and no repeated paragraph", () => {
    const seen = new Map<string, string>();
    for (const page of ALL_UTILITY_PAGES) {
      const ids = page.blocks.flatMap((b) => (b.kind === "heading" ? [b.id] : []));
      assert.equal(new Set(ids).size, ids.length, page.slug);
      for (const block of page.blocks) {
        if (block.kind !== "paragraph") continue;
        assert.equal(seen.get(block.text), undefined, `${page.slug} repeats a paragraph`);
        seen.set(block.text, page.slug);
      }
    }
  });

  it("has at least three clean worked examples on every page", () => {
    for (const page of ALL_UTILITY_PAGES) {
      assert.ok(page.workedExamples!.length >= 3, page.slug);
      for (const example of page.workedExamples!) {
        assert.ok(example.outputs.length > 0 && example.inputs.length > 0);
        for (const [label, value] of example.outputs) assert.ok(!/NaN|undefined|Infinity/.test(`${label}${value}`), `${page.slug}: ${label} ${value}`);
      }
    }
  });
});
