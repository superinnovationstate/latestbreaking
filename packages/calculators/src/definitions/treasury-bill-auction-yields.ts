import { calculateTreasuryBillYield } from "../../../federal-math/src/treasuryBills.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "treasury-bill-auction-yields",
  heading: "Treasury Bill Auction Price & Investment Rate Calculator",
  citation: "31 CFR Part 356, Appendix B (Uniform Offering Circular)",
  fields: [
    { id: "parValueUsd", label: "Face (par) value ($)", kind: "number", defaultValue: "10000", min: 100, max: MAX_DOLLARS, multipleOf: 100 },
    { id: "discountRatePct", label: "High discount rate (%)", kind: "number", defaultValue: "4.50", min: 0, max: 20 },
    {
      id: "daysToMaturity",
      label: "T-Bill term",
      kind: "select",
      defaultValue: "91",
      options: [
        { value: "28", label: "4-Week (28 days)" },
        { value: "42", label: "6-Week (42 days)" },
        { value: "56", label: "8-Week (56 days)" },
        { value: "91", label: "13-Week (91 days)" },
        { value: "119", label: "17-Week (119 days)" },
        { value: "182", label: "26-Week (182 days)" },
        { value: "364", label: "52-Week (364 days)" },
      ],
    },
    {
      id: "yearBasis",
      label: "Does a February 29 fall in the year after issue?",
      kind: "select",
      defaultValue: "365",
      options: [
        { value: "365", label: "No (365-day year)" },
        { value: "366", label: "Yes (366-day year)" },
      ],
    },
  ],
  compute: (v) => {
    const r = calculateTreasuryBillYield({
      parValueUsd: num(v, "parValueUsd"),
      discountRateDecimal: num(v, "discountRatePct") / 100,
      daysToMaturity: num(v, "daysToMaturity"),
      yearBasis: v["yearBasis"] === "366" ? 366 : 365,
    });
    return [
      { label: "Price per $100 par", value: `$${r.pricePer100.toFixed(6)}` },
      { label: "Purchase price", value: fmtUsd(r.purchasePriceUsd), highlight: true },
      { label: "Discount earned at maturity", value: fmtUsd(r.discountAmountUsd) },
      { label: "Investment rate (Bond Equivalent Yield)", value: fmtPct(r.investmentRatePercent, 3), highlight: true },
      { label: "Effective annual yield (compounded)", value: fmtPct(r.effectiveAnnualYieldPercent, 3) },
    ];
  },
});
