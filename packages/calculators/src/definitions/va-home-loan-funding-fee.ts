import { calculateVaFundingFee, type VaLoanType } from "../../../federal-math/src/vaFundingFee.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "va-home-loan-funding-fee",
  heading: "Home Loan Funding Fee Calculator for VA-Guaranteed Loans",
  citation: "38 U.S.C. § 3729; VA Pamphlet 26-7",
  fields: [
    {
      id: "loanType",
      label: "VA loan type & usage",
      kind: "select",
      defaultValue: "purchase_first_use",
      options: [
        { value: "purchase_first_use", label: "Purchase — First Use" },
        { value: "purchase_subsequent_use", label: "Purchase — Subsequent Use" },
        { value: "cash_out_refinance_first", label: "Cash-Out Refinance — First Use" },
        { value: "cash_out_refinance_subsequent", label: "Cash-Out Refinance — Subsequent Use" },
        { value: "irrrl", label: "IRRRL Streamline Refinance (0.50%)" },
      ],
    },
    { id: "homePrice", label: "Purchase price / loan base ($)", kind: "number", defaultValue: "450000", min: 0, max: MAX_DOLLARS },
    { id: "down", label: "Down payment ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    {
      id: "exempt",
      label: "Service-connected disability / Purple Heart exempt?",
      kind: "select",
      defaultValue: "no",
      options: [
        { value: "no", label: "No — Standard Funding Fee" },
        { value: "yes", label: "Yes — Exempt (0.00%)" },
      ],
    },
  ],
  compute: (v) => {
    const r = calculateVaFundingFee({
      loanType: (v["loanType"] ?? "purchase_first_use") as VaLoanType,
      homePrice: num(v, "homePrice"),
      downPaymentAmount: num(v, "down"),
      exemptDisabledOrPurpleHeart: v["exempt"] === "yes",
    });
    return [
      { label: "Down payment percentage", value: fmtPct(r.downPaymentPct, 2) },
      { label: "VA funding fee rate", value: fmtPct(r.fundingFeeRatePct, 2) },
      { label: "VA funding fee amount", value: fmtUsd(r.fundingFeeAmount), highlight: true },
      { label: "Total financed loan amount", value: fmtUsd(r.totalLoanAmount) },
    ];
  },
});
