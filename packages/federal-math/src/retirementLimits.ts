/**
 * Wave 1 #6: 401(k), IRA & HSA Contribution Limits
 * Authority: IRC §§ 402(g), 414(v), 219(b), 408A(c), 223(b); IRS Notice 2026-66 and Rev. Proc. 2026-24 (2027)
 */
import { HSA_LIMITS, RETIREMENT_LIMITS } from "../data/irs.ts";
import type { RuleYear } from "../data/source.ts";
import { assertNonNegative, type FilingStatus } from "./common.ts";

export interface RetirementLimitsInput {
  readonly year: RuleYear;
  readonly ageAtYearEnd: number;
  readonly filingStatus: FilingStatus;
  readonly modifiedAgi: number;
  readonly hsaCoverage: "none" | "self_only" | "family";
}

export interface RetirementLimitsResult {
  readonly elective401kTotal: number;
  readonly iraTotal: number;
  readonly rothIraAllowedLimit: number;
  readonly hsaTotal: number;
  readonly combinedTaxAdvantagedMax: number;
}

/** Publication 590-A, Worksheet 2-2: the reduced amount is rounded up to $10 and is at least $200. */
function reducedRothLimit(limit: number, modifiedAgi: number, range: { readonly start: number; readonly end: number }): number {
  if (modifiedAgi >= range.end) return 0;
  const share = Math.min(1, (range.end - modifiedAgi) / (range.end - range.start));
  return Math.max(200, Math.ceil((limit * share) / 10) * 10);
}

export function calculateRetirementLimits(input: RetirementLimitsInput): RetirementLimitsResult {
  const { year, ageAtYearEnd: age, hsaCoverage } = input;
  assertNonNegative("modifiedAgi", input.modifiedAgi);
  const limits = RETIREMENT_LIMITS[year].value;
  const hsa = HSA_LIMITS[year].value;

  const catchUp = age >= 60 && age <= 63 ? limits.catchUp60To63 : age >= 50 ? limits.catchUp50 : 0;
  const elective401kTotal = limits.deferral + catchUp;
  const iraTotal = limits.ira + (age >= 50 ? limits.iraCatchUp50 : 0);
  const hsaTotal = hsaCoverage === "none" ? 0 : (hsaCoverage === "family" ? hsa.family : hsa.selfOnly) + (age >= 55 ? hsa.catchUp55 : 0);
  return {
    elective401kTotal,
    iraTotal,
    rothIraAllowedLimit: reducedRothLimit(iraTotal, input.modifiedAgi, limits.rothPhaseout[input.filingStatus]),
    hsaTotal,
    combinedTaxAdvantagedMax: elective401kTotal + iraTotal + hsaTotal,
  };
}
