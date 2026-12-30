/**
 * Money is reserved before it is spent (SPEC_AMENDMENT_2026-12-24-NEWSROOM D3). A grant for one event is a create-only
 * object, so two runs can never take the same one, and a crashed run leaves its grant used. Inside the event every
 * call reserves its worst case first. Nothing is ever paid back, so the caps hold even when an answer is lost.
 */
import { createJson, type ObjectStore } from "./ledger.ts";

/** Millionths of a dollar, so that every sum is exact. */
export const EVENT_CAP_MICROS = 750_000;
export const DAY_CAP_MICROS = 3_000_000;
const GRANTS_PER_DAY = Math.floor(DAY_CAP_MICROS / EVENT_CAP_MICROS);

export interface Grant {
  readonly day: string;
  readonly n: number;
  readonly eventKey: string;
  readonly atUtc: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value: string): string {
  const day = value.slice(0, 10);
  if (!DAY_RE.test(day)) throw new RangeError(`Budget day is not YYYY-MM-DD: '${value}'`);
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new RangeError(`Budget day is not a real calendar date: '${value}'`);
  }
  return day;
}

/** Takes one of the day's grants, or null when the day is spent. */
export async function grantEvent(store: ObjectStore, eventKey: string, atUtc: string): Promise<Grant | null> {
  const day = validDay(atUtc);
  for (let n = 1; n <= GRANTS_PER_DAY; n++) {
    const grant: Grant = { day, n, eventKey, atUtc };
    if (await createJson(store, `budget/${day}/${n}.json`, grant)) return grant;
  }
  return null;
}

/** What a day's grants allow at most. The real cost is lower. */
export const reservedOn = async (store: ObjectStore, day: string): Promise<number> => (await store.list(`budget/${validDay(day)}/`)).length * EVENT_CAP_MICROS;

/** Dollars for a million tokens, which is also millionths of a dollar for one. */
export interface Price {
  readonly input: number;
  readonly output: number;
}

export class BudgetExceeded extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "BudgetExceeded";
  }
}

export interface Meter {
  /** Throws before the call that could pass the cap. A token is at least one byte, so bytes bound the input. */
  readonly reserve: (price: Price, inputBytes: number, maxOutputTokens: number) => void;
  readonly reservedMicros: () => number;
}

export function createMeter(capMicros = EVENT_CAP_MICROS): Meter {
  if (!Number.isFinite(capMicros) || capMicros < 0) throw new RangeError(`Budget cap must be a finite non-negative integer, got ${capMicros}`);
  let reserved = 0;
  return {
    reserve(price, inputBytes, maxOutputTokens) {
      if (
        !Number.isFinite(price.input) ||
        price.input < 0 ||
        !Number.isFinite(price.output) ||
        price.output < 0 ||
        !Number.isFinite(inputBytes) ||
        inputBytes < 0 ||
        !Number.isFinite(maxOutputTokens) ||
        maxOutputTokens < 0
      ) {
        throw new BudgetExceeded("Budget reservation requires finite non-negative price and token bounds");
      }
      const worst = Math.ceil(price.input * inputBytes + price.output * maxOutputTokens);
      if (!Number.isFinite(worst) || worst < 0) throw new BudgetExceeded("Budget reservation overflowed");
      if (reserved + worst > capMicros) throw new BudgetExceeded(`This call could cost ${worst} millionths of a dollar, and ${capMicros - reserved} are left for the event`);
      reserved += worst;
    },
    reservedMicros: () => reserved,
  };
}
