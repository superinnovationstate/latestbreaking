/**
 * Wave 1 #13: Medicare Part B & Part D IRMAA Brackets (2026)
 * Authority: 42 U.S.C. § 1395r(i), § 1395w-113(a)(7); CMS 2026 Medicare Parts A & B Premiums Notice
 */
import { IRMAA, MEDICARE_PART_B } from "../data/cms.ts";
import type { RuleYear } from "../data/source.ts";
import { assertNonNegative, roundCents, unreachable } from "./common.ts";

export type IrmaaFilingStatus = "single" | "married_filing_jointly" | "married_filing_separately_lived_together";

export interface IrmaaTier {
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6;
  readonly maxInclusive: number;
  readonly partBSurchargeMonthly: number;
  readonly partDSurchargeMonthly: number;
}

export interface MedicareIrmaaInput {
  readonly year: RuleYear;
  readonly filingStatus: IrmaaFilingStatus;
  /** Modified Adjusted Gross Income from two years before the premium year. */
  readonly lookbackMagiUsd: number;
}

export interface MedicareIrmaaResult {
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6;
  readonly partBIrmaaMonthly: number;
  readonly partBTotalMonthly: number;
  readonly partDIrmaaMonthly: number;
  readonly totalAnnualPartBAndIrmaaUsd: number;
  readonly nextCliffMagiUsd: number | null;
}

type TierNumber = IrmaaTier["tier"];

/** `tops` holds the highest income of every tier except the last two. The last starts at `topTierFloor`. */
function buildTiers(year: RuleYear, tops: readonly number[], numbers: readonly TierNumber[], topTierFloor: number): readonly IrmaaTier[] {
  const ends = [...tops, topTierFloor - 0.01, Number.POSITIVE_INFINITY];
  return numbers.map((tier, i) => {
    const { partB, partD } = IRMAA[year].value.surcharges[tier - 1]!;
    return { tier, maxInclusive: ends[i]!, partBSurchargeMonthly: partB, partDSurchargeMonthly: partD };
  });
}

export function irmaaTiers(year: RuleYear, status: IrmaaFilingStatus): readonly IrmaaTier[] {
  const { singleTops, jointTops, topTierFloor } = IRMAA[year].value;
  switch (status) {
    case "single":
      return buildTiers(year, singleTops, [1, 2, 3, 4, 5, 6], topTierFloor.single);
    case "married_filing_jointly":
      return buildTiers(year, jointTops, [1, 2, 3, 4, 5, 6], topTierFloor.joint);
    case "married_filing_separately_lived_together":
      return buildTiers(year, [singleTops[0]], [1, 5, 6], topTierFloor.separate);
    default:
      return unreachable(status);
  }
}

export function calculateMedicareIrmaa(input: MedicareIrmaaInput): MedicareIrmaaResult {
  const { year, filingStatus, lookbackMagiUsd } = input;
  assertNonNegative("lookbackMagiUsd", lookbackMagiUsd);
  const matched = irmaaTiers(year, filingStatus).find((t) => lookbackMagiUsd <= t.maxInclusive)!;
  const partBTotalMonthly = roundCents(MEDICARE_PART_B[year].value.standardMonthlyPremium + matched.partBSurchargeMonthly);
  return {
    tier: matched.tier,
    partBIrmaaMonthly: matched.partBSurchargeMonthly,
    partBTotalMonthly,
    partDIrmaaMonthly: matched.partDSurchargeMonthly,
    totalAnnualPartBAndIrmaaUsd: roundCents((partBTotalMonthly + matched.partDSurchargeMonthly) * 12),
    nextCliffMagiUsd: Number.isFinite(matched.maxInclusive) ? Math.floor(matched.maxInclusive) + 1 : null,
  };
}
