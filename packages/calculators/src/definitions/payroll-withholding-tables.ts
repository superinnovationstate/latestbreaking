import { calculatePayrollWithholding, type PayFrequency, type W4FilingStatus } from "../../../federal-math/src/payrollWithholding.ts";
import { CURRENT_YEAR, defineCalculator, fmtUsd, MAX_DOLLARS, num, ruleYear, yearField } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "payroll-withholding-tables",
  heading: "Federal Payroll Withholding Calculator (Pub. 15-T)",
  citation: "IRC §§ 3402, 3101; IRS Publication 15-T",
  fields: [
    yearField("Pay year", CURRENT_YEAR),
    {
      id: "payFrequency",
      label: "Pay frequency",
      kind: "select",
      defaultValue: "biweekly",
      options: [
        { value: "weekly", label: "Weekly (52/yr)" },
        { value: "biweekly", label: "Biweekly (26/yr)" },
        { value: "semimonthly", label: "Semimonthly (24/yr)" },
        { value: "monthly", label: "Monthly (12/yr)" },
      ],
    },
    { id: "grossPayPerPeriod", label: "Gross pay per paycheck ($)", kind: "number", defaultValue: "4000", min: 0, max: MAX_DOLLARS },
    { id: "preTaxDeductionsPerPeriod", label: "Pre-tax 401(k)/health per check ($)", kind: "number", defaultValue: "300", min: 0, max: MAX_DOLLARS },
    {
      id: "w4Status",
      label: "Form W-4 filing status",
      kind: "select",
      defaultValue: "single_or_mfs",
      options: [
        { value: "single_or_mfs", label: "Single or Married Filing Separately" },
        { value: "married_filing_jointly", label: "Married Filing Jointly" },
        { value: "head_of_household", label: "Head of Household" },
      ],
    },
    {
      id: "step2",
      label: "W-4 Step 2 box (second job or working spouse)",
      kind: "select",
      defaultValue: "no",
      options: [
        { value: "no", label: "Not checked" },
        { value: "yes", label: "Checked" },
      ],
    },
    { id: "step3", label: "W-4 Step 3 credits, per year ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "step4a", label: "W-4 Step 4(a) other income, per year ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "step4b", label: "W-4 Step 4(b) deductions, per year ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "step4c", label: "W-4 Step 4(c) extra, per check ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
    { id: "ytd", label: "Wages already paid this year ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculatePayrollWithholding({
      year: ruleYear(v),
      payFrequency: (v["payFrequency"] ?? "biweekly") as PayFrequency,
      grossPayPerPeriod: num(v, "grossPayPerPeriod"),
      preTaxDeductionsPerPeriod: num(v, "preTaxDeductionsPerPeriod"),
      w4Status: (v["w4Status"] ?? "single_or_mfs") as W4FilingStatus,
      step2CheckboxChecked: v["step2"] === "yes",
      step3DependentCreditsAnnual: num(v, "step3"),
      step4aOtherIncomeAnnual: num(v, "step4a"),
      step4bDeductionsAnnual: num(v, "step4b"),
      step4cExtraWithholdingPerPeriod: num(v, "step4c"),
      ytdFicaWagesPrior: num(v, "ytd"),
    });
    return [
      { label: "Federal income tax withheld", value: fmtUsd(r.federalIncomeTaxWithholding), highlight: true },
      { label: "Social Security (OASDI 6.2%)", value: fmtUsd(r.socialSecurityTax) },
      { label: "Medicare (1.45%)", value: fmtUsd(r.medicareTax) },
      { label: "Additional Medicare Tax (0.9%)", value: fmtUsd(r.additionalMedicareTax) },
      { label: "Total federal taxes withheld", value: fmtUsd(r.totalTaxesWithheld) },
      { label: "Estimated net paycheck (before state)", value: fmtUsd(r.netPayPerPeriod), highlight: true },
    ];
  },
});
