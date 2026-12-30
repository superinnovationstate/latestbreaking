/**
 * Wave 1 #3: Long-Term Capital Gains Tax (TY 2026)
 * Authority: IRC § 1(h); IRS Rev. Proc. 2025-32 (TY 2026)
 */
import { LTCG_THRESHOLDS } from "../data/irs.ts";
import type { RuleYear } from "../data/source.ts";
import { assertNonNegative, roundCents, type FilingStatus } from "./common.ts";

export interface LtcgInput {
  readonly year: RuleYear;
  readonly filingStatus: FilingStatus;
  readonly taxableOrdinaryIncome: number;
  readonly longTermCapitalGains: number;
}

export interface LtcgResult {
  readonly gainsAtZeroPercent: number;
  readonly gainsAtFifteenPercent: number;
  readonly gainsAtTwentyPercent: number;
  readonly totalLtcgTax: number;
  readonly effectiveLtcgRate: number;
}

export function calculateLongTermCapitalGains(input: LtcgInput): LtcgResult {
  assertNonNegative("taxableOrdinaryIncome", input.taxableOrdinaryIncome);
  assertNonNegative("longTermCapitalGains", input.longTermCapitalGains);

  const { zeroMax, fifteenMax } = LTCG_THRESHOLDS[input.year].value[input.filingStatus];
  const ord = input.taxableOrdinaryIncome;
  const gains = input.longTermCapitalGains;

  // IRC § 1(h) stacking: long-term capital gains sit on top of ordinary taxable income
  const zeroRoom = Math.max(0, zeroMax - ord);
  const gainsAtZeroPercent = roundCents(Math.min(gains, zeroRoom));

  const remainingAfterZero = roundCents(Math.max(0, gains - gainsAtZeroPercent));
  const stackAfterZero = ord + gainsAtZeroPercent;
  const fifteenRoom = Math.max(0, fifteenMax - stackAfterZero);
  const gainsAtFifteenPercent = roundCents(Math.min(remainingAfterZero, fifteenRoom));

  const gainsAtTwentyPercent = roundCents(Math.max(0, remainingAfterZero - gainsAtFifteenPercent));
  const totalLtcgTax = roundCents(gainsAtFifteenPercent * 0.15 + gainsAtTwentyPercent * 0.20);
  const effectiveLtcgRate = gains > 0 ? totalLtcgTax / gains : 0;

  return {
    gainsAtZeroPercent,
    gainsAtFifteenPercent,
    gainsAtTwentyPercent,
    totalLtcgTax,
    effectiveLtcgRate,
  };
}
