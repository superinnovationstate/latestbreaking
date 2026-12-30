/**
 * Worked examples (R3.13 added value). Each scenario is a set of calculator inputs; the results are
 * computed at build time by the page's own calculator, so an example can never disagree with it.
 */
import { CALCULATORS } from "../../../calculators/src/definitions/index.ts";
import type { WorkedExample } from "../../../contracts/src/index.ts";

type Scenario = readonly [title: string, inputs: Readonly<Record<string, string>>];

const SCENARIOS: Readonly<Record<string, readonly [Scenario, Scenario, Scenario]>> = {
  "federal-income-tax-brackets": [
    ["Single filer earning $100,000", { filingStatus: "single", grossIncome: "100000", deductionMode: "standard" }],
    ["Married couple on $180,000, both aged 65 or older", { filingStatus: "married_filing_jointly", grossIncome: "180000", deductionMode: "standard", seniors: "2" }],
    ["Head of household who itemizes", { filingStatus: "head_of_household", grossIncome: "120000", deductionMode: "itemized", itemizedDeduction: "31000" }],
  ],
  "payroll-withholding-tables": [
    ["Biweekly pay of $4,000 with $300 of pre-tax deductions", { payFrequency: "biweekly", grossPayPerPeriod: "4000", preTaxDeductionsPerPeriod: "300", w4Status: "single_or_mfs" }],
    ["Monthly pay of $7,500, married filing jointly", { payFrequency: "monthly", grossPayPerPeriod: "7500", preTaxDeductionsPerPeriod: "500", w4Status: "married_filing_jointly" }],
    ["Weekly pay of $1,500, head of household, with $2,300 of credits", { payFrequency: "weekly", grossPayPerPeriod: "1500", preTaxDeductionsPerPeriod: "0", w4Status: "head_of_household", step3: "2300" }],
  ],
  "long-term-capital-gains-tax": [
    ["Gains that straddle the 0% and 15% rates", { filingStatus: "single", taxableOrdinaryIncome: "40000", longTermCapitalGains: "20000" }],
    ["Joint filers whose gains stay at 0%", { filingStatus: "married_filing_jointly", taxableOrdinaryIncome: "60000", longTermCapitalGains: "30000" }],
    ["A large gain that reaches the 20% rate", { filingStatus: "single", taxableOrdinaryIncome: "300000", longTermCapitalGains: "400000" }],
  ],
  "net-investment-income-tax": [
    ["Income over the threshold is the smaller figure", { filingStatus: "married_filing_jointly", modifiedAgi: "290000", netInvestmentIncome: "60000" }],
    ["Investment income is the smaller figure", { filingStatus: "single", modifiedAgi: "320000", netInvestmentIncome: "25000" }],
    ["Income under the threshold", { filingStatus: "single", modifiedAgi: "195000", netInvestmentIncome: "40000" }],
  ],
  "required-minimum-distributions": [
    ["First distribution year, age 73", { priorYearEndBalance: "530000", birthYear: "1954", distributionYear: "2027" }],
    ["Age 85 with the same balance", { priorYearEndBalance: "530000", birthYear: "1942", distributionYear: "2027" }],
    ["Born in 1961, not yet required at 73", { priorYearEndBalance: "530000", birthYear: "1961", distributionYear: "2034" }],
  ],
  "retirement-401k-ira-hsa-limits": [
    ["Age 40, self-only HSA", { ageAtYearEnd: "40", filingStatus: "single", modifiedAgi: "120000", hsaCoverage: "self_only" }],
    ["Age 61, the higher catch-up", { ageAtYearEnd: "61", filingStatus: "married_filing_jointly", modifiedAgi: "200000", hsaCoverage: "family" }],
    ["Age 52, inside the Roth IRA phase-out", { ageAtYearEnd: "52", filingStatus: "single", modifiedAgi: "160000", hsaCoverage: "none" }],
  ],
  "estimated-tax-safe-harbor": [
    ["Higher earner on the 110% rule", { filingStatus: "single", priorYearAgi: "180000", priorYearTotalTax: "30000", estimatedCurrentYearTax: "40000", expectedCurrentYearWithholding: "25000" }],
    ["Income fell, so 90% of this year is lower", { filingStatus: "married_filing_jointly", priorYearAgi: "140000", priorYearTotalTax: "18000", estimatedCurrentYearTax: "12000", expectedCurrentYearWithholding: "4000" }],
    ["Withholding covers all but a small balance", { filingStatus: "single", priorYearAgi: "80000", priorYearTotalTax: "9000", estimatedCurrentYearTax: "9500", expectedCurrentYearWithholding: "8800" }],
  ],
  "series-i-savings-bond-rates": [
    ["Held for one year, with the penalty", { holdingMonths: "12" }],
    ["Held for four and a half years, with the penalty", { holdingMonths: "54" }],
    ["Held for five years, so no penalty", { holdingMonths: "60" }],
  ],
  "treasury-bill-auction-yields": [
    ["13-week bill at a 4.50% discount rate", { parValueUsd: "10000", daysToMaturity: "91" }],
    ["26-week bill at the same rate", { parValueUsd: "10000", daysToMaturity: "182" }],
    ["52-week bill at the same rate", { parValueUsd: "10000", daysToMaturity: "364" }],
  ],
  "social-security-pia-bend-points": [
    ["Average monthly earnings of $2,000", { aimeUsd: "2000" }],
    ["Average monthly earnings of $6,000", { aimeUsd: "6000" }],
    ["Average monthly earnings of $10,000", { aimeUsd: "10000" }],
  ],
  "social-security-claiming-breakeven": [
    ["Age 62 against age 70", { earlyAge: "744", lateAge: "840" }],
    ["Age 62 against age 67", { earlyAge: "744", lateAge: "804" }],
    ["Age 67 against age 70", { earlyAge: "804", lateAge: "840" }],
  ],
  "social-security-cola-adjustments": [
    ["The 2027 adjustment on a $2,000 benefit", { currentMonthlyBenefitUsd: "2000", baseQ3: "317.265", currQ3: "328.746" }],
    ["The 2026 adjustment on a $1,800 benefit", { currentMonthlyBenefitUsd: "1800", baseQ3: "308.729", currQ3: "317.265" }],
    ["The index falls, so there is no adjustment", { currentMonthlyBenefitUsd: "2000", baseQ3: "328.746", currQ3: "327.000" }],
  ],
  "medicare-part-b-irmaa-brackets": [
    ["Exactly at the first limit", { filingStatus: "single", lookbackMagiUsd: "112000" }],
    ["One dollar over the first limit", { filingStatus: "single", lookbackMagiUsd: "112001" }],
    ["Joint filers at $300,000", { filingStatus: "married_filing_jointly", lookbackMagiUsd: "300000" }],
  ],
  "va-combined-disability-rating": [
    ["50% with both legs affected", { r1: "50", r2: "20", r3: "10", r4: "0" }],
    ["One rating of 50% and one of 30%", { r1: "50", r2: "0", r3: "0", r4: "30" }],
    ["Four ratings", { r1: "70", r2: "40", r3: "30", r4: "20" }],
  ],
  "cpi-u-purchasing-power": [
    ["$100 from 2000", { amountUsd: "100", baseYear: "2000", targetYear: "2025" }],
    ["A $50,000 salary from 2015", { amountUsd: "50000", baseYear: "2015", targetYear: "2025" }],
    ["$1,000 in 2025, in 1980 dollars", { amountUsd: "1000", baseYear: "2025", targetYear: "1980" }],
  ],
  "self-employment-fica-tax": [
    ["$100,000 profit and no wages", { filingStatus: "single", netBusinessProfit: "100000", w2SocialSecurityWages: "0" }],
    ["$60,000 profit beside a $150,000 job", { filingStatus: "single", netBusinessProfit: "60000", w2SocialSecurityWages: "150000" }],
    ["$400 profit, below the filing floor", { filingStatus: "single", netBusinessProfit: "400", w2SocialSecurityWages: "0" }],
  ],
  "child-tax-credit-and-eitc": [
    ["Head of household, two children, $45,000", { filingStatus: "head_of_household", earnedIncome: "45000", magi: "45000", qualifyingChildrenUnder17: "2" }],
    ["Joint filers, one child, $35,000", { filingStatus: "married_filing_jointly", earnedIncome: "35000", magi: "35000", qualifyingChildrenUnder17: "1" }],
    ["Joint filers, two children, $410,500", { filingStatus: "married_filing_jointly", earnedIncome: "410500", magi: "410500", qualifyingChildrenUnder17: "2" }],
  ],
  "standard-mileage-deduction-rates": [
    ["10,000 business miles, spread evenly", { businessH1: "5000", businessH2: "5000", medicalH1: "0", medicalH2: "0", charityMiles: "0" }],
    ["A mix of all three purposes", { businessH1: "2000", businessH2: "4000", medicalH1: "300", medicalH2: "500", charityMiles: "1200" }],
    ["Volunteer driving only", { businessH1: "0", businessH2: "0", medicalH1: "0", medicalH2: "0", charityMiles: "2500" }],
  ],
  "estate-and-gift-tax-exemption": [
    ["An $18 million estate", { grossEstate: "18000000", priorTaxableGifts: "0", dsue: "0", currentGift: "20000" }],
    ["The same estate with a spouse's unused exclusion", { grossEstate: "18000000", priorTaxableGifts: "0", dsue: "5000000", currentGift: "20000" }],
    ["A $70,000 gift to one person", { grossEstate: "9000000", priorTaxableGifts: "0", dsue: "0", currentGift: "70000" }],
  ],
  "treasury-par-yield-curve": [
    ["An upward-sloping curve", { y3m: "4.20", y2y: "4.00", y10y: "4.50", y30y: "4.80", tenor: "6" }],
    ["An inverted curve", { y3m: "5.40", y2y: "4.90", y10y: "4.30", y30y: "4.40", tenor: "5" }],
    ["A flat curve", { y3m: "4.00", y2y: "4.00", y10y: "4.00", y30y: "4.00", tenor: "20" }],
  ],
  "social-security-taxable-benefits": [
    ["Joint filers in the 85% range", { filingStatus: "married_filing_jointly", ssBenefits: "36000", otherAgi: "50000", exemptInt: "0" }],
    ["Single filer below the first threshold", { filingStatus: "single_or_hoh", ssBenefits: "24000", otherAgi: "10000", exemptInt: "0" }],
    ["Single filer in the 50% range", { filingStatus: "single_or_hoh", ssBenefits: "20000", otherAgi: "20000", exemptInt: "0" }],
  ],
  "social-security-earnings-test": [
    ["Under full retirement age, earning $40,000", { fraStatus: "under_fra_all_year", earned: "40000", benefit: "24000" }],
    ["Reaching full retirement age, earning $80,000", { fraStatus: "reaches_fra_this_year", earned: "80000", benefit: "30000" }],
    ["Past full retirement age", { fraStatus: "at_or_above_fra", earned: "120000", benefit: "30000" }],
  ],
  "medicare-part-a-b-d-costs": [
    ["A three-day hospital stay", { days: "3", partB: "3000", partD: "600", partDPremium: "0" }],
    ["A 65-day hospital stay", { days: "65", partB: "8000", partD: "2500", partDPremium: "0" }],
    ["No hospital stay", { days: "0", partB: "1200", partD: "300", partDPremium: "0" }],
  ],
  "va-home-loan-funding-fee": [
    ["First use, nothing down", { loanType: "purchase_first_use", homePrice: "400000", down: "0", exempt: "no" }],
    ["Later use, 5% down", { loanType: "purchase_subsequent_use", homePrice: "400000", down: "20000", exempt: "no" }],
    ["Exempt because of a service-connected disability", { loanType: "purchase_first_use", homePrice: "400000", down: "0", exempt: "yes" }],
  ],
  "federal-student-loan-idr-payments": [
    ["RAP, $65,000 AGI, no dependents", { plan: "rap", agi: "65000", dependents: "0" }],
    ["RAP, $45,000 AGI, two dependents", { plan: "rap", agi: "45000", dependents: "2" }],
    ["IBR for a new borrower at $65,000", { plan: "ibr_new_10pct", agi: "65000", familySize: "1" }],
  ],
  "fafsa-student-aid-index": [
    ["Family of four with $75,000", { familySize: "4", singleParent: "no", parentAgi: "75000", earned: "75000", fedTax: "5000", assets: "20000" }],
    ["Single parent with $30,000", { familySize: "3", singleParent: "yes", parentAgi: "30000", earned: "30000", fedTax: "0", assets: "1000" }],
    ["Family of four with $140,000", { familySize: "4", singleParent: "no", parentAgi: "140000", earned: "140000", fedTax: "15000", assets: "60000" }],
  ],
  "federal-poverty-guidelines": [
    ["Family of four with $50,000", { region: "contiguous_48_dc", size: "4", income: "50000" }],
    ["One person in Alaska with $25,000", { region: "alaska", size: "1", income: "25000" }],
    ["Family of three in Hawaii with $60,000", { region: "hawaii", size: "3", income: "60000" }],
  ],
  "general-schedule-locality-pay": [
    ["GS-13 step 5 in Washington", { grade: "13", step: "5", locality: "washington_dc" }],
    ["GS-9 step 1 in the Rest of U.S. area", { grade: "9", step: "1", locality: "rest_of_us" }],
    ["GS-15 step 10 in San Francisco, at the cap", { grade: "15", step: "10", locality: "san_francisco" }],
  ],
  "military-bah-and-base-pay": [
    ["E-5 with 7 years, before BAH", { grade: "E-5", yos: "6", bah: "0" }],
    ["O-3 with 5 years, before BAH", { grade: "O-3", yos: "4", bah: "0" }],
    ["E-7 with 15 years, before BAH", { grade: "E-7", yos: "14", bah: "0" }],
  ],
  "conforming-loan-limits-by-county": [
    ["A $950,000 home in a baseline county, $100,000 down", { units: "1", tier: "baseline", price: "950000", down: "100000" }],
    ["The same home at the high-cost ceiling", { units: "1", tier: "high_cost_ceiling", price: "950000", down: "100000" }],
    ["A two-unit home in a baseline county", { units: "2", tier: "baseline", price: "1200000", down: "100000" }],
  ],
};

export function buildWorkedExamples(slug: string): readonly WorkedExample[] {
  const calculator = CALCULATORS[slug];
  const scenarios = SCENARIOS[slug];
  if (!calculator || !scenarios) throw new Error(`No calculator or scenarios for '${slug}'`);
  return scenarios.map(([scenario, overrides]) => {
    const unknownField = Object.keys(overrides).find((id) => !calculator.fields.some((f) => f.id === id));
    if (unknownField) throw new Error(`Scenario for '${slug}' sets unknown field '${unknownField}'`);
    const values = Object.fromEntries(calculator.fields.map((f) => [f.id, overrides[f.id] ?? f.defaultValue]));
    return {
      scenario,
      inputs: calculator.fields.map((f) => {
        const value = values[f.id]!;
        if (f.kind === "number") return [f.label, f.label.includes("$") ? `$${Number(value).toLocaleString("en-US")}` : value] as const;
        const option = f.options.find((o) => o.value === value);
        if (!option) throw new Error(`Scenario for '${slug}' sets '${f.id}' to unknown option '${value}'`);
        return [f.label, option.label] as const;
      }),
      outputs: calculator.compute(values).map((r) => [r.label, r.value] as const),
    };
  });
}
