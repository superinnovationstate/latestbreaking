import { calculateGsLocalityPay2026, type OpmLocalityArea } from "../../../federal-math/src/gsLocalityPay.ts";
import { defineCalculator, fmtPct, fmtUsd, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "general-schedule-locality-pay",
  heading: "2026 General Schedule (GS) Locality Pay Calculator",
  citation: "5 U.S.C. §§ 5332, 5304, 5504(b); OPM 2026 salary tables",
  fields: [
    { id: "grade", label: "GS Grade (1–15)", kind: "number", defaultValue: "13", min: 1, max: 15, multipleOf: 1 },
    { id: "step", label: "GS Step (1–10)", kind: "number", defaultValue: "5", min: 1, max: 10, multipleOf: 1 },
    {
      id: "locality",
      label: "OPM Locality Pay Area",
      kind: "select",
      defaultValue: "washington_dc",
      options: [
        { value: "washington_dc", label: "Washington-Baltimore-Arlington, DC-MD-VA (33.94%)" },
        { value: "san_francisco", label: "San Jose-San Francisco-Oakland, CA (46.34%)" },
        { value: "new_york", label: "New York-Newark, NY-NJ-CT-PA (37.95%)" },
        { value: "los_angeles", label: "Los Angeles-Long Beach, CA (36.47%)" },
        { value: "houston", label: "Houston-The Woodlands, TX (35.00%)" },
        { value: "boston", label: "Boston-Worcester-Providence, MA (32.58%)" },
        { value: "seattle", label: "Seattle-Tacoma, WA (31.57%)" },
        { value: "chicago", label: "Chicago-Naperville, IL (30.86%)" },
        { value: "denver", label: "Denver-Aurora, CO (30.52%)" },
        { value: "rest_of_us", label: "Rest of U.S. — RUS (17.06%)" },
      ],
    },
  ],
  compute: (v) => {
    const r = calculateGsLocalityPay2026({
      grade: num(v, "grade"),
      step: num(v, "step"),
      locality: (v["locality"] ?? "washington_dc") as OpmLocalityArea,
    });
    return [
      { label: "Base GS salary (before locality)", value: fmtUsd(r.baseSalary) },
      { label: "Locality pay adjustment", value: fmtPct(r.localityPct, 2) },
      { label: "Annual locality-adjusted pay", value: `${fmtUsd(r.annualSalary)}${r.cappedAtExIv ? " (EX-IV Capped)" : ""}`, highlight: true },
      { label: "Hourly rate (2,087-hr divisor)", value: fmtUsd(r.hourlyRate) },
    ];
  },
});
