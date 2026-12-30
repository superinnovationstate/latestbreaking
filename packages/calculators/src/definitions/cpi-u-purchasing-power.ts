import { CPI_U_FIRST_YEAR, CPI_U_LAST_YEAR } from "../../../federal-math/data/blsCpi.ts";
import { calculateCpiPurchasingPower } from "../../../federal-math/src/cpiPurchasingPower.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "cpi-u-purchasing-power",
  heading: "CPI-U Inflation & Purchasing Power Calculator",
  citation: "BLS CPI-U, all urban consumers (CUUR0000SA0, 1982-84 = 100), annual averages",
  fields: [
    { id: "amountUsd", label: "Dollar amount ($)", kind: "number", defaultValue: "100", min: 0, max: MAX_DOLLARS },
    { id: "baseYear", label: `Start year (${CPI_U_FIRST_YEAR}–${CPI_U_LAST_YEAR})`, kind: "number", defaultValue: "2000", min: CPI_U_FIRST_YEAR, max: CPI_U_LAST_YEAR, multipleOf: 1 },
    { id: "targetYear", label: `Target year (${CPI_U_FIRST_YEAR}–${CPI_U_LAST_YEAR})`, kind: "number", defaultValue: String(CPI_U_LAST_YEAR), min: CPI_U_FIRST_YEAR, max: CPI_U_LAST_YEAR, multipleOf: 1 },
  ],
  compute: (v) => {
    const r = calculateCpiPurchasingPower({
      amountUsd: num(v, "amountUsd"),
      baseYear: num(v, "baseYear"),
      targetYear: num(v, "targetYear"),
    });
    return [
      { label: `CPI-U index (${r.baseYear} → ${r.targetYear})`, value: `${r.baseCpi.toFixed(3)} → ${r.targetCpi.toFixed(3)}` },
      { label: `Equivalent purchasing power in ${r.targetYear}`, value: fmtUsd(r.adjustedAmountUsd), highlight: true },
      { label: "Cumulative inflation", value: fmtPct(r.cumulativeInflationPercent, 2), highlight: true },
      { label: "Annualized compound rate", value: r.annualizedInflationPercent !== null ? fmtPct(r.annualizedInflationPercent, 2) : "0.00%" },
    ];
  },
});
