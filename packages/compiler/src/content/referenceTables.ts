/**
 * Static no-JavaScript reference tables (T-32), generated from the same sourced constants and functions
 * the calculators use. A figure cannot be right in one place and wrong in the other.
 */
import { CURRENT_YEAR, fmtUsd, fmtUsd0 as usd, RETURN_YEAR } from "../../../calculators/src/definitions/definition.ts";
import type { RuleYear } from "../../../federal-math/data/source.ts";
import * as math from "../../../federal-math/src/index.ts";

export interface ReferenceTable {
  readonly caption: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

const pct = (n: number, digits = 2): string => `${n.toFixed(digits)}%`;

function bracketRange(index: number, tops: readonly number[]): string {
  const top = tops[index]!;
  const previous = index === 0 ? 0 : tops[index - 1]!;
  if (!Number.isFinite(top)) return `Over ${usd(previous)}`;
  return `${index === 0 ? "$0" : usd(previous + 1)} – ${usd(top)}`;
}

export function incomeTaxTable(year: RuleYear): ReferenceTable {
  const tops = math.INCOME_TAX_BRACKET_TOPS[year].value;
  return {
    caption: `${year} federal income tax brackets (taxable income)`,
    headers: ["Rate", "Single", "Married Filing Jointly", "Married Filing Separately", "Head of Household"],
    rows: math.INCOME_TAX_RATES.map((rate, i) => [
      `${Math.round(rate * 100)}%`,
      bracketRange(i, tops.single),
      bracketRange(i, tops.married_filing_jointly),
      bracketRange(i, tops.married_filing_separately),
      bracketRange(i, tops.head_of_household),
    ]),
  };
}

function capitalGains(): ReferenceTable {
  const t = math.LTCG_THRESHOLDS[RETURN_YEAR].value;
  const row = (label: string, k: keyof typeof t): readonly string[] => [
    label,
    usd(t[k].zeroMax),
    usd(t[k].fifteenMax),
    usd(t[k].fifteenMax),
  ];
  return {
    caption: `${RETURN_YEAR} long-term capital gains thresholds (taxable income)`,
    headers: ["Filing status", "0% rate up to", "15% rate up to", "20% rate above"],
    rows: [
      row("Single", "single"),
      row("Married Filing Jointly", "married_filing_jointly"),
      row("Head of Household", "head_of_household"),
      row("Married Filing Separately", "married_filing_separately"),
    ],
  };
}

function retirementLimits(): ReferenceTable {
  const r = math.RETIREMENT_LIMITS[CURRENT_YEAR].value;
  const h = math.HSA_LIMITS[CURRENT_YEAR].value;
  const total = (base: number, extra: number): string => `+${usd(extra)} (${usd(base + extra)})`;
  return {
    caption: `${CURRENT_YEAR} retirement plan and HSA contribution limits`,
    headers: ["Account", "Base limit", "Catch-up", "Ages 60–63"],
    rows: [
      ["401(k), 403(b), most 457(b)", usd(r.deferral), `Age 50+: ${total(r.deferral, r.catchUp50)}`, total(r.deferral, r.catchUp60To63)],
      ["Traditional or Roth IRA", usd(r.ira), `Age 50+: ${total(r.ira, r.iraCatchUp50)}`, total(r.ira, r.iraCatchUp50)],
      ["HSA, self-only coverage", usd(h.selfOnly), `Age 55+: ${total(h.selfOnly, h.catchUp55)}`, total(h.selfOnly, h.catchUp55)],
      ["HSA, family coverage", usd(h.family), `Age 55+: ${total(h.family, h.catchUp55)}`, total(h.family, h.catchUp55)],
    ],
  };
}

function irmaa(): ReferenceTable {
  const single = math.irmaaTiers(CURRENT_YEAR, "single");
  const joint = math.irmaaTiers(CURRENT_YEAR, "married_filing_jointly");
  const floors = math.IRMAA[CURRENT_YEAR].value.topTierFloor;
  const standard = math.MEDICARE_PART_B[CURRENT_YEAR].value.standardMonthlyPremium;
  const range = (tiers: readonly math.IrmaaTier[], i: number, topFloor: number): string => {
    if (i === 0) return `${usd(tiers[0]!.maxInclusive)} or less`;
    if (i === 5) return `${usd(topFloor)} or more`;
    const from = usd(tiers[i - 1]!.maxInclusive + 1);
    return i === 4 ? `${from} to under ${usd(topFloor)}` : `${from} – ${usd(tiers[i]!.maxInclusive)}`;
  };
  return {
    caption: `${CURRENT_YEAR} Medicare Part B and Part D income-related amounts, by ${CURRENT_YEAR - 2} modified AGI`,
    headers: ["Tier", "Single", "Married Filing Jointly", "Part B total per month", "Part D surcharge per month"],
    rows: single.map((t, i) => [
      String(t.tier),
      range(single, i, floors.single),
      range(joint, i, floors.joint),
      fmtUsd(standard + t.partBSurchargeMonthly),
      fmtUsd(t.partDSurchargeMonthly),
    ]),
  };
}

function medicareCosts(): ReferenceTable {
  const a = math.MEDICARE_PART_A[CURRENT_YEAR].value;
  const b = math.MEDICARE_PART_B[CURRENT_YEAR].value;
  return {
    caption: `${CURRENT_YEAR} Original Medicare cost sharing`,
    headers: ["Part", "Deductible or cap", "Coinsurance or premium"],
    rows: [
      [
        "Part A (hospital)",
        `${usd(a.inpatientDeductible)} per benefit period`,
        `Days 1–60: $0; days 61–90: ${usd(a.coinsuranceDays61To90)} a day; lifetime reserve days: ${usd(a.coinsuranceLifetimeReserve)} a day`,
      ],
      ["Part B (medical)", `${usd(b.annualDeductible)} a year`, `${fmtUsd(b.standardMonthlyPremium)} a month, then 20% of approved charges`],
      ["Part D (drugs)", `${usd(math.MEDICARE_PART_D_OOP_CAP[CURRENT_YEAR].value)} annual out-of-pocket cap`, "Premium set by each plan"],
    ],
  };
}

function studentAid(): ReferenceTable {
  const f = math.SAI_FORMULA_A_2026_27.value;
  const p = math.PELL_2026_27.value;
  return {
    caption: "2026–27 Student Aid Index and Pell Grant amounts, dependent students",
    headers: ["Item", "Amount"],
    rows: [
      ["Maximum Pell Grant", usd(p.maximum)],
      ["Minimum Pell Grant", usd(p.minimum)],
      ["Lowest Student Aid Index", f.minimumSai.toLocaleString("en-US")],
      ...([2, 3, 4, 5, 6] as const).map((n) => [`Income protection, family of ${n}`, usd(f.incomeProtectionBySize[n])]),
      ["Student income protection", usd(f.studentIncomeProtection)],
      ["Parent assets counted", "12% of net worth"],
    ],
  };
}

const NEW_LOAN_RULE = "Only with no loans made on or after July 1, 2026";
const CAPPED = "up to the 10-year standard payment";

const TABLES: Readonly<Record<string, () => ReferenceTable>> = {
  "federal-income-tax-brackets": () => incomeTaxTable(RETURN_YEAR),
  "payroll-withholding-tables": () => ({
    caption: `${CURRENT_YEAR} federal payroll tax rates and wage bases (employee share)`,
    headers: ["Payroll tax", "Employee rate", "Wage cap or threshold"],
    rows: [
      ["Social Security (OASDI)", "6.20%", `${usd(math.OASDI_WAGE_BASE[CURRENT_YEAR].value)} annual wage base`],
      ["Medicare (HI)", "1.45%", "No wage cap"],
      ["Additional Medicare", "0.90%", `Wages above ${usd(math.ADDITIONAL_MEDICARE_THRESHOLD_SINGLE)} from one employer`],
    ],
  }),
  "long-term-capital-gains-tax": capitalGains,
  "net-investment-income-tax": () => ({
    caption: "Net investment income tax thresholds (fixed by statute)",
    headers: ["Filing status", "Modified AGI threshold", "Rate"],
    rows: [
      ["Single or Head of Household", usd(math.NIIT_THRESHOLDS.single), "3.8%"],
      ["Married Filing Jointly", usd(math.NIIT_THRESHOLDS.married_filing_jointly), "3.8%"],
      ["Married Filing Separately", usd(math.NIIT_THRESHOLDS.married_filing_separately), "3.8%"],
    ],
  }),
  "required-minimum-distributions": () => ({
    caption: "IRS Uniform Lifetime Table, ages 73 to 90",
    headers: ["Age", "Distribution period", "Share of balance"],
    rows: Array.from({ length: 18 }, (_, i) => 73 + i).map((age) => {
      const period = math.UNIFORM_LIFETIME_TABLE.value[age]!;
      return [String(age), period.toFixed(1), pct(100 / period)];
    }),
  }),
  "retirement-401k-ira-hsa-limits": retirementLimits,
  "estimated-tax-safe-harbor": () => ({
    caption: "Safe harbor rules under IRC § 6654",
    headers: ["Test", "Requirement", "Installments due"],
    rows: [
      ["Small balance", "Tax after withholding is under $1,000", "None required"],
      ["Current year", "Pay 90% of this year's tax", "Apr 15, Jun 15, Sep 15, Jan 15"],
      ["Prior year, AGI of $150,000 or less", "Pay 100% of last year's tax", "Apr 15, Jun 15, Sep 15, Jan 15"],
      ["Prior year, AGI over $150,000 ($75,000 if married filing separately)", "Pay 110% of last year's tax", "Apr 15, Jun 15, Sep 15, Jan 15"],
    ],
  }),
  "series-i-savings-bond-rates": () => ({
    caption: "Series I savings bond rules (31 CFR Part 359)",
    headers: ["Rule", "Detail"],
    rows: [
      ["Composite rate", "Fixed + (2 × semiannual inflation) + (fixed × semiannual inflation)"],
      ["Lowest composite rate", "0.00%"],
      ["Electronic purchase limit", "$10,000 per person per calendar year"],
      ["Early redemption", "None in the first 12 months; the last 3 months of interest are lost before 5 years"],
    ],
  }),
  "treasury-bill-auction-yields": () => ({
    caption: "A $10,000 bill at a 4.50% discount rate",
    headers: ["Term", "Days", "Price per $100", "Purchase price", "Investment rate"],
    rows: ([["4-week", 28], ["13-week", 91], ["26-week", 182], ["52-week", 364]] as const).map(([term, days]) => {
      const r = math.calculateTreasuryBillYield({ parValueUsd: 10_000, discountRateDecimal: 0.045, daysToMaturity: days, yearBasis: 365 });
      return [term, String(days), `$${r.pricePer100.toFixed(6)}`, fmtUsd(r.purchasePriceUsd), pct(r.investmentRatePercent, 3)];
    }),
  }),
  "social-security-pia-bend-points": () => {
    const { first, second } = math.PIA_BEND_POINTS[CURRENT_YEAR].value;
    return {
      caption: `Primary insurance amount formula for people who turn 62 in ${CURRENT_YEAR}`,
      headers: ["Part of average indexed monthly earnings", "Share replaced"],
      rows: [
        [`First ${usd(first)}`, "90%"],
        [`${usd(first)} to ${usd(second)}`, "32%"],
        [`Above ${usd(second)}`, "15%"],
      ],
    };
  },
  "social-security-claiming-breakeven": () => ({
    caption: "Monthly benefit by claiming age, full retirement age 67",
    headers: ["Claiming age", "Months from full retirement age", "Share of full benefit", "Benefit on a $3,000 full benefit"],
    rows: [62, 63, 64, 65, 66, 67, 68, 69, 70].map((age) => {
      const factor = math.computeSsaAdjustmentFactor(age * 12, 67 * 12);
      const months = (age - 67) * 12;
      return [String(age), months > 0 ? `+${months}` : String(months), pct(factor * 100, 1), usd(Math.floor(math.floorDime(3_000 * factor)))];
    }),
  }),
  "social-security-cola-adjustments": () => ({
    caption: "Recent Social Security cost-of-living adjustments",
    headers: ["Effective January", "Earlier Q3 CPI-W average", "Later Q3 CPI-W average", "Adjustment"],
    rows: math.COLA_HISTORY.value.map((r) => [
      String(r.effectiveYear),
      r.baseAverage.toFixed(3),
      r.currentAverage.toFixed(3),
      pct(r.colaPercent, 1),
    ]),
  }),
  "medicare-part-b-irmaa-brackets": irmaa,
  "va-combined-disability-rating": () => ({
    caption: "Combining two disability ratings under 38 CFR § 4.25",
    headers: ["First rating", "Second rating", "Combined value", "Rating paid"],
    rows: ([[50, 30], [50, 50], [70, 50], [80, 50], [90, 50]] as const).map(([a, b]) => {
      const r = math.calculateVaCombinedDisability([a, b].map((ratingPercent) => ({ ratingPercent, side: "none" })));
      return [`${a}%`, `${b}%`, `${r.rawCombinedPercent}%`, `${r.finalVaRatingPercent}%`];
    }),
  }),
  "cpi-u-purchasing-power": () => ({
    caption: "CPI-U annual averages (1982–84 = 100)",
    headers: ["Year", "Index", "Equivalent of $100 in 2000"],
    rows: [1980, 1990, 2000, 2010, 2020, 2024, math.CPI_U_LAST_YEAR].map((year) => [
      String(year),
      math.CPI_U_ANNUAL_AVERAGE.value[year]!.toFixed(3),
      fmtUsd(math.calculateCpiPurchasingPower({ amountUsd: 100, baseYear: 2000, targetYear: year }).adjustedAmountUsd),
    ]),
  }),
  "self-employment-fica-tax": () => ({
    caption: `${RETURN_YEAR} self-employment tax rates`,
    headers: ["Part", "Rate", "Applies to"],
    rows: [
      ["Net earnings factor", "92.35%", "Net profit; no tax if the result is under $400"],
      ["Social Security", "12.40%", `Up to ${usd(math.OASDI_WAGE_BASE[RETURN_YEAR].value)} of wages and self-employment earnings combined`],
      ["Medicare", "2.90%", "All net self-employment earnings"],
      ["Additional Medicare", "0.90%", "Above $200,000 single, $250,000 joint, $125,000 married filing separately"],
    ],
  }),
  "child-tax-credit-and-eitc": () => ({
    caption: `${RETURN_YEAR} earned income tax credit`,
    headers: ["Qualifying children", "Maximum credit", "Phase-out starts, single", "Phase-out starts, joint"],
    rows: math.EITC[RETURN_YEAR].value.map((e, i) => [
      i === 3 ? "3 or more" : String(i),
      usd(e.maxCredit),
      usd(e.phaseOutStart),
      usd(e.phaseOutStartJoint),
    ]),
  }),
  "standard-mileage-deduction-rates": () => {
    const { januaryToJune, julyToDecember } = math.STANDARD_MILEAGE_2026.value;
    const cents = (n: number): string => `${(n * 100).toFixed(1)} cents`;
    const row = (purpose: string, use: keyof typeof januaryToJune, authority: string): readonly string[] => [
      purpose,
      cents(januaryToJune[use]),
      cents(julyToDecember[use]),
      authority,
    ];
    return {
      caption: "2026 standard mileage rates per mile",
      headers: ["Purpose", "January 1 to June 30", "July 1 to December 31", "Authority"],
      rows: [
        row("Business", "business", "IRC § 162"),
        row("Medical, or active-duty military moving", "medicalOrMoving", "IRC §§ 213, 217"),
        row("Charitable service", "charity", "IRC § 170(i)"),
      ],
    };
  },
  "estate-and-gift-tax-exemption": () => {
    const e = math.ESTATE_GIFT[CURRENT_YEAR].value;
    return {
      caption: `${CURRENT_YEAR} federal estate and gift tax amounts`,
      headers: ["Item", "Amount", "Authority"],
      rows: [
        ["Basic exclusion amount, per person", usd(e.basicExclusion), "IRC § 2010(c)"],
        ["Two exclusions, with portability", usd(e.basicExclusion * 2), "IRC § 2010(c)(4)"],
        ["Annual gift exclusion, per recipient", usd(e.annualGiftExclusion), "IRC § 2503(b)"],
        ["Top rate", "40%", "IRC § 2001(c)"],
      ],
    };
  },
  "treasury-par-yield-curve": () => ({
    caption: "Common Treasury curve spreads",
    headers: ["Spread", "Formula", "What it compares"],
    rows: [
      ["2s10s", "10-year yield − 2-year yield", "Medium-term and long-term yields; negative means inverted"],
      ["3m10y", "10-year yield − 3-month yield", "The bill rate and long-term yields"],
      ["10s30s", "30-year yield − 10-year yield", "The slope of the long end"],
    ],
  }),
  "social-security-taxable-benefits": () => ({
    caption: "Provisional income thresholds under IRC § 86",
    headers: ["Filing status", "Up to 50% taxable above", "Up to 85% taxable above"],
    rows: [
      ["Single or Head of Household", "$25,000", "$34,000"],
      ["Married Filing Jointly", "$32,000", "$44,000"],
      ["Married Filing Separately, lived together", "$0", "$0"],
    ],
  }),
  "social-security-earnings-test": () => {
    const t = math.EARNINGS_TEST[CURRENT_YEAR].value;
    const both = (annual: number): string => `${usd(annual)} a year (${usd(annual / 12)} a month)`;
    return {
      caption: `${CURRENT_YEAR} retirement earnings test`,
      headers: [`Status in ${CURRENT_YEAR}`, "Exempt amount", "Benefits withheld"],
      rows: [
        ["Under full retirement age all year", both(t.underFraAnnual), "$1 for every $2 over the limit"],
        [`Reaching full retirement age in ${CURRENT_YEAR}`, both(t.yearOfFraAnnual), "$1 for every $3 over the limit, before that month"],
        ["At or above full retirement age", "No limit", "None"],
      ],
    };
  },
  "medicare-part-a-b-d-costs": medicareCosts,
  "va-home-loan-funding-fee": () => {
    const v = math.VA_FUNDING_FEE_RATES.value;
    return {
      caption: "Funding fee as a share of the loan",
      headers: ["Loan", "First use", "Later use"],
      rows: [
        ["Purchase, under 5% down", pct(v.firstUse.under5), pct(v.subsequentUse.under5)],
        ["Purchase, 5% to under 10% down", pct(v.firstUse.from5To10), pct(v.subsequentUse.from5To10)],
        ["Purchase, 10% or more down", pct(v.firstUse.atLeast10), pct(v.subsequentUse.atLeast10)],
        ["Cash-out refinance", pct(v.cashOut.firstUse), pct(v.cashOut.subsequentUse)],
        ["Interest rate reduction refinance (IRRRL)", pct(v.irrrl), pct(v.irrrl)],
      ],
    };
  },
  "federal-student-loan-idr-payments": () => ({
    caption: "Income-driven repayment plans in 2026",
    headers: ["Plan", "Income protected", "Payment", "Who can enroll"],
    rows: [
      ["RAP", "None; the AGI bracket sets the rate", "1% to 10% of AGI, less $50 a month per dependent, at least $10", "Any eligible Direct Loan borrower since July 1, 2026"],
      ["IBR, new borrower on or after July 1, 2014", "150% of the poverty guideline", `10% of the rest, ${CAPPED}`, NEW_LOAN_RULE],
      ["IBR, earlier borrower", "150% of the poverty guideline", `15% of the rest, ${CAPPED}`, NEW_LOAN_RULE],
      ["PAYE", "150% of the poverty guideline", `10% of the rest, ${CAPPED}`, NEW_LOAN_RULE],
      ["ICR", "100% of the poverty guideline", "20% of the rest, or an income-adjusted 12-year payment if lower", NEW_LOAN_RULE],
    ],
  }),
  "fafsa-student-aid-index": studentAid,
  "federal-poverty-guidelines": () => ({
    caption: "2026 poverty guidelines",
    headers: ["Household size", "48 states and D.C.", "Alaska", "Hawaii"],
    rows: [1, 2, 3, 4, 5, 6, 7, 8].map((size) => [
      String(size),
      ...(["contiguous_48_dc", "alaska", "hawaii"] as const).map((r) => usd(math.povertyGuideline(math.HHS_POVERTY_2026.value, r, size))),
    ]),
  }),
  "general-schedule-locality-pay": () => ({
    caption: "2026 locality pay and GS-13 step 1 salary in selected areas",
    headers: ["Locality pay area", "Locality", "GS-13 step 1"],
    rows: (
      ["san_francisco", "new_york", "los_angeles", "houston", "washington_dc", "boston", "seattle", "chicago", "denver", "rest_of_us"] as const
    ).map((area) => {
      const r = math.calculateGsLocalityPay2026({ grade: 13, step: 1, locality: area });
      return [math.GS_LOCALITY_2026.value[area]!.label, pct(r.localityPct), usd(r.annualSalary)];
    }),
  }),
  "military-bah-and-base-pay": () => ({
    caption: "2026 monthly basic pay for selected grades",
    headers: ["Pay grade", "2 years or less", "Over 2", "Over 4", "Over 8", "Over 14", "Over 20"],
    rows: (["E-3", "E-5", "E-7", "O-1", "O-3", "O-5"] as const).map((g) => [
      g,
      ...[1, 3, 5, 9, 15, 21].map((years) => fmtUsd(math.monthlyBasicPay2026(g, years))),
    ]),
  }),
  "conforming-loan-limits-by-county": () => ({
    caption: `${CURRENT_YEAR} conforming loan limits`,
    headers: ["Units", "Baseline", "High-cost ceiling"],
    rows: ([1, 2, 3, 4] as const).map((u) => [String(u), usd(math.CONFORMING_BASELINE[CURRENT_YEAR].value[u]), usd(math.conformingCeiling(CURRENT_YEAR, u))]),
  }),
};

export function referenceTable(slug: string): ReferenceTable {
  const build = TABLES[slug];
  if (!build) throw new Error(`No reference table for '${slug}'`);
  return build();
}
