/**
 * Shared statutory types and exact rounding helpers for @latestbreaking/us-federal-math.
 * Zero runtime dependencies; works identically in Node.js and sandboxed browser calculators.
 */

export type FilingStatus = "single" | "married_filing_jointly" | "married_filing_separately" | "head_of_household";

/**
 * Rounds to the nearest unit in the last decimal place, halves away from zero. The tiny nudge is for halves
 * such as 1.005, which binary numbers hold as slightly less.
 */
export function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`Non-finite numeric value: ${value}`);
  const scale = 10 ** decimals;
  return Math.sign(value) * (Math.round((Math.abs(value) + 1e-9) * scale) / scale);
}

export const roundCents = (value: number): number => roundTo(value, 2);

/** Floors down to next lower dime ($0.10) per 42 U.S.C. § 415(a)(1)(A) (SSA PIA rule). */
export function floorDime(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`Non-finite numeric value: ${value}`);
  return Math.floor(value * 10 + 1e-9) / 10;
}

export function assertNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number, got ${value}`);
  }
}

export function assertFiniteNonNegative(value: number, name: string): void {
  assertNonNegative(name, value);
}

/** Exhaustiveness guard. This package is dependency-free, so it does not import packages/contracts. */
export function unreachable(value: never): never {
  throw new RangeError(`Unhandled variant: ${String(value)}`);
}
