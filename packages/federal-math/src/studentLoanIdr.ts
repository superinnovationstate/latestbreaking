/**
 * 25. Federal student loan income-driven repayment (34 CFR § 685.209; 20 U.S.C. § 1087e(q))
 *
 * IBR, PAYE and ICR accept new enrollment only from borrowers with no loans made on or after
 * July 1, 2026. The Repayment Assistance Plan (RAP) has been open since that date.
 */
import { IDR_PLANS_2026, RAP_2026, type IdrPlanType } from "../data/ed2026.ts";
import { HHS_POVERTY_2026, type PovertyRegion } from "../data/hhsPoverty.ts";
import { assertFiniteNonNegative, roundCents } from "./common.ts";
import { povertyGuideline } from "./federalPovertyGuidelines.ts";

export type RepaymentPlan = IdrPlanType | "rap";

export interface StudentLoanIdrInput {
  readonly plan: RepaymentPlan;
  readonly adjustedGrossIncome: number;
  readonly familySize: number;
  readonly region: PovertyRegion;
  /** Dependents claimed under IRC § 152. Used by RAP only. */
  readonly dependents: number;
  readonly totalLoanBalance: number;
  readonly weightedInterestRatePct: number;
}

export interface StudentLoanIdrResult {
  /** RAP takes a percentage of all AGI. The older plans take a share of what is above a poverty allowance. */
  readonly basis:
    | { readonly kind: "agi"; readonly ratePercent: number }
    | { readonly kind: "discretionary"; readonly povertyThreshold: number; readonly annualIncome: number };
  readonly standard10YearMonthlyPayment: number;
  readonly idrMonthlyPayment: number;
}

function standardTenYearPayment(balance: number, annualRatePct: number): number {
  const r = annualRatePct / 100 / 12;
  if (r === 0) return balance / 120;
  const growth = Math.pow(1 + r, 120);
  return (balance * r * growth) / (growth - 1);
}

/** 20 U.S.C. § 1087e(q)(4)(B): the bracket rate applies to all of AGI, not to the slice above it. */
export function rapMonthlyPayment(adjustedGrossIncome: number, dependents: number): { readonly monthly: number; readonly ratePercent: number } {
  const rap = RAP_2026.value;
  const brackets = Math.ceil((adjustedGrossIncome - rap.lowIncomeCeiling) / rap.bracketWidth);
  const ratePercent = Math.min(rap.maximumRatePercent, Math.max(0, brackets));
  const annualBase = ratePercent === 0 ? rap.lowIncomeAnnualBase : (adjustedGrossIncome * ratePercent) / 100;
  const monthly = Math.max(rap.minimumMonthlyPayment, annualBase / 12 - rap.monthlyReductionPerDependent * dependents);
  return { monthly, ratePercent };
}

/** 34 CFR § 685.209(g)(1)(iii) and (g)(2): very small calculated payments are rounded to a fixed amount. */
function adjustSmallPayment(plan: IdrPlanType, calculated: number): number {
  if (plan === "icr_20pct") return calculated === 0 ? 0 : Math.max(5, calculated);
  return calculated < 5 ? 0 : Math.max(10, calculated);
}

export function calculateStudentLoanIdr2026(input: StudentLoanIdrInput): StudentLoanIdrResult {
  assertFiniteNonNegative(input.adjustedGrossIncome, "adjustedGrossIncome");
  assertFiniteNonNegative(input.totalLoanBalance, "totalLoanBalance");
  assertFiniteNonNegative(input.weightedInterestRatePct, "weightedInterestRatePct");
  if (!Number.isInteger(input.dependents) || input.dependents < 0) {
    throw new RangeError(`dependents must be a whole number of zero or more, got ${input.dependents}`);
  }
  const standard = standardTenYearPayment(input.totalLoanBalance, input.weightedInterestRatePct);

  if (input.plan === "rap") {
    const { monthly, ratePercent } = rapMonthlyPayment(input.adjustedGrossIncome, input.dependents);
    return {
      basis: { kind: "agi", ratePercent },
      standard10YearMonthlyPayment: roundCents(standard),
      idrMonthlyPayment: roundCents(Math.min(monthly, input.totalLoanBalance)),
    };
  }

  const plan = IDR_PLANS_2026.value[input.plan];
  const threshold = povertyGuideline(HHS_POVERTY_2026.value, input.region, input.familySize) * plan.povertyMultiple;
  const discretionary = Math.max(0, input.adjustedGrossIncome - threshold);
  const uncapped = (discretionary * plan.share) / 12;
  const calculated = plan.standardCap === "ten_year" ? Math.min(standard, uncapped) : uncapped;
  return {
    basis: { kind: "discretionary", povertyThreshold: roundCents(threshold), annualIncome: roundCents(discretionary) },
    standard10YearMonthlyPayment: roundCents(standard),
    idrMonthlyPayment: roundCents(adjustSmallPayment(input.plan, calculated)),
  };
}
