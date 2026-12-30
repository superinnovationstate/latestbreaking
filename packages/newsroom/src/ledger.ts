/**
 * The newsroom's memory: create-only objects in a private bucket. Nothing is ever changed or deleted here, so a run
 * that crashes, runs twice or overlaps another can only find that its object already exists.
 *
 *   slots/{utc}.json                   which run took a time slot
 *   snapshots/{sha256}                 the bytes a source served
 *   fetches/{source}/{day}/{utc}.json  the outcome of each request, for limits and the circuit breaker
 *   observations/{id}.json             first sight of an item
 *   events/{key}/{n}-{STATE}.json      each step of an event
 */
import { computeRawSha256Hex } from "../../signing/canonical.ts";
import { hoursBetween } from "./clock.ts";

/** Backed by R2 in production (scripts/lib/r2.ts) and by a map in tests. Both make createOnly atomic. */
export interface ObjectStore {
  readonly get: (key: string) => Promise<Uint8Array | null>;
  /** False when the key already exists. It never overwrites. */
  readonly createOnly: (key: string, bytes: Uint8Array) => Promise<boolean>;
  /** Keys in ascending order. Throws rather than cut the list short. */
  readonly list: (prefix: string) => Promise<readonly string[]>;
}

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(value)}\n`);
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

export const createJson = (store: ObjectStore, key: string, value: unknown): Promise<boolean> => store.createOnly(key, encode(value));
export async function readJson(store: ObjectStore, key: string): Promise<unknown> {
  const bytes = await store.get(key);
  return bytes === null ? null : decode(bytes);
}

/** Event keys hold colons and slashes. Object keys do not. */
export const safeKey = (key: string): string => key.replace(/[^A-Za-z0-9._-]/g, (c) => `~${c.charCodeAt(0).toString(16)}`);

/** Two clocks start every slot. The first run to write the object does the work. */
export const claimSlot = (store: ObjectStore, slotUtc: string, run: { readonly clock: string; readonly runId: string; readonly atUtc: string }): Promise<boolean> =>
  createJson(store, `slots/${safeKey(slotUtc)}.json`, run);

export interface Observation {
  readonly id: string;
  readonly sourceId: string;
  readonly externalId: string;
  /** When we first saw it. Agencies stamp items before they are public, so the feed's own time only informs. */
  readonly firstSeenUtc: string;
  readonly claimedUtc: string | null;
  readonly title: string;
  readonly url: string;
  readonly documentType?: string;
  readonly effectiveOn?: string;
  readonly snapshotKey: string;
}

/** The same item from the same source with the same words is one observation, however often it is read. */
export const observationId = (sourceId: string, item: { readonly externalId: string; readonly title: string; readonly url: string }): string =>
  computeRawSha256Hex(JSON.stringify([sourceId, item.externalId, item.title, item.url]));

/** Returns the stored observation, which keeps the time of the first sight. */
export async function observe(store: ObjectStore, seen: Observation): Promise<{ readonly observation: Observation; readonly isNew: boolean }> {
  const key = `observations/${seen.id}.json`;
  if (await createJson(store, key, seen)) return { observation: seen, isNew: true };
  const before = (await readJson(store, key)) as Observation | null;
  if (before === null) throw new Error(`${key} exists and cannot be read`);
  return { observation: before, isNew: false };
}

// The states of an event.

const NEXT = {
  OBSERVED: ["DECIDED"],
  DECIDED: ["PACKED", "DROPPED", "HELD"],
  PACKED: ["DRAFTED", "HELD"],
  DRAFTED: ["CHECKED", "HELD"],
  CHECKED: ["DRAFTED", "READY", "HELD"],
  READY: ["LIVE", "HELD"],
  LIVE: ["REVISED", "CORRECTED", "RETRACTED"],
  REVISED: ["REVISED", "CORRECTED", "RETRACTED"],
  CORRECTED: ["REVISED", "CORRECTED", "RETRACTED"],
  // A hold ends by itself after 72 hours, or with a new decision before that.
  HELD: ["DECIDED", "PACKED", "DROPPED"],
  DROPPED: [],
  RETRACTED: [],
  DEAD_LETTER: [],
} as const satisfies Readonly<Record<string, readonly string[]>>;
export type EventState = keyof typeof NEXT;

export const HOLD_HOURS = 72;
export const MAX_ATTEMPTS = 3;

export interface EventStep {
  readonly n: number;
  readonly state: EventState;
  readonly atUtc: string;
  readonly reason: string;
  /** Failed attempts at the step after this one. */
  readonly attempts: number;
  readonly detail?: unknown;
}

const isState = (value: string): value is EventState => Object.hasOwn(NEXT, value);

export async function eventSteps(store: ObjectStore, eventKey: string): Promise<readonly EventStep[]> {
  const keys = await store.list(`events/${safeKey(eventKey)}/`);
  const steps = await Promise.all(keys.map(async (key) => (await readJson(store, key)) as EventStep));
  return steps.toSorted((a, b) => a.n - b.n);
}

/**
 * Adds the next step. Two runs that try at once write the same object name, so one of them loses and gets null.
 * It must then stop, because the other run has the event.
 */
export async function advance(store: ObjectStore, eventKey: string, to: Exclude<EventState, "DEAD_LETTER">, step: { readonly atUtc: string; readonly reason: string; readonly detail?: unknown }): Promise<EventStep | null> {
  const last = (await eventSteps(store, eventKey)).at(-1);
  const allowed: readonly string[] = last === undefined ? ["OBSERVED"] : NEXT[last.state];
  if (!allowed.includes(to)) throw new Error(`${eventKey} cannot go from ${last?.state ?? "nothing"} to ${to}`);
  const next: EventStep = { n: (last?.n ?? 0) + 1, state: to, attempts: 0, ...step };
  return (await append(store, eventKey, next)) ? next : null;
}

/** Steps are numbered, and the state is inside the object: two different next states still collide on one name. */
const append = (store: ObjectStore, eventKey: string, step: EventStep): Promise<boolean> => createJson(store, `events/${safeKey(eventKey)}/${String(step.n).padStart(4, "0")}.json`, step);

/** Records a failed attempt. The third one ends the event, and the status report names it. */
export async function recordFailure(store: ObjectStore, eventKey: string, failure: { readonly atUtc: string; readonly reason: string }): Promise<EventStep | null> {
  const last = (await eventSteps(store, eventKey)).at(-1);
  if (!last || !isState(last.state)) throw new Error(`${eventKey} has not been observed`);
  if (NEXT[last.state].length === 0) throw new Error(`${eventKey} has ended as ${last.state}`);
  const attempts = last.attempts + 1;
  const next: EventStep = { ...last, ...failure, n: last.n + 1, attempts, state: attempts >= MAX_ATTEMPTS ? "DEAD_LETTER" : last.state };
  return (await append(store, eventKey, next)) ? next : null;
}

/** Held items end on their own, so no pile builds up. */
export const holdHasExpired = (step: EventStep, nowUtc: string): boolean => step.state === "HELD" && hoursBetween(step.atUtc, nowUtc) >= HOLD_HOURS;
