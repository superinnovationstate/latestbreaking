/**
 * "Change From Last Year" for every utility page (R3.13 added value). Tables are computed from the sourced
 * constants, so no figure here is typed by hand. Most compare 2026 with 2027. The rest compare 2025 with 2026
 * because the agency has not published its 2027 figures yet.
 */
import { fmtUsd, fmtUsd0 as usd } from "../../../calculators/src/definitions/definition.ts";
import type { YearOverYear } from "../../../contracts/src/index.ts";
import type { DataSource } from "../../../federal-math/data/source.ts";
import * as math from "../../../federal-math/src/index.ts";

export interface YearComparison {
  readonly yearOverYear: YearOverYear;
  /** Documents behind both years' figures. */
  readonly sources: readonly DataSource[];
}

type Row = readonly string[];

const percentChange = (from: number, to: number): string => `${to > from ? "+" : "−"}${Math.abs((to / from - 1) * 100).toFixed(1)}%`;

function row(label: string, from: number, to: number, format: (n: number) => string = usd): Row {
  return [label, format(from), format(to), from === to ? "No change" : percentChange(from, to)];
}

const cents = (n: number): string => `${(n * 100).toFixed(1)} cents`;

function compare(
  caption: string,
  rows: readonly Row[],
  sources: readonly { readonly source: DataSource }[],
  headers: Row = ["Item", "2026", "2027", "Change"],
): YearComparison {
  return { yearOverYear: { kind: "table", caption, headers, rows }, sources: sources.map((s) => s.source) };
}

const OLDER_YEARS: Row = ["Item", "2025", "2026", "Change"];
/** Both entries of an annual constant, for the source list. */
const both = <T>(constant: math.ByRuleYear<T>): readonly math.Sourced<T>[] => [constant[2026], constant[2027]];

const notIndexed = (explanation: string): YearComparison => ({ yearOverYear: { kind: "not_indexed", explanation }, sources: [] });

function incomeTax(): YearComparison {
  const before = math.INCOME_TAX_BRACKET_TOPS[2026].value;
  const after = math.INCOME_TAX_BRACKET_TOPS[2027].value;
  const deductionBefore = math.STANDARD_DEDUCTION[2026].value;
  const deductionAfter = math.STANDARD_DEDUCTION[2027].value;
  return compare(
    "Standard deduction and single-filer bracket limits, 2026 and 2027",
    [
      row("Standard deduction, single", deductionBefore.single, deductionAfter.single),
      row("Standard deduction, joint", deductionBefore.married_filing_jointly, deductionAfter.married_filing_jointly),
      row("Standard deduction, head of household", deductionBefore.head_of_household, deductionAfter.head_of_household),
      ...before.single.slice(0, -1).map((top, i) => row(`${Math.round(math.INCOME_TAX_RATES[i]! * 100)}% bracket ends, single`, top, after.single[i]!)),
    ],
    [...both(math.INCOME_TAX_BRACKET_TOPS), ...both(math.STANDARD_DEDUCTION)],
  );
}

function payroll(): YearComparison {
  const [before, after] = [math.OASDI_WAGE_BASE[2026].value, math.OASDI_WAGE_BASE[2027].value];
  const deductionBefore = math.STANDARD_DEDUCTION[2026].value;
  const deductionAfter = math.STANDARD_DEDUCTION[2027].value;
  return compare(
    "Payroll tax limits, 2026 and 2027",
    [
      row("Social Security wage base", before, after),
      row("Most Social Security tax an employee can owe", before * math.OASDI_EMPLOYEE_RATE, after * math.OASDI_EMPLOYEE_RATE, fmtUsd),
      row("Standard deduction, single", deductionBefore.single, deductionAfter.single),
      row("Standard deduction, joint", deductionBefore.married_filing_jointly, deductionAfter.married_filing_jointly),
    ],
    [...both(math.OASDI_WAGE_BASE), ...both(math.STANDARD_DEDUCTION)],
  );
}

function capitalGains(): YearComparison {
  const before = math.LTCG_THRESHOLDS[2026].value;
  const after = math.LTCG_THRESHOLDS[2027].value;
  return compare(
    "Long-term gain limits (taxable income), 2026 and 2027",
    ([
      ["single", "single"],
      ["joint", "married_filing_jointly"],
      ["head of household", "head_of_household"],
      ["married filing separately", "married_filing_separately"],
    ] as const).flatMap(([label, status]) => [
      row(`0% rate ends, ${label}`, before[status].zeroMax, after[status].zeroMax),
      row(`15% rate ends, ${label}`, before[status].fifteenMax, after[status].fifteenMax),
    ]),
    [...both(math.LTCG_THRESHOLDS)],
  );
}

function retirement(): YearComparison {
  const before = math.RETIREMENT_LIMITS[2026].value;
  const after = math.RETIREMENT_LIMITS[2027].value;
  const [hsaBefore, hsaAfter] = [math.HSA_LIMITS[2026].value, math.HSA_LIMITS[2027].value];
  return compare(
    "Contribution limits, 2026 and 2027",
    [
      row("401(k) employee deferral", before.deferral, after.deferral),
      row("401(k) catch-up, age 50 and over", before.catchUp50, after.catchUp50),
      row("401(k) catch-up, ages 60 to 63", before.catchUp60To63, after.catchUp60To63),
      row("Employee and employer total", before.definedContribution415c, after.definedContribution415c),
      row("IRA", before.ira, after.ira),
      row("IRA catch-up, age 50 and over", before.iraCatchUp50, after.iraCatchUp50),
      row("Roth IRA phase-out begins, single", before.rothPhaseout.single.start, after.rothPhaseout.single.start),
      row("Roth IRA phase-out begins, joint", before.rothPhaseout.married_filing_jointly.start, after.rothPhaseout.married_filing_jointly.start),
      row("HSA, self-only", hsaBefore.selfOnly, hsaAfter.selfOnly),
      row("HSA, family", hsaBefore.family, hsaAfter.family),
    ],
    [...both(math.RETIREMENT_LIMITS), ...both(math.HSA_LIMITS)],
  );
}

function bendPoints(): YearComparison {
  const before = math.PIA_BEND_POINTS[2026].value;
  const after = math.PIA_BEND_POINTS[2027].value;
  return compare(
    "Bend points for workers turning 62 in 2026 and 2027",
    [row("First bend point", before.first, after.first), row("Second bend point", before.second, after.second)],
    [...both(math.PIA_BEND_POINTS)],
  );
}

function cola(): YearComparison {
  const [before, after] = math.COLA_HISTORY.value.slice(-2);
  const points = (n: number): string => `${n.toFixed(1)}%`;
  const difference = after!.colaPercent - before!.colaPercent;
  return compare(
    "Cost-of-living adjustment paid from January 2026 and January 2027",
    [
      ["Adjustment", points(before!.colaPercent), points(after!.colaPercent), `${difference > 0 ? "+" : "−"}${Math.abs(difference).toFixed(1)} points`],
      row("Third-quarter CPI-W average", before!.currentAverage, after!.currentAverage, (n) => n.toFixed(3)),
    ],
    [math.COLA_HISTORY],
  );
}

function irmaa(): YearComparison {
  const [before, after] = [math.IRMAA[2026].value, math.IRMAA[2027].value];
  return compare(
    "Part B premium and income limits, 2026 and 2027",
    [
      row("Standard Part B premium", math.MEDICARE_PART_B[2026].value.standardMonthlyPremium, math.MEDICARE_PART_B[2027].value.standardMonthlyPremium, fmtUsd),
      ...before.singleTops.map((top, i) => row(`Tier ${i + 1} ends, single`, top, after.singleTops[i]!)),
      ...before.jointTops.map((top, i) => row(`Tier ${i + 1} ends, joint`, top, after.jointTops[i]!)),
      ...before.surcharges.slice(1).map(({ partB }, i) => row(`Tier ${i + 2} Part B surcharge`, partB, after.surcharges[i + 1]!.partB, fmtUsd)),
      ...before.surcharges.slice(1).map(({ partD }, i) => row(`Tier ${i + 2} Part D surcharge`, partD, after.surcharges[i + 1]!.partD, fmtUsd)),
    ],
    both(math.IRMAA),
  );
}

function selfEmployment(): YearComparison {
  const [before, after] = [math.OASDI_WAGE_BASE[2026].value, math.OASDI_WAGE_BASE[2027].value];
  return compare(
    "Social Security limit on self-employment earnings, 2026 and 2027",
    [
      row("Earnings subject to Social Security tax", before, after),
      row("Most Social Security tax on those earnings", before * math.SE_OASDI_RATE, after * math.SE_OASDI_RATE, fmtUsd),
    ],
    [...both(math.OASDI_WAGE_BASE)],
  );
}

function familyCredits(): YearComparison {
  const [ctcBefore, ctcAfter] = [math.CHILD_TAX_CREDIT[2026].value, math.CHILD_TAX_CREDIT[2027].value];
  const [eitcBefore, eitcAfter] = [math.EITC[2026].value, math.EITC[2027].value];
  const children = ["no children", "1 child", "2 children", "3 or more children"];
  return compare(
    "Child and earned income credits, 2026 and 2027",
    [
      row("Child Tax Credit, per child", ctcBefore.perChild, ctcAfter.perChild),
      row("Refundable part, per child", ctcBefore.refundableCap, ctcAfter.refundableCap),
      ...eitcBefore.map((e, i) => row(`Largest EITC, ${children[i]}`, e.maxCredit, eitcAfter[i]!.maxCredit)),
      row("EITC investment income limit", math.EITC_INVESTMENT_INCOME_LIMIT[2026].value, math.EITC_INVESTMENT_INCOME_LIMIT[2027].value),
    ],
    both(math.EITC),
  );
}

function mileage(): YearComparison {
  const before = math.STANDARD_MILEAGE_2025.value;
  const { januaryToJune, julyToDecember } = math.STANDARD_MILEAGE_2026.value;
  return compare(
    "Standard mileage rates, 2025 and both halves of 2026",
    [
      row("Business, January to June", before.business, januaryToJune.business, cents),
      row("Business, July to December", before.business, julyToDecember.business, cents),
      row("Medical or moving, January to June", before.medicalOrMoving, januaryToJune.medicalOrMoving, cents),
      row("Medical or moving, July to December", before.medicalOrMoving, julyToDecember.medicalOrMoving, cents),
      row("Charitable service, all year", before.charity, julyToDecember.charity, cents),
    ],
    [math.STANDARD_MILEAGE_2025, math.STANDARD_MILEAGE_2026],
    OLDER_YEARS,
  );
}

function estate(): YearComparison {
  const [before, after] = [math.ESTATE_GIFT[2026].value, math.ESTATE_GIFT[2027].value];
  return compare(
    "Estate and gift amounts, 2026 and 2027",
    [
      row("Basic exclusion amount", before.basicExclusion, after.basicExclusion),
      row("Annual gift exclusion, per recipient", before.annualGiftExclusion, after.annualGiftExclusion),
    ],
    [...both(math.ESTATE_GIFT)],
  );
}

function earningsTest(): YearComparison {
  const [before, after] = [math.EARNINGS_TEST[2026].value, math.EARNINGS_TEST[2027].value];
  return compare(
    "Exempt earnings, 2026 and 2027",
    [
      row("Under full retirement age, per year", before.underFraAnnual, after.underFraAnnual),
      row("Under full retirement age, per month", before.underFraAnnual / 12, after.underFraAnnual / 12),
      row("Year of full retirement age, per year", before.yearOfFraAnnual, after.yearOfFraAnnual),
      row("Year of full retirement age, per month", before.yearOfFraAnnual / 12, after.yearOfFraAnnual / 12),
    ],
    [...both(math.EARNINGS_TEST)],
  );
}

function medicare(): YearComparison {
  const [a1, a2] = [math.MEDICARE_PART_A[2026].value, math.MEDICARE_PART_A[2027].value];
  const [b1, b2] = [math.MEDICARE_PART_B[2026].value, math.MEDICARE_PART_B[2027].value];
  return compare(
    "Original Medicare amounts, 2026 and 2027",
    [
      row("Part A deductible, per benefit period", a1.inpatientDeductible, a2.inpatientDeductible),
      row("Hospital days 61 to 90, per day", a1.coinsuranceDays61To90, a2.coinsuranceDays61To90),
      row("Lifetime reserve days, per day", a1.coinsuranceLifetimeReserve, a2.coinsuranceLifetimeReserve),
      row("Skilled nursing days 21 to 100, per day", a1.skilledNursingDays21To100, a2.skilledNursingDays21To100),
      row("Part B premium, per month", b1.standardMonthlyPremium, b2.standardMonthlyPremium, fmtUsd),
      row("Part B deductible, per year", b1.annualDeductible, b2.annualDeductible),
      row("Part D out-of-pocket cap, per year", math.MEDICARE_PART_D_OOP_CAP[2026].value, math.MEDICARE_PART_D_OOP_CAP[2027].value),
    ],
    [...both(math.MEDICARE_PART_A), ...both(math.MEDICARE_PART_D_OOP_CAP)],
  );
}

const REGIONS = [["contiguous_48_dc", "48 states and D.C."], ["alaska", "Alaska"], ["hawaii", "Hawaii"]] as const;

function poverty(): YearComparison {
  const [before, after] = [math.HHS_POVERTY_2025.value, math.HHS_POVERTY_2026.value];
  return compare(
    "Poverty guidelines, 2025 and 2026",
    REGIONS.flatMap(([region, label]) =>
      [1, 4].map((size) =>
        row(`${label}, household of ${size}`, math.povertyGuideline(before, region, size), math.povertyGuideline(after, region, size)),
      ),
    ),
    [math.HHS_POVERTY_2025],
    OLDER_YEARS,
  );
}

/** IBR and PAYE protect 150% of the guideline; RAP does not use it, so its row has no 2025 figure. */
function studentLoans(): YearComparison {
  const [before, after] = [math.HHS_POVERTY_2025.value, math.HHS_POVERTY_2026.value];
  const share = math.IDR_PLANS_2026.value.ibr_new_10pct.povertyMultiple;
  const rap = math.RAP_2026.value;
  return compare(
    "Income protected under IBR and PAYE (48 states and D.C.), 2025 and 2026",
    [
      ...[1, 2, 4].map((size) =>
        row(
          `Family of ${size}`,
          math.povertyGuideline(before, "contiguous_48_dc", size) * share,
          math.povertyGuideline(after, "contiguous_48_dc", size) * share,
        ),
      ),
      ["RAP minimum payment, per month", "Plan not open", usd(rap.minimumMonthlyPayment), "New on July 1, 2026"],
    ],
    [math.HHS_POVERTY_2025],
    OLDER_YEARS,
  );
}

function studentAid(): YearComparison {
  const before = math.NEED_ANALYSIS_2025_26.value;
  const after = math.SAI_FORMULA_A_2026_27.value;
  return compare(
    "Formula A allowances, 2025–26 and 2026–27",
    [
      ...([2, 3, 4, 5, 6] as const).map((n) => row(`Income protection, family of ${n}`, before.incomeProtectionBySize[n], after.incomeProtectionBySize[n])),
      row("Student income protection", before.studentIncomeProtection, after.studentIncomeProtection),
      row("Largest employment allowance", before.employmentAllowanceCap, after.employmentAllowanceCap),
      row("Parents' 47% rate starts above", before.topRateStartsAt, after.parentContribution[0]!.over),
    ],
    [math.NEED_ANALYSIS_2025_26],
    ["Item", "2025–26", "2026–27", "Change"],
  );
}

function generalSchedule(): YearComparison {
  const before = math.GS_STEP_1_BASE_2025.value;
  return compare(
    "Base pay at step 1 before locality pay, 2025 and 2026",
    [
      ...[5, 7, 9, 11, 12, 13, 14, 15].map((grade) => row(`GS-${grade}`, before[grade - 1]!, math.GS_BASE_PAY_2026.value[grade - 1]![0]!)),
      row("Pay cap (Executive Schedule Level IV)", math.EXECUTIVE_LEVEL_IV_2025.value, math.EXECUTIVE_LEVEL_IV_2026.value),
    ],
    [math.GS_STEP_1_BASE_2025, math.EXECUTIVE_LEVEL_IV_2025],
    OLDER_YEARS,
  );
}

function militaryPay(): YearComparison {
  const before = math.MONTHLY_BASIC_PAY_APRIL_2025.value;
  return compare(
    "Monthly basic pay, April 2025 and January 2026",
    (["E-3", "E-5", "E-7", "O-1", "O-3", "O-5"] as const).flatMap((grade) => [
      row(`${grade}, over 4 years`, before[grade].over4, math.monthlyBasicPay2026(grade, 5), fmtUsd),
      row(`${grade}, over 8 years`, before[grade].over8, math.monthlyBasicPay2026(grade, 9), fmtUsd),
    ]),
    [math.MONTHLY_BASIC_PAY_APRIL_2025],
    ["Grade and service", "April 2025", "January 2026", "Change"],
  );
}

function loanLimits(): YearComparison {
  const [before, after] = [math.CONFORMING_BASELINE[2026].value, math.CONFORMING_BASELINE[2027].value];
  return compare(
    "Baseline conforming loan limits, 2026 and 2027",
    [
      ...([1, 2, 3, 4] as const).map((u) => row(`${u} unit${u === 1 ? "" : "s"}`, before[u], after[u])),
      row("High-cost ceiling, 1 unit", math.conformingCeiling(2026, 1), math.conformingCeiling(2027, 1)),
    ],
    both(math.CONFORMING_BASELINE),
  );
}

const COMPARISONS: Readonly<Record<string, () => YearComparison>> = {
  "federal-income-tax-brackets": incomeTax,
  "payroll-withholding-tables": payroll,
  "long-term-capital-gains-tax": capitalGains,
  "net-investment-income-tax": () =>
    notIndexed("Congress fixed the thresholds in IRC § 1411 and did not index them, so they are the same in 2027 as in every year since 2013."),
  "required-minimum-distributions": () =>
    notIndexed("The Uniform Lifetime Table is set by Treasury regulation, not adjusted each year."),
  "retirement-401k-ira-hsa-limits": retirement,
  "estimated-tax-safe-harbor": () =>
    notIndexed("The percentages and dollar thresholds in IRC § 6654 are fixed by statute and are not adjusted each year."),
  "series-i-savings-bond-rates": () =>
    notIndexed("The composite formula is fixed by regulation. The two rates that go into it are announced every May 1 and November 1."),
  "treasury-bill-auction-yields": () => notIndexed("The pricing formulas are fixed by regulation. Only the auction discount rate changes."),
  "social-security-pia-bend-points": bendPoints,
  "social-security-claiming-breakeven": () =>
    notIndexed("The monthly reductions and delayed retirement credits are fixed by statute and do not change from year to year."),
  "social-security-cola-adjustments": cola,
  "medicare-part-b-irmaa-brackets": irmaa,
  "va-combined-disability-rating": () => notIndexed("The combining rules are set by regulation and are not adjusted each year."),
  "cpi-u-purchasing-power": () => {
    const index = math.CPI_U_ANNUAL_AVERAGE.value;
    const change = (index[2025]! / index[2024]! - 1) * 100;
    return notIndexed(`The index is itself the year-over-year measure. The 2025 annual average is ${change.toFixed(1)}% above the 2024 annual average.`);
  },
  "self-employment-fica-tax": selfEmployment,
  "child-tax-credit-and-eitc": familyCredits,
  "standard-mileage-deduction-rates": mileage,
  "estate-and-gift-tax-exemption": estate,
  "treasury-par-yield-curve": () =>
    notIndexed("The spread and forward-rate formulas have no annual parameter. Only the published yields change."),
  "social-security-taxable-benefits": () =>
    notIndexed("The thresholds in IRC § 86 were set in 1983 and 1993 and are not indexed for inflation."),
  "social-security-earnings-test": earningsTest,
  "medicare-part-a-b-d-costs": medicare,
  "va-home-loan-funding-fee": () => notIndexed("Funding fee rates are set by statute and are not adjusted each year."),
  "federal-student-loan-idr-payments": studentLoans,
  "fafsa-student-aid-index": studentAid,
  "federal-poverty-guidelines": poverty,
  "general-schedule-locality-pay": generalSchedule,
  "military-bah-and-base-pay": militaryPay,
  "conforming-loan-limits-by-county": loanLimits,
};

export function yearComparison(slug: string): YearComparison {
  const build = COMPARISONS[slug];
  if (!build) throw new Error(`No year-over-year comparison for '${slug}'`);
  return build();
}
