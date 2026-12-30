/**
 * Wave 1 #4: Net Investment Income Tax (NIIT — 3.8%)
 * Authority: IRC § 1411 (statutory unindexed thresholds)
 */
import { assertNonNegative, roundCents, type FilingStatus } from "./common.ts";

export interface NiitInput {
  readonly filingStatus: FilingStatus;
  readonly modifiedAgi: number;
  readonly netInvestmentIncome: number;
}

export interface NiitResult {
  readonly statutoryThreshold: number;
  readonly magiExcess: number;
  readonly taxableBase: number;
  readonly niitTax: number;
}

export const NIIT_THRESHOLDS: Readonly<Record<FilingStatus, number>> = Object.freeze({
  single: 200000,
  head_of_household: 200000,
  married_filing_jointly: 250000,
  married_filing_separately: 125000,
});

export function calculateNiit(input: NiitInput): NiitResult {
  assertNonNegative("modifiedAgi", input.modifiedAgi);
  assertNonNegative("netInvestmentIncome", input.netInvestmentIncome);

  const statutoryThreshold = NIIT_THRESHOLDS[input.filingStatus];
  const magiExcess = roundCents(Math.max(0, input.modifiedAgi - statutoryThreshold));
  const taxableBase = roundCents(Math.min(input.netInvestmentIncome, magiExcess));
  const niitTax = roundCents(taxableBase * 0.038);

  return {
    statutoryThreshold,
    magiExcess,
    taxableBase,
    niitTax,
  };
}
