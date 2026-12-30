import { calculateEstateAndGiftTax } from "../../../federal-math/src/estateGiftTax.ts";
import { CURRENT_YEAR, defineCalculator, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "estate-and-gift-tax-exemption",
  heading: "Federal Estate & Gift Tax Estimator",
  citation: "IRC §§ 2001, 2010, 2503; IRS Rev. Procs. 2025-32 (2026) and 2026-35 (2027)",
  fields: [
    yearField("Year of death or gift", CURRENT_YEAR),
    { id: "grossEstate", label: "Gross estate value ($)", kind: "number", defaultValue: "18000000", min: 0, max: MAX_DOLLARS },
    { id: "priorTaxableGifts", label: "Prior lifetime taxable gifts ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "dsue", label: "Ported DSUE from deceased spouse ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "currentGift", label: "Current-year gift to one donee ($)", kind: "number", defaultValue: "20000", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateEstateAndGiftTax({
      year: ruleYear(v),
      grossEstate: num(v, "grossEstate"),
      priorTaxableGifts: num(v, "priorTaxableGifts"),
      deceasedSpouseUnusedExclusion: num(v, "dsue"),
      currentYearAnnualGiftsToSingleDonee: num(v, "currentGift"),
    });
    return [
      { label: "Available lifetime exclusion", value: fmtUsd(r.availableExclusion) },
      { label: "Taxable portion of current gift", value: fmtUsd(r.taxablePortionOfCurrentGift) },
      { label: "Excess over exclusion", value: fmtUsd(r.excessOverExclusion) },
      { label: "Estimated federal estate tax (40%)", value: fmtUsd(r.estimatedFederalEstateTax), highlight: true },
    ];
  },
});
