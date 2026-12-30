/**
 * Wave 1 #10: Social Security Primary Insurance Amount (PIA) & Bend Points (2026)
 * Authority: 42 U.S.C. § 415(a)(1)(A); SSA 2026 Bend Points
 */
import { PIA_BEND_POINTS } from "../data/ssa.ts";
import type { RuleYear } from "../data/source.ts";
import { assertNonNegative, floorDime, roundCents } from "./common.ts";

export interface PiaInput {
  /** The year the worker turns 62, becomes disabled or dies. */
  readonly year: RuleYear;
  /** Average Indexed Monthly Earnings (floored to whole dollar per 42 U.S.C. § 415(b)). */
  readonly aimeUsd: number;
}

export interface PiaResult {
  readonly bendPoint1: number;
  readonly bendPoint2: number;
  readonly tier1Amount: number;
  readonly tier2Amount: number;
  readonly tier3Amount: number;
  /** Official SSA PIA floored to next lower $0.10 per 42 U.S.C. § 415(a)(1)(A). */
  readonly piaMonthlyUsd: number;
  readonly replacementRatePercent: number;
}

export function calculateSocialSecurityPia(input: PiaInput): PiaResult {
  assertNonNegative("aimeUsd", input.aimeUsd);
  const aimeFlooredUsd = Math.floor(input.aimeUsd);
  const bp1 = PIA_BEND_POINTS[input.year].value.first;
  const bp2 = PIA_BEND_POINTS[input.year].value.second;

  const t1Base = Math.min(aimeFlooredUsd, bp1);
  const t2Base = Math.max(0, Math.min(aimeFlooredUsd, bp2) - bp1);
  const t3Base = Math.max(0, aimeFlooredUsd - bp2);

  const tier1Amount = roundCents(t1Base * 0.90);
  const tier2Amount = roundCents(t2Base * 0.32);
  const tier3Amount = roundCents(t3Base * 0.15);
  const piaRaw = roundCents(tier1Amount + tier2Amount + tier3Amount);
  const piaMonthlyUsd = floorDime(piaRaw);
  const replacementRatePercent =
    aimeFlooredUsd > 0 ? roundCents((piaMonthlyUsd / aimeFlooredUsd) * 100) : 0;

  return {
    bendPoint1: bp1,
    bendPoint2: bp2,
    tier1Amount,
    tier2Amount,
    tier3Amount,
    piaMonthlyUsd,
    replacementRatePercent,
  };
}
