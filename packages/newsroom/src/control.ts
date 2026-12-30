/**
 * The owner's two switches (Owner Law 4): how often the newsroom runs, and whether it publishes. Both change without a
 * deploy. A change is one new object in the newsroom's bucket, and the newest one holds, so the bucket also keeps the
 * history. Every job and the clock (edge/clock) read it when they start.
 *
 *   control/000001.json   the first change, control/000002.json the second
 *
 * NEWSROOM_MODE, a repository variable that only the owner can set, stays the limit. A record can hold the newsroom
 * back and never lift it above that limit, so the key of the bucket alone cannot publish anything. A record that cannot
 * be read stops the run: it never falls back to a default.
 *
 * The clock bundles this file for Cloudflare, so it imports nothing that needs Node.
 */
import { slotOf } from "./clock.ts";

/** From the strictest to the freest. "shadow" writes drafts that stay private, and "live" publishes directly. */
export const MODES = ["off", "shadow", "live"] as const;
export type NewsroomMode = (typeof MODES)[number];

/** Anything but an exact value means shadow, so a typing error can never publish. */
export const modeOf = (value: string | undefined): NewsroomMode => MODES.find((m) => m === value) ?? "shadow";

export const CADENCES = [10, 25, 45, 60] as const;
type Minutes = (typeof CADENCES)[number];
export type Cadence = Minutes | "paused";

/** How often the clock looks. Every cadence is a multiple of it, so each one is kept to the minute. */
export const TICK_MINUTES = 5;

export interface Switches {
  readonly cadence: Cadence;
  readonly mode: NewsroomMode;
}

/** What holds before the first change: every ten minutes (NEWSROOM D5), and NEWSROOM_MODE alone decides. */
const UNTOUCHED: Switches = { cadence: 10, mode: "live" };

export interface ControlRecord extends Switches {
  readonly schemaVersion: 1;
  readonly seq: number;
  readonly atUtc: string;
  /** The GitHub account that made the change, or "local". */
  readonly by: string;
}

/** What a run obeys. A pause is "off" for every purpose, and the record remembers the mode to return to. */
export type InForce = { readonly mode: "off"; readonly cadence: Cadence } | { readonly mode: "shadow" | "live"; readonly cadence: Minutes };

export function inForce(rawLimit: NewsroomMode, record: Switches | null): InForce {
  const limit = modeOf(rawLimit);
  const { cadence, mode: rawAsked } = record ?? UNTOUCHED;
  const asked = modeOf(rawAsked);
  if (cadence !== "paused" && !CADENCES.includes(cadence)) throw new Error(`Invalid cadence: ${String(cadence)}`);
  const mode = MODES[Math.min(MODES.indexOf(limit), MODES.indexOf(asked))]!;
  return cadence === "paused" || mode === "off" ? { mode: "off", cadence } : { mode, cadence };
}

/** True on the first tick of a slot. */
export const startsSlot = (at: Date, cadence: Minutes): boolean => slotOf(at, cadence) !== slotOf(new Date(at.getTime() - TICK_MINUTES * 60_000), cadence);

export const cadenceOf = (word: string): Cadence | null => (word === "paused" ? word : (CADENCES.find((c) => String(c) === word) ?? null));

/** The owner's plan calls the two publishing modes "draft" and "direct". */
const OTHER_WORDS: ReadonlyMap<string, NewsroomMode> = new Map([["draft", "shadow"], ["direct", "live"]]);
export const modeWord = (word: string): NewsroomMode | null => MODES.find((m) => m === word) ?? OTHER_WORDS.get(word) ?? null;

export interface ControlReader {
  readonly get: (key: string) => Promise<Uint8Array | null>;
  /** Keys in ascending order. */
  readonly list: (prefix: string) => Promise<readonly string[]>;
}

const PREFIX = "control/";
const KEY_RE = /^control\/([0-9]{6})\.json$/;
const MAX_SEQ = 999_999;
const FIELDS = "atUtc,by,cadence,mode,schemaVersion,seq";
const keyOf = (seq: number): string => `${PREFIX}${String(seq).padStart(6, "0")}.json`;
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const isRealUtcSeconds = (value: string): boolean => {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().replace(/\.\d+Z$/, "Z") === value;
};

function parseControlRecord(key: string, text: string): ControlRecord {
  const v: unknown = JSON.parse(text);
  if (!isRecord(v) || Object.keys(v).sort().join() !== FIELDS || v["schemaVersion"] !== 1) throw new Error(`${key} has an unknown form`);
  const { seq, atUtc, by } = v;
  const cadence = [...CADENCES, "paused" as const].find((c) => c === v["cadence"]);
  const mode = MODES.find((m) => m === v["mode"]);
  if (cadence === undefined || mode === undefined) throw new Error(`${key} names no valid cadence or mode`);
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ || keyOf(seq) !== key) throw new Error(`${key} holds another number`);
  if (typeof atUtc !== "string" || !isRealUtcSeconds(atUtc) || typeof by !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(by)) throw new Error(`${key} does not say when it was made, or by whom`);
  return { schemaVersion: 1, seq, cadence, mode, atUtc, by };
}

async function newestKey(store: ControlReader): Promise<string | null> {
  const keys = [...(await store.list(PREFIX))].sort();
  const odd = keys.find((key) => !KEY_RE.test(key));
  if (odd !== undefined) throw new Error(`${odd} is not the name of a control record`);
  return keys.at(-1) ?? null;
}

async function readKey(store: ControlReader, key: string): Promise<ControlRecord> {
  const bytes = await store.get(key);
  if (bytes === null) throw new Error(`${key} is listed and cannot be read`);
  return parseControlRecord(key, new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** The newest change, or null when the owner has made none. */
export async function readControl(store: ControlReader): Promise<ControlRecord | null> {
  const key = await newestKey(store);
  return key === null ? null : readKey(store, key);
}

/**
 * Records a change. A switch that is not named keeps its position. When both are named the record before is not read,
 * so the owner can always replace one that is broken.
 */
export async function changeControl(
  store: ControlReader & { readonly createOnly: (key: string, bytes: Uint8Array) => Promise<boolean> },
  change: Partial<Switches>,
  made: { readonly by: string; readonly atUtc: string },
): Promise<ControlRecord> {
  const last = await newestKey(store);
  const seq = last === null ? 1 : Number(KEY_RE.exec(last)![1]) + 1;
  if (seq > MAX_SEQ) throw new Error("Control record sequence limit reached");
  const isWhole = change.cadence !== undefined && change.mode !== undefined;
  const { cadence, mode } = { ...(last === null || isWhole ? UNTOUCHED : await readKey(store, last)), ...change };
  const text = `${JSON.stringify({ schemaVersion: 1, seq, cadence, mode, ...made } satisfies ControlRecord)}\n`;
  const record = parseControlRecord(keyOf(seq), text);
  if (!(await store.createOnly(keyOf(seq), new TextEncoder().encode(text)))) throw new Error("Somebody else changed the switches at the same moment. Look at them, and try again");
  return record;
}

/** One line for logs and the status report. It names no person. */
export const describeSwitches = ({ mode, cadence }: InForce): string => (cadence === "paused" ? "**paused**" : `**${mode}**, every ${cadence} minutes`);
