/**
 * 28. General Schedule locality pay (5 U.S.C. §§ 5332, 5304, 5504(b))
 */
import { EXECUTIVE_LEVEL_IV_2026, GS_BASE_PAY_2026, GS_LOCALITY_2026 } from "../data/opm2026.ts";
import { roundCents, roundTo } from "./common.ts";

export type OpmLocalityArea =
  | "rest_of_us"
  | "washington_dc"
  | "san_francisco"
  | "new_york"
  | "los_angeles"
  | "seattle"
  | "boston"
  | "chicago"
  | "houston"
  | "denver";

export interface GsLocalityPayInput {
  readonly grade: number;
  readonly step: number;
  readonly locality: OpmLocalityArea;
}

export interface GsLocalityPayResult {
  readonly baseSalary: number;
  readonly localityPct: number;
  readonly annualSalary: number;
  readonly cappedAtExIv: boolean;
  readonly hourlyRate: number;
}

export function calculateGsLocalityPay2026(input: GsLocalityPayInput): GsLocalityPayResult {
  const baseSalary = GS_BASE_PAY_2026.value[input.grade - 1]?.[input.step - 1];
  if (baseSalary === undefined) {
    throw new RangeError(`Grade must be 1-15 and step 1-10, got GS-${input.grade} step ${input.step}`);
  }
  const locality = GS_LOCALITY_2026.value[input.locality];
  if (!locality) throw new RangeError(`Unknown locality pay area: ${input.locality}`);

  const uncappedAnnualSalary = roundTo(baseSalary * (1 + locality.pct / 100), 0);
  const cap = EXECUTIVE_LEVEL_IV_2026.value;
  const annualSalary = Math.min(uncappedAnnualSalary, cap);
  return {
    baseSalary,
    localityPct: locality.pct,
    annualSalary,
    cappedAtExIv: uncappedAnnualSalary > cap,
    // 5 U.S.C. § 5504(b): annual rate divided by 2,087 hours, rounded to the nearest cent.
    hourlyRate: roundCents(annualSalary / 2_087),
  };
}
