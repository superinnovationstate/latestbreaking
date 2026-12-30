/**
 * 24. VA Home Loan Funding Fee Calculator (38 U.S.C. § 3729)
 */
import { VA_FUNDING_FEE_RATES } from "../data/vaFees.ts";
import { assertFiniteNonNegative, roundCents, unreachable } from "./common.ts";

export type VaLoanType = "purchase_first_use" | "purchase_subsequent_use" | "cash_out_refinance_first" | "cash_out_refinance_subsequent" | "irrrl";

export interface VaFundingFeeInput {
  readonly loanType: VaLoanType;
  readonly homePrice: number;
  readonly downPaymentAmount: number;
  readonly exemptDisabledOrPurpleHeart: boolean;
}

export interface VaFundingFeeResult {
  readonly downPaymentPct: number;
  readonly fundingFeeRatePct: number;
  readonly fundingFeeAmount: number;
  readonly totalLoanAmount: number;
}

function purchaseRate(rates: { readonly under5: number; readonly from5To10: number; readonly atLeast10: number }, downPct: number): number {
  return downPct >= 10 ? rates.atLeast10 : downPct >= 5 ? rates.from5To10 : rates.under5;
}

function feeRateFor(loanType: VaLoanType, downPaymentPct: number): number {
  const rates = VA_FUNDING_FEE_RATES.value;
  switch (loanType) {
    case "irrrl":
      return rates.irrrl;
    case "cash_out_refinance_first":
      return rates.cashOut.firstUse;
    case "cash_out_refinance_subsequent":
      return rates.cashOut.subsequentUse;
    case "purchase_first_use":
      return purchaseRate(rates.firstUse, downPaymentPct);
    case "purchase_subsequent_use":
      return purchaseRate(rates.subsequentUse, downPaymentPct);
    default:
      return unreachable(loanType);
  }
}

export function calculateVaFundingFee(input: VaFundingFeeInput): VaFundingFeeResult {
  assertFiniteNonNegative(input.homePrice, "homePrice");
  assertFiniteNonNegative(input.downPaymentAmount, "downPaymentAmount");

  const baseLoanAmount = Math.max(0, input.homePrice - input.downPaymentAmount);
  const downPaymentPct = input.homePrice > 0 ? (input.downPaymentAmount / input.homePrice) * 100 : 0;

  const feeRatePct = input.exemptDisabledOrPurpleHeart ? 0 : feeRateFor(input.loanType, downPaymentPct);

  const fundingFeeAmount = roundCents(baseLoanAmount * (feeRatePct / 100));

  return {
    downPaymentPct,
    fundingFeeRatePct: feeRatePct,
    fundingFeeAmount,
    totalLoanAmount: roundCents(baseLoanAmount + fundingFeeAmount),
  };
}
