import { calculateVaCombinedDisability, type ExtremitySide } from "../../../federal-math/src/vaCombinedDisability.ts";
import { defineCalculator, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "va-combined-disability-rating",
  heading: "Combined Disability Rating & Bilateral Factor Calculator",
  citation: "38 CFR § 4.25 (Combined Ratings Table) & § 4.26 (Bilateral Factor)",
  fields: [
    { id: "r1", label: "Disability #1 (%)", kind: "number", defaultValue: "50", min: 0, max: 100, multipleOf: 10 },
    { id: "r2", label: "Disability #2 (% — left leg)", kind: "number", defaultValue: "20", min: 0, max: 100, multipleOf: 10 },
    { id: "r3", label: "Disability #3 (% — right leg)", kind: "number", defaultValue: "10", min: 0, max: 100, multipleOf: 10 },
    { id: "r4", label: "Disability #4 (%)", kind: "number", defaultValue: "0", min: 0, max: 100, multipleOf: 10 },
  ],
  compute: (v) => {
    const items: Array<{ ratingPercent: number; side: ExtremitySide }> = [
      { ratingPercent: num(v, "r1"), side: "none" },
      { ratingPercent: num(v, "r2"), side: "left_leg" },
      { ratingPercent: num(v, "r3"), side: "right_leg" },
      { ratingPercent: num(v, "r4"), side: "none" },
    ];
    const r = calculateVaCombinedDisability(items);
    return [
      { label: "Bilateral factor (38 CFR § 4.26)", value: r.bilateral ? `Applied (+${r.bilateral.bonus.toFixed(1)} points)` : "Not applied" },
      { label: "Exact raw combined value", value: `${r.rawCombinedPercent}%` },
      { label: "Official VA combined rating (nearest 10%)", value: `${r.finalVaRatingPercent}%`, highlight: true },
    ];
  },
});
