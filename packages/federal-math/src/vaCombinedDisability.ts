/**
 * Wave 1 #14: VA Combined Disability Rating & Bilateral Factor
 * Authority: 38 CFR § 4.25 (Combined Ratings Table) & 38 CFR § 4.26 (Bilateral Factor)
 */

export type ExtremitySide = "none" | "left_arm" | "right_arm" | "left_leg" | "right_leg";

export interface VaDisabilityItem {
  /** Rating in 10% increments (0..100). */
  readonly ratingPercent: number;
  readonly side: ExtremitySide;
}

export interface BilateralFactor {
  /** The paired ratings combined, the tenth of that value which is added, and the whole number used from then on. */
  readonly base: number;
  readonly bonus: number;
  readonly value: number;
}

export interface VaCombinedDisabilityResult {
  /** Null when no pair is rated, or when leaving the factor out gives a higher value (§ 4.26(d)). */
  readonly bilateral: BilateralFactor | null;
  readonly rawCombinedPercent: number;
  /** Rounded to the nearest 10%; a value ending in 5 rounds up (§ 4.25(a)). */
  readonly finalVaRatingPercent: number;
}

/** § 4.25: the most severe rating first, with each step rounded to a whole number. */
function combineRatings(ratings: readonly number[]): number {
  return ratings.toSorted((a, b) => b - a).reduce((combined, r) => Math.round(combined + ((100 - combined) * r) / 100), 0);
}

const PAIRS: readonly (readonly [ExtremitySide, ExtremitySide])[] = [
  ["left_arm", "right_arm"],
  ["left_leg", "right_leg"],
];

export function calculateVaCombinedDisability(items: readonly VaDisabilityItem[]): VaCombinedDisabilityResult {
  for (const { ratingPercent } of items) {
    if (!Number.isInteger(ratingPercent / 10) || ratingPercent < 0 || ratingPercent > 100) {
      throw new RangeError(`VA disability rating must be a multiple of 10 between 0 and 100, got ${ratingPercent}`);
    }
  }
  const rated = items.filter((i) => i.ratingPercent !== 0);
  const pairedSides = PAIRS.filter((pair) => pair.every((side) => rated.some((i) => i.side === side))).flat();
  const paired = rated.filter((i) => pairedSides.includes(i.side)).map((i) => i.ratingPercent);
  const others = rated.filter((i) => !pairedSides.includes(i.side)).map((i) => i.ratingPercent);

  const plain = combineRatings([...paired, ...others]);
  let bilateral: BilateralFactor | null = null;
  let rawCombinedPercent = plain;
  if (paired.length !== 0) {
    // § 4.26: a tenth of the paired value is added, not combined, and the sum then counts as one disability.
    const base = combineRatings(paired);
    const bonus = base / 10;
    const value = Math.min(100, Math.round(base + bonus));
    const withFactor = combineRatings([value, ...others]);
    // § 4.26(d). With one pair this is the whole rule. With more paired ratings, leaving out only some of
    // them could do better still, and that is not tried.
    if (withFactor >= plain) {
      bilateral = { base, bonus, value };
      rawCombinedPercent = withFactor;
    }
  }
  return { bilateral, rawCombinedPercent, finalVaRatingPercent: Math.round(rawCombinedPercent / 10) * 10 };
}
