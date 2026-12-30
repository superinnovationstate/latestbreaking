import { calculateTaxableSocialSecurity, type SsTaxFilingStatus } from "../../../federal-math/src/socialSecurityTaxable.ts";
import { defineCalculator, fmtPct, fmtUsd, MAX_DOLLARS, num } from "./definition.ts";

export const calculator = defineCalculator({
  slug: "social-security-taxable-benefits",
  heading: "Taxable Social Security Benefits Calculator (IRC § 86)",
  citation: "IRC § 86; IRS Publication 915",
  fields: [
    {
      id: "filingStatus",
      label: "Filing status",
      kind: "select",
      defaultValue: "married_filing_jointly",
      options: [
        { value: "single_or_hoh", label: "Single / Head of Household" },
        { value: "married_filing_jointly", label: "Married Filing Jointly" },
        { value: "married_filing_separately_lived_together", label: "Married Filing Separately (lived together)" },
      ],
    },
    { id: "ssBenefits", label: "Annual Social Security benefits ($)", kind: "number", defaultValue: "36000", min: 0, max: MAX_DOLLARS },
    { id: "otherAgi", label: "Other Modified AGI ($)", kind: "number", defaultValue: "50000", min: 0, max: MAX_DOLLARS },
    { id: "exemptInt", label: "Tax-exempt municipal interest ($)", kind: "number", defaultValue: "0", min: 0, max: MAX_DOLLARS },
  ],
  compute: (v) => {
    const r = calculateTaxableSocialSecurity({
      filingStatus: (v["filingStatus"] ?? "married_filing_jointly") as SsTaxFilingStatus,
      annualSocialSecurityBenefits: num(v, "ssBenefits"),
      otherModifiedAgi: num(v, "otherAgi"),
      taxExemptInterest: num(v, "exemptInt"),
    });
    return [
      { label: "Provisional (combined) income", value: fmtUsd(r.provisionalIncome) },
      { label: "IRC § 86 base / 85% thresholds", value: `${fmtUsd(r.baseThreshold)} / ${fmtUsd(r.adjustedBaseThreshold)}` },
      { label: "Taxable Social Security benefits", value: fmtUsd(r.taxableBenefits), highlight: true },
      { label: "Share of benefits taxed", value: fmtPct(r.taxablePercentage, 2) },
    ];
  },
});
