/**
 * Sense: which sources to read now, whether an answer is fresh, and which items are new. The network and the parser
 * run in separate jobs (.github/workflows/newsroom-sense.yml), and this module holds the rules both follow.
 */
import { readFeed } from "./adapters/feed.ts";
import type { AdapterResult, CalendarSlot } from "./adapters/found.ts";
import { readHtmlList } from "./adapters/htmlList.ts";
import { readIcs } from "./adapters/ics.ts";
import { readAuctions, readFederalRegister, readFiscalData } from "./adapters/json.ts";
import { hoursBetween } from "./clock.ts";
import { createJson, observationId, readJson, safeKey, type ObjectStore, type Observation } from "./ledger.ts";
import type { SourceEntry } from "./registry.ts";

export function parseSource(source: SourceEntry, bytes: Uint8Array): AdapterResult {
  switch (source.adapter) {
    case "feed":
      return readFeed(bytes, source);
    case "ics":
      return readIcs(bytes);
    case "fr_api":
      return readFederalRegister(bytes, source);
    case "auctions":
      return readAuctions(bytes);
    case "fiscal_data":
      return readFiscalData(bytes, source);
    case "html_list":
      return readHtmlList(bytes, source);
    default: {
      const never: never = source.adapter;
      throw new Error(`Unknown adapter ${String(never)}`);
    }
  }
}

/** Old data is a failure even with HTTP 200. */
export function stalenessProblem(source: Pick<SourceEntry, "id" | "maxAgeHours">, newestUtc: string | null, nowUtc: string): string | null {
  if (newestUtc === null) return `${source.id} gives no date, so its age is unknown`;
  const age = hoursBetween(newestUtc, nowUtc);
  if (!Number.isFinite(age)) return `${source.id} gives an unreadable date, so its age is unknown`;
  return age > source.maxAgeHours ? `${source.id} is stale: its newest entry is ${Math.round(age)} hours old, and the limit is ${source.maxAgeHours}` : null;
}

export interface FetchRecord {
  readonly atUtc: string;
  readonly ok: boolean;
  readonly detail: string;
}

export const CIRCUIT_FAILURES = 3;
export const CIRCUIT_OPEN_HOURS = 6;

export type Permission = { readonly allowed: true } | { readonly allowed: false; readonly reason: "off" | "too_soon" | "daily_limit" | "circuit_open" };

/** `history` is oldest first. After three failures in a row a source rests for six hours, then gets one try. */
export function mayFetch(source: SourceEntry, history: readonly FetchRecord[], nowUtc: string): Permission {
  if (source.mode === "off") return { allowed: false, reason: "off" };
  const last = history.at(-1);
  if (last === undefined) return { allowed: true };
  const elapsed = hoursBetween(last.atUtc, nowUtc);
  const recent = history.slice(-CIRCUIT_FAILURES);
  if (recent.length === CIRCUIT_FAILURES && recent.every((r) => !r.ok) && (!Number.isFinite(elapsed) || elapsed < CIRCUIT_OPEN_HOURS)) return { allowed: false, reason: "circuit_open" };
  if (!Number.isFinite(elapsed) || elapsed * 3_600 < source.limits.minIntervalS) return { allowed: false, reason: "too_soon" };
  const today = history.filter((r) => r.atUtc.slice(0, 10) === nowUtc.slice(0, 10)).length;
  return today >= source.limits.dailyRequests ? { allowed: false, reason: "daily_limit" } : { allowed: true };
}

const day = (utc: string): string => utc.slice(0, 10);

/** Today's and yesterday's requests: enough for every rule above. */
export async function fetchHistory(store: ObjectStore, sourceId: string, nowUtc: string): Promise<readonly FetchRecord[]> {
  const yesterday = new Date(Date.parse(nowUtc) - 86_400_000).toISOString();
  const keys = (await Promise.all([yesterday, nowUtc].map((utc) => store.list(`fetches/${sourceId}/${day(utc)}/`)))).flat();
  return Promise.all(keys.map(async (key) => (await readJson(store, key)) as FetchRecord));
}

export const recordFetch = (store: ObjectStore, sourceId: string, record: FetchRecord): Promise<boolean> => createJson(store, `fetches/${sourceId}/${day(record.atUtc)}/${safeKey(record.atUtc)}.json`, record);

export interface SensedSource {
  readonly sourceId: string;
  readonly problem: string | null;
  readonly observations: readonly Observation[];
  readonly slots: readonly CalendarSlot[];
}

/** Parses one answer. An unreadable or stale source yields a problem and no observations, and others carry on. */
export function senseSource(source: SourceEntry, bytes: Uint8Array, seen: { readonly snapshotKey: string; readonly nowUtc: string }): SensedSource {
  const nothing = { sourceId: source.id, observations: [], slots: [] };
  let result: AdapterResult;
  try {
    result = parseSource(source, bytes);
  } catch (err) {
    return { ...nothing, problem: `${source.id} could not be read: ${err instanceof Error ? err.message : String(err)}` };
  }
  const stale = stalenessProblem(source, result.newestUtc, seen.nowUtc);
  if (stale !== null) return { ...nothing, problem: stale };
  return {
    sourceId: source.id,
    problem: null,
    slots: result.slots,
    observations: result.items.map((item) => ({ id: observationId(source.id, item), sourceId: source.id, firstSeenUtc: seen.nowUtc, ...item, snapshotKey: seen.snapshotKey })),
  };
}
