import { BASIC_PAY_COLUMN_YEARS } from "../../../federal-math/data/dod2026.ts";
import { calculateMilitaryCompensation2026, type MilitaryPayGrade } from "../../../federal-math/src/militaryBahBasePay.ts";
import { defineCalculator, fmtUsd, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "military-bah-and-base-pay",
  heading: "2026 Military Basic Pay, BAS & BAH Calculator",
  citation: "37 U.S.C. §§ 203, 402, 403; 2026 pay executive order, Schedule 8; DFAS BAS rates",
  fields: [
    {
      id: "grade",
      label: "Pay grade",
      kind: "select",
      defaultValue: "E-5",
      options: [
        { value: "E-3", label: "E-3 (enlisted)" },
        { value: "E-5", label: "E-5 (enlisted)" },
        { value: "E-7", label: "E-7 (enlisted)" },
        { value: "O-1", label: "O-1 (officer)" },
        { value: "O-3", label: "O-3 (officer)" },
        { value: "O-5", label: "O-5 (officer)" },
      ],
    },
    {
      id: "yos",
      label: "Years of service",
      kind: "select",
      defaultValue: "6",
      // The columns of the pay table. "Over 6" lasts until 8 years are complete.
      options: BASIC_PAY_COLUMN_YEARS.map((over) => ({ value: String(over), label: over === 0 ? "2 or less" : `Over ${over}` })),
    },
    {
      id: "bah",
      label: "Your monthly BAH from the official DTMO rate lookup ($)",
      kind: "number",
      defaultValue: "0",
      min: 0,
      max: 20_000,
    },
  ],
  compute: (v) => {
    const r = calculateMilitaryCompensation2026({
      payGrade: (v["grade"] ?? "E-5") as MilitaryPayGrade,
      yearsOfService: Number(v["yos"]) + 0.5,
      monthlyBah: num(v, "bah"),
    });
    return [
      { label: "Monthly basic pay (taxable)", value: fmtUsd(r.monthlyBasePay) },
      { label: "Monthly BAS (tax-free)", value: fmtUsd(r.monthlyBasTaxFree) },
      { label: "Monthly BAH you entered (tax-free)", value: fmtUsd(r.monthlyBahTaxFree) },
      { label: "Total monthly compensation", value: fmtUsd(r.totalMonthlyCompensation) },
      { label: "Total annual compensation", value: fmtUsd(r.totalAnnualCompensation), highlight: true },
      { label: "Annual tax-free allowances", value: fmtUsd(r.taxFreeAnnualShare) },
    ];
  },
});
