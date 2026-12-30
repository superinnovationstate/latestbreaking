/**
 * How the 30 calculators are grouped on /tools/, and which three each page suggests next. Only calculator
 * slugs can appear here, so a suggestion can never cross into the news cohort (T-61).
 */
export interface Topic {
  readonly id: string;
  readonly name: string;
  readonly slugs: readonly string[];
}

export const TOPICS: readonly Topic[] = [
  {
    id: "income-tax",
    name: "Income Tax and Credits",
    slugs: ["federal-income-tax-brackets", "child-tax-credit-and-eitc", "estimated-tax-safe-harbor", "standard-mileage-deduction-rates"],
  },
  {
    id: "investments",
    name: "Investments, Estates, and Gifts",
    slugs: ["long-term-capital-gains-tax", "net-investment-income-tax", "estate-and-gift-tax-exemption"],
  },
  {
    id: "pay",
    name: "Paychecks and Self-Employment",
    slugs: ["payroll-withholding-tables", "self-employment-fica-tax", "general-schedule-locality-pay", "military-bah-and-base-pay"],
  },
  {
    id: "retirement",
    name: "Retirement Accounts",
    slugs: ["retirement-401k-ira-hsa-limits", "required-minimum-distributions"],
  },
  {
    id: "social-security",
    name: "Social Security",
    slugs: [
      "social-security-claiming-breakeven",
      "social-security-pia-bend-points",
      "social-security-cola-adjustments",
      "social-security-earnings-test",
      "social-security-taxable-benefits",
    ],
  },
  { id: "medicare", name: "Medicare", slugs: ["medicare-part-a-b-d-costs", "medicare-part-b-irmaa-brackets"] },
  { id: "veterans-and-homes", name: "Veterans and Home Loans", slugs: ["va-combined-disability-rating", "va-home-loan-funding-fee", "conforming-loan-limits-by-county"] },
  { id: "students-and-aid", name: "Student Aid and Poverty Guidelines", slugs: ["fafsa-student-aid-index", "federal-student-loan-idr-payments", "federal-poverty-guidelines"] },
  {
    id: "treasury-and-prices",
    name: "Treasury Securities and Prices",
    slugs: ["series-i-savings-bond-rates", "treasury-bill-auction-yields", "treasury-par-yield-curve", "cpi-u-purchasing-power"],
  },
];

/** What a reader of each page is likely to need next. */
export const RELATED: Readonly<Record<string, readonly [string, string, string]>> = {
  "federal-income-tax-brackets": ["payroll-withholding-tables", "child-tax-credit-and-eitc", "long-term-capital-gains-tax"],
  "child-tax-credit-and-eitc": ["federal-income-tax-brackets", "payroll-withholding-tables", "federal-poverty-guidelines"],
  "estimated-tax-safe-harbor": ["self-employment-fica-tax", "federal-income-tax-brackets", "net-investment-income-tax"],
  "standard-mileage-deduction-rates": ["self-employment-fica-tax", "estimated-tax-safe-harbor", "federal-income-tax-brackets"],
  "long-term-capital-gains-tax": ["net-investment-income-tax", "federal-income-tax-brackets", "medicare-part-b-irmaa-brackets"],
  "net-investment-income-tax": ["long-term-capital-gains-tax", "estimated-tax-safe-harbor", "medicare-part-b-irmaa-brackets"],
  "estate-and-gift-tax-exemption": ["long-term-capital-gains-tax", "required-minimum-distributions", "federal-income-tax-brackets"],
  "payroll-withholding-tables": ["federal-income-tax-brackets", "retirement-401k-ira-hsa-limits", "self-employment-fica-tax"],
  "self-employment-fica-tax": ["estimated-tax-safe-harbor", "standard-mileage-deduction-rates", "federal-income-tax-brackets"],
  "general-schedule-locality-pay": ["payroll-withholding-tables", "military-bah-and-base-pay", "retirement-401k-ira-hsa-limits"],
  "military-bah-and-base-pay": ["va-home-loan-funding-fee", "va-combined-disability-rating", "general-schedule-locality-pay"],
  "retirement-401k-ira-hsa-limits": ["required-minimum-distributions", "payroll-withholding-tables", "federal-income-tax-brackets"],
  "required-minimum-distributions": ["retirement-401k-ira-hsa-limits", "social-security-taxable-benefits", "medicare-part-b-irmaa-brackets"],
  "social-security-claiming-breakeven": ["social-security-pia-bend-points", "social-security-earnings-test", "social-security-taxable-benefits"],
  "social-security-pia-bend-points": ["social-security-claiming-breakeven", "social-security-cola-adjustments", "social-security-earnings-test"],
  "social-security-cola-adjustments": ["social-security-pia-bend-points", "medicare-part-a-b-d-costs", "cpi-u-purchasing-power"],
  "social-security-earnings-test": ["social-security-claiming-breakeven", "social-security-taxable-benefits", "social-security-pia-bend-points"],
  "social-security-taxable-benefits": ["federal-income-tax-brackets", "required-minimum-distributions", "social-security-claiming-breakeven"],
  "medicare-part-a-b-d-costs": ["medicare-part-b-irmaa-brackets", "social-security-cola-adjustments", "retirement-401k-ira-hsa-limits"],
  "medicare-part-b-irmaa-brackets": ["medicare-part-a-b-d-costs", "required-minimum-distributions", "long-term-capital-gains-tax"],
  "va-combined-disability-rating": ["va-home-loan-funding-fee", "military-bah-and-base-pay", "social-security-cola-adjustments"],
  "va-home-loan-funding-fee": ["conforming-loan-limits-by-county", "va-combined-disability-rating", "military-bah-and-base-pay"],
  "conforming-loan-limits-by-county": ["va-home-loan-funding-fee", "treasury-par-yield-curve", "federal-income-tax-brackets"],
  "fafsa-student-aid-index": ["federal-student-loan-idr-payments", "federal-poverty-guidelines", "child-tax-credit-and-eitc"],
  "federal-student-loan-idr-payments": ["federal-poverty-guidelines", "fafsa-student-aid-index", "federal-income-tax-brackets"],
  "federal-poverty-guidelines": ["federal-student-loan-idr-payments", "child-tax-credit-and-eitc", "fafsa-student-aid-index"],
  "series-i-savings-bond-rates": ["treasury-bill-auction-yields", "cpi-u-purchasing-power", "treasury-par-yield-curve"],
  "treasury-bill-auction-yields": ["treasury-par-yield-curve", "series-i-savings-bond-rates", "net-investment-income-tax"],
  "treasury-par-yield-curve": ["treasury-bill-auction-yields", "series-i-savings-bond-rates", "cpi-u-purchasing-power"],
  "cpi-u-purchasing-power": ["social-security-cola-adjustments", "series-i-savings-bond-rates", "treasury-par-yield-curve"],
};
