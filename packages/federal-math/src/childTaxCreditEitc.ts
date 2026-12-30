/**
 * 17. Child Tax Credit (IRC § 24) & Earned Income Tax Credit (IRC § 32) — TY 2026
 */
import { CHILD_TAX_CREDIT, EITC, EITC_INVESTMENT_INCOME_LIMIT } from "../data/irs.ts";
import type { RuleYear } from "../data/source.ts";
import { assertFiniteNonNegative, roundCents, type FilingStatus } from "./common.ts";

export interface ChildTaxCreditEitcInput {
  readonly year: RuleYear;
  readonly filingStatus: FilingStatus;
  readonly earnedIncome: number;
  readonly magi: number;
  readonly qualifyingChildrenUnder17: number;
  readonly otherDependents: number;
  readonly investmentIncome: number;
}

export interface ChildTaxCreditEitcResult {
  readonly netChildTaxCredit: number;
  readonly maxRefundableActc: number;
  readonly eitcAmount: number;
  readonly totalCredits: number;
}

export function calculateChildTaxCreditAndEitc(input: ChildTaxCreditEitcInput): ChildTaxCreditEitcResult {
  assertFiniteNonNegative(input.earnedIncome, "earnedIncome");
  assertFiniteNonNegative(input.magi, "magi");
  const ctc = CHILD_TAX_CREDIT[input.year].value;
  const { qualifyingChildrenUnder17: kids, otherDependents: others, investmentIncome: invIncome } = input;
  for (const [name, count] of Object.entries({ kids, others })) {
    if (!Number.isInteger(count) || count < 0) throw new RangeError(`${name} must be a whole number, got ${count}`);
  }
  assertFiniteNonNegative(invIncome, "investmentIncome");

  // 1. Child Tax Credit (IRC § 24): $50 reduction per $1,000 (or fraction thereof) over $400k MFJ / $200k other
  const ctcBeforePhaseout = kids * ctc.perChild + others * ctc.otherDependent;
  const ctcThreshold = input.filingStatus === "married_filing_jointly" ? 400_000 : 200_000;
  const excessMagi = Math.max(0, input.magi - ctcThreshold);
  const ctcSteps = Math.ceil(excessMagi / 1_000);
  const netChildTaxCredit = Math.max(0, ctcBeforePhaseout - ctcSteps * 50);

  // Additional Child Tax Credit (refundable portion): min(15% of earned income > $2,500, $1,700 * kids, netChildTaxCredit)
  const actcFormula = Math.max(0, input.earnedIncome - 2_500) * 0.15;
  const maxRefundableActc = Math.min(netChildTaxCredit, kids * ctc.refundableCap, actcFormula);

  // 2. Earned Income Tax Credit (IRC § 32): MFS ineligible (except separated spouse rule), investment income <= $12,200
  let eitcAmount = 0;
  if (input.filingStatus !== "married_filing_separately" && invIncome <= EITC_INVESTMENT_INCOME_LIMIT[input.year].value) {
    const tier = EITC[input.year].value[Math.min(kids, 3) as 0 | 1 | 2 | 3];
    const phaseIn = Math.min(tier.maxCredit, input.earnedIncome * tier.phaseInRate);
    const poStart = input.filingStatus === "married_filing_jointly" ? tier.phaseOutStartJoint : tier.phaseOutStart;
    const poBase = Math.max(input.earnedIncome, input.magi);
    const poReduction = Math.max(0, poBase - poStart) * tier.phaseOutRate;
    eitcAmount = Math.max(0, Math.min(phaseIn, tier.maxCredit - poReduction));
  }

  return {
    netChildTaxCredit: roundCents(netChildTaxCredit),
    maxRefundableActc: roundCents(maxRefundableActc),
    eitcAmount: roundCents(eitcAmount),
    totalCredits: roundCents(netChildTaxCredit + eitcAmount),
  };
}
