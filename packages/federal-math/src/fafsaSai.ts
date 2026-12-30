/**
 * 26. FAFSA Student Aid Index, Formula A (dependent students), and Pell Grant, 2026-27
 * Follows the ED worksheet line by line, including its rounding rule.
 */
import { PELL_2026_27, SAI_FORMULA_A_2026_27 } from "../data/ed2026.ts";
import { HHS_POVERTY_2024, type PovertyRegion } from "../data/hhsPoverty.ts";
import { assertFiniteNonNegative, roundTo } from "./common.ts";
import { povertyGuideline } from "./federalPovertyGuidelines.ts";

export interface FafsaSaiInput {
  readonly familySize: number;
  readonly singleParentHousehold: boolean;
  readonly parentAdjustedGrossIncome: number;
  readonly parentEarnedIncome: number;
  readonly federalIncomeTaxPaid: number;
  readonly parentReportableNetAssets: number;
  readonly studentAdjustedGrossIncome: number;
  readonly region: PovertyRegion;
}

export interface FafsaSaiResult {
  readonly incomeProtectionAllowance: number;
  readonly payrollTaxAllowance: number;
  readonly employmentExpenseAllowance: number;
  readonly parentAdjustedAvailableIncome: number;
  readonly parentContribution: number;
  readonly studentContributionFromIncome: number;
  readonly estimatedSai: number;
  readonly pellBasis: "maximum" | "calculated" | "minimum" | "none";
  readonly estimatedPellGrant: number;
}

/** Worksheet rule: to three decimals, then to the nearest whole number, halves away from zero. Never minus zero. */
function saiRound(value: number): number {
  return roundTo(roundTo(value, 3), 0) + 0;
}

function payrollTaxAllowance(earned: number, filer: "single" | "joint"): number {
  const p = SAI_FORMULA_A_2026_27.value.payroll;
  const { hiThreshold, oasdiCap } = p[filer];
  const hi = Math.min(earned, hiThreshold) * p.hiRate + Math.max(0, earned - hiThreshold) * p.hiHighRate;
  return saiRound(hi) + saiRound(Math.min(earned, oasdiCap) * p.oasdiRate);
}

/** Table A2. */
export function saiIncomeProtectionAllowance(familySize: number): number {
  if (!Number.isInteger(familySize) || familySize < 2 || familySize > 20) {
    throw new RangeError(`Family size must be a whole number from 2 to 20, got ${familySize}`);
  }
  const { incomeProtectionBySize, incomeProtectionPerAdditional } = SAI_FORMULA_A_2026_27.value;
  const inTable = Math.min(6, familySize) as 2 | 3 | 4 | 5 | 6;
  return incomeProtectionBySize[inTable] + (familySize - inTable) * incomeProtectionPerAdditional;
}

/** Table A5. */
export function saiParentContribution(adjustedAvailableIncome: number): number {
  const f = SAI_FORMULA_A_2026_27.value;
  const row = f.parentContribution.find((r) => adjustedAvailableIncome > r.over);
  return row ? saiRound(row.base + (adjustedAvailableIncome - row.over) * row.rate) : f.parentContributionFloor;
}

export function calculateFafsaSai2026(input: FafsaSaiInput): FafsaSaiResult {
  const f = SAI_FORMULA_A_2026_27.value;
  const agi = input.parentAdjustedGrossIncome;
  const earned = input.parentEarnedIncome;
  const studentIncome = input.studentAdjustedGrossIncome;
  assertFiniteNonNegative(agi, "parentAdjustedGrossIncome");
  assertFiniteNonNegative(earned, "parentEarnedIncome");
  assertFiniteNonNegative(input.federalIncomeTaxPaid, "federalIncomeTaxPaid");
  assertFiniteNonNegative(input.parentReportableNetAssets, "parentReportableNetAssets");
  assertFiniteNonNegative(studentIncome, "studentAdjustedGrossIncome");

  const incomeProtectionAllowance = saiIncomeProtectionAllowance(input.familySize);
  const payroll = payrollTaxAllowance(earned, input.singleParentHousehold ? "single" : "joint");
  const employment = Math.min(saiRound(earned * f.employmentAllowanceRate), f.employmentAllowanceCap);
  const availableIncome = agi - input.federalIncomeTaxPaid - payroll - incomeProtectionAllowance - employment;
  const parentAai = saiRound(availableIncome + saiRound(input.parentReportableNetAssets * f.parentAssetRate));
  const parentContribution = saiParentContribution(parentAai);

  const studentAllowances =
    payrollTaxAllowance(studentIncome, "single") + f.studentIncomeProtection + Math.max(0, -parentAai);
  const studentContributionFromIncome = Math.max(0, saiRound((studentIncome - studentAllowances) * f.studentIncomeRate));
  const calculatedSai = Math.max(f.minimumSai, parentContribution + studentContributionFromIncome);

  const pell = PELL_2026_27.value;
  const household = input.singleParentHousehold ? "singleParent" : "notSingleParent";
  const poverty = povertyGuideline(HHS_POVERTY_2024.value, input.region, input.familySize);
  const meetsMaximum = agi > 0 && agi <= saiRound(poverty * pell.maxPellPovertyMultiple[household]);
  const meetsMinimum = agi <= saiRound(poverty * pell.minPellPovertyMultiple[household]);
  const estimatedSai = meetsMaximum ? Math.min(0, calculatedSai) : calculatedSai;

  let pellBasis: FafsaSaiResult["pellBasis"] = "none";
  let estimatedPellGrant = 0;
  const calculatedAward = Math.round((pell.maximum - estimatedSai) / 5) * 5;
  if (estimatedSai <= 0) {
    pellBasis = "maximum";
    estimatedPellGrant = pell.maximum;
  } else if (calculatedAward >= pell.minimum) {
    pellBasis = "calculated";
    estimatedPellGrant = calculatedAward;
  } else if (meetsMinimum && estimatedSai < 2 * pell.maximum) {
    pellBasis = "minimum";
    estimatedPellGrant = pell.minimum;
  }

  return {
    incomeProtectionAllowance,
    payrollTaxAllowance: payroll,
    employmentExpenseAllowance: employment,
    parentAdjustedAvailableIncome: parentAai,
    parentContribution,
    studentContributionFromIncome,
    estimatedSai,
    pellBasis,
    estimatedPellGrant,
  };
}
