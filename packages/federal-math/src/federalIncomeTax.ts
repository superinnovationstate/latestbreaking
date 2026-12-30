/**
 * Wave 1 #1: federal income tax, standard deduction and the deduction for seniors.
 * Authority: IRC §§ 1, 63(c) and (f), 151(d)(5)(C); IRS Rev. Procs. 2025-32 and 2026-35.
 */
import {
  ADDITIONAL_DEDUCTION_65_OR_BLIND,
  INCOME_TAX_BRACKET_TOPS,
  INCOME_TAX_RATES,
  SENIOR_DEDUCTION,
  STANDARD_DEDUCTION,
} from "../data/irs.ts";
import type { RuleYear } from "../data/source.ts";
import { assertNonNegative, roundCents, type FilingStatus } from "./common.ts";

export interface TaxBracket {
  readonly rate: number;
  readonly min: number;
  readonly max: number; // Infinity for top bracket
}

export interface FederalIncomeTaxInput {
  readonly year: RuleYear;
  readonly filingStatus: FilingStatus;
  /** Income before the deduction. It also stands in for modified adjusted gross income. */
  readonly grossIncome: number;
  readonly deductionMode: "standard" | "itemized";
  readonly itemizedDeduction?: number;
  /** People on the return who are 65 or older. Only a joint return can have two. */
  readonly age65OrOlderCount?: 0 | 1 | 2;
  readonly blindCount?: 0 | 1 | 2;
}

export interface FederalIncomeTaxResult {
  readonly deductionUsed: number;
  readonly seniorDeduction: number;
  readonly taxableIncome: number;
  readonly federalTax: number;
  readonly marginalRate: number;
  readonly effectiveRate: number;
  readonly afterTaxIncome: number;
}

export function incomeTaxBrackets(year: RuleYear, status: FilingStatus): readonly TaxBracket[] {
  return INCOME_TAX_BRACKET_TOPS[year].value[status].map((max, i, tops) => ({
    rate: INCOME_TAX_RATES[i]!,
    min: i === 0 ? 0 : tops[i - 1]!,
    max,
  }));
}

/**
 * IRC § 151(d)(5)(C). Each person aged 65 has their own $6,000, and each $6,000 is reduced by 6% of the
 * income over the limit. A married person who files separately cannot take it.
 */
export function seniorDeduction(year: number, filingStatus: FilingStatus, modifiedAgi: number, people: number): number {
  const rule = SENIOR_DEDUCTION.value;
  if (filingStatus === "married_filing_separately" || year < rule.firstYear || year > rule.lastYear) return 0;
  const limit = filingStatus === "married_filing_jointly" ? rule.jointIncomeLimit : rule.incomeLimit;
  const reduction = Math.max(0, modifiedAgi - limit) * rule.reductionRate;
  return roundCents(people * Math.max(0, rule.perPerson - reduction));
}

export function calculateFederalIncomeTax(input: FederalIncomeTaxInput): FederalIncomeTaxResult {
  const { year, filingStatus, grossIncome } = input;
  assertNonNegative("grossIncome", grossIncome);
  const itemized = input.itemizedDeduction ?? 0;
  assertNonNegative("itemizedDeduction", itemized);
  const seniors = input.age65OrOlderCount ?? 0;
  const blind = input.blindCount ?? 0;
  if (filingStatus !== "married_filing_jointly" && Math.max(seniors, blind) === 2) {
    throw new RangeError("Only a joint return can count two people. Choose one person or none.");
  }

  const standard =
    STANDARD_DEDUCTION[year].value[filingStatus] + (seniors + blind) * ADDITIONAL_DEDUCTION_65_OR_BLIND[year].value[filingStatus];
  const deductionUsed = input.deductionMode === "itemized" ? itemized : standard;
  const forSeniors = seniorDeduction(year, filingStatus, grossIncome, seniors);
  const taxableIncome = roundCents(Math.max(0, grossIncome - deductionUsed - forSeniors));

  const reached = incomeTaxBrackets(year, filingStatus).filter((b) => taxableIncome > b.min);
  const federalTax = roundCents(reached.reduce((tax, b) => tax + roundCents((Math.min(taxableIncome, b.max) - b.min) * b.rate), 0));
  return {
    deductionUsed: roundCents(deductionUsed),
    seniorDeduction: forSeniors,
    taxableIncome,
    federalTax,
    marginalRate: reached.at(-1)?.rate ?? 0,
    effectiveRate: grossIncome === 0 ? 0 : federalTax / grossIncome,
    afterTaxIncome: roundCents(grossIncome - federalTax),
  };
}
