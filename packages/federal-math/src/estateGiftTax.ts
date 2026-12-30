/**
 * 19. Federal Estate & Gift Tax Basic Exclusion Amount (IRC §§ 2001, 2010, 2503 — TY 2026)
 */
import { ESTATE_GIFT } from "../data/irs.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export const ESTATE_TOP_MARGINAL_RATE = 0.4;

export interface EstateGiftTaxInput {
  readonly year: RuleYear;
  /** After debts, expenses, and property left to a spouse or a charity. */
  readonly grossEstate: number;
  readonly priorTaxableGifts: number;
  readonly deceasedSpouseUnusedExclusion: number; // DSUE portability
  readonly currentYearAnnualGiftsToSingleDonee: number;
}

export interface EstateGiftTaxResult {
  readonly availableExclusion: number;
  readonly excessOverExclusion: number;
  readonly estimatedFederalEstateTax: number;
  readonly taxablePortionOfCurrentGift: number;
}

export function calculateEstateAndGiftTax(input: EstateGiftTaxInput): EstateGiftTaxResult {
  assertFiniteNonNegative(input.grossEstate, "grossEstate");
  assertFiniteNonNegative(input.priorTaxableGifts, "priorTaxableGifts");
  const { deceasedSpouseUnusedExclusion: dsue, currentYearAnnualGiftsToSingleDonee: curGift } = input;
  assertFiniteNonNegative(dsue, "deceasedSpouseUnusedExclusion");
  assertFiniteNonNegative(curGift, "currentYearAnnualGiftsToSingleDonee");

  const taxablePortionOfCurrentGift = Math.max(0, curGift - ESTATE_GIFT[input.year].value.annualGiftExclusion);

  const availableExclusion = ESTATE_GIFT[input.year].value.basicExclusion + dsue;
  const taxableEstatePlusGifts = input.grossEstate + input.priorTaxableGifts + taxablePortionOfCurrentGift;
  const excessOverExclusion = Math.max(0, taxableEstatePlusGifts - availableExclusion);
  // Because the unified credit absorbs all lower brackets up to $1M+, any excess above the $15M exclusion is taxed at the flat 40% top marginal rate
  const estimatedFederalEstateTax = excessOverExclusion * ESTATE_TOP_MARGINAL_RATE;

  return {
    availableExclusion: roundCents(availableExclusion),
    excessOverExclusion: roundCents(excessOverExclusion),
    estimatedFederalEstateTax: roundCents(estimatedFederalEstateTax),
    taxablePortionOfCurrentGift: roundCents(taxablePortionOfCurrentGift),
  };
}
