/**
 * 29. Military basic pay, BAS and BAH (37 U.S.C. §§ 203, 402, 403)
 *
 * Basic pay comes from Schedule 8 of the 2026 pay executive order. BAH varies by ZIP code, grade and
 * dependents, so the reader enters the exact rate from the DTMO lookup; this module never estimates it.
 */
import { BAS_MONTHLY_2026, BASIC_PAY_COLUMN_YEARS, MONTHLY_BASIC_PAY_2026 } from "../data/dod2026.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";

export type MilitaryPayGrade = "E-3" | "E-5" | "E-7" | "O-1" | "O-3" | "O-5";

export interface MilitaryCompensationInput {
  readonly payGrade: MilitaryPayGrade;
  readonly yearsOfService: number;
  /** Monthly BAH in dollars, from the official DTMO rate lookup. */
  readonly monthlyBah: number;
}

export interface MilitaryCompensationResult {
  readonly monthlyBasePay: number;
  readonly monthlyBasTaxFree: number;
  readonly monthlyBahTaxFree: number;
  readonly totalMonthlyCompensation: number;
  readonly totalAnnualCompensation: number;
  readonly taxFreeAnnualShare: number;
}

export function monthlyBasicPay2026(payGrade: MilitaryPayGrade, yearsOfService: number): number {
  assertFiniteNonNegative(yearsOfService, "yearsOfService");
  if (yearsOfService > 40) throw new RangeError("yearsOfService must be 40 or less");
  const row = MONTHLY_BASIC_PAY_2026.value[payGrade];
  // Columns read "Over 2", "Over 3" and so on: exactly 2 years is still paid at "2 or less".
  let column = 0;
  for (const [i, over] of BASIC_PAY_COLUMN_YEARS.entries()) {
    if (yearsOfService > over) column = i;
  }
  return row[column]!;
}

export function calculateMilitaryCompensation2026(input: MilitaryCompensationInput): MilitaryCompensationResult {
  assertFiniteNonNegative(input.monthlyBah, "monthlyBah");
  const monthlyBasePay = monthlyBasicPay2026(input.payGrade, input.yearsOfService);
  const bas = BAS_MONTHLY_2026.value;
  const monthlyBasTaxFree = input.payGrade.startsWith("O-") ? bas.officer : bas.enlisted;
  const monthlyBahTaxFree = roundCents(input.monthlyBah);
  const totalMonthlyCompensation = roundCents(monthlyBasePay + monthlyBasTaxFree + monthlyBahTaxFree);
  return {
    monthlyBasePay,
    monthlyBasTaxFree,
    monthlyBahTaxFree,
    totalMonthlyCompensation,
    totalAnnualCompensation: roundCents(totalMonthlyCompensation * 12),
    taxFreeAnnualShare: roundCents((monthlyBasTaxFree + monthlyBahTaxFree) * 12),
  };
}
