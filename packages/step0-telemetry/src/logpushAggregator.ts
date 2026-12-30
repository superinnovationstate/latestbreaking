/**
 * Turns the Worker's `lb_pv` log lines (R2 WORM, Workers Logpush NDJSON) into daily per-cohort counts
 * (R3.13 / CRIT-07). Lines are the bare record or a Workers trace event that wraps it in Logs[].Message[].
 */
import { cohortForPath, dayInAdsenseTzOf } from "../../contracts/src/cohortPath.ts";
import { parsePvLogRecord, type PvEntrySource, type PvLogRecord } from "../../contracts/src/pvRecord.ts";
import { parseDayInAdsenseTz, type DayInAdsenseTz } from "../../contracts/src/types.ts";
import type { CohortDayCounts, LogpushAggregate } from "./types.ts";

interface MutableCohortCounts {
  usPvs: number;
  adsServedUsPvs: number;
  entries: number;
  internalPvs: number;
  sourceMix: Partial<Record<PvEntrySource, number>>;
}

const emptyCohort = (): MutableCohortCounts => ({ usPvs: 0, adsServedUsPvs: 0, entries: 0, internalPvs: 0, sourceMix: {} });

interface CandidateEnvelope {
  readonly values: readonly unknown[];
  readonly dedupKey: string | null;
  readonly malformedEnvelope: boolean;
}

/** Extracts candidate log messages and a replay-deduplication key from a bare line or Workers trace envelope. */
function candidateRecords(line: unknown, rawLine: string): CandidateEnvelope {
  if (typeof line !== "object" || line === null) return { values: [line], dedupKey: null, malformedEnvelope: false };
  const obj = line as Record<string, unknown>;
  const logs = obj["Logs"];
  if (!Array.isArray(logs)) return { values: [line], dedupKey: null, malformedEnvelope: false };

  const eventTs = obj["EventTimestampMs"];
  if (eventTs !== undefined && (typeof eventTs !== "number" || !Number.isSafeInteger(eventTs) || eventTs < 0)) {
    return { values: [], dedupKey: null, malformedEnvelope: true };
  }

  const eventObj = typeof obj["Event"] === "object" && obj["Event"] !== null ? (obj["Event"] as Record<string, unknown>) : null;
  const rawRayId = obj["RayID"] ?? eventObj?.["RayID"];
  if (rawRayId !== undefined && (typeof rawRayId !== "string" || rawRayId.trim() === "")) {
    return { values: [], dedupKey: null, malformedEnvelope: true };
  }

  const dedupKey =
    typeof rawRayId === "string"
      ? `ray:${rawRayId}`
      : typeof eventTs === "number"
        ? `ts:${eventTs}:${rawLine.trim()}`
        : null;

  const values = logs.flatMap((log: unknown) => {
    const message = typeof log === "object" && log !== null ? (log as { readonly Message?: unknown }).Message : undefined;
    return Array.isArray(message) ? (message as readonly unknown[]) : [message];
  });
  return { values, dedupKey, malformedEnvelope: false };
}

type Candidate =
  | { readonly kind: "record"; readonly record: PvLogRecord; readonly day: DayInAdsenseTz }
  | { readonly kind: "other_event" }
  | { readonly kind: "rejected" };

function readCandidate(value: unknown): Candidate {
  let parsed = value;
  if (typeof value === "string") {
    // Other console output shares the log stream. Only text that names our event has to parse.
    if (!value.includes("lb_pv")) return { kind: "other_event" };
    try {
      parsed = JSON.parse(value);
    } catch {
      return { kind: "rejected" };
    }
  }
  if (typeof parsed !== "object" || parsed === null || (parsed as { readonly event?: unknown }).event !== "lb_pv") {
    return { kind: "other_event" };
  }
  const record = parsePvLogRecord(parsed);
  if (!record || Number.isNaN(Date.parse(record.ts_utc))) return { kind: "rejected" };
  // The day and the cohort are derived again, so a wrong writer cannot move a pageview.
  if (record.day_in_adsense_tz !== dayInAdsenseTzOf(new Date(record.ts_utc)) || record.cohort !== cohortForPath(record.path)) {
    return { kind: "rejected" };
  }
  return { kind: "record", record, day: parseDayInAdsenseTz(record.day_in_adsense_tz) };
}

export function aggregateLogpushNdjson(ndjsonChunks: readonly string[]): LogpushAggregate {
  const days = new Map<
    DayInAdsenseTz,
    { utility: MutableCohortCounts; news: MutableCohortCounts; neutralUsPvs: number; excludedEvents: number; byPathUsPvs: Map<string, number> }
  >();
  const seenTraceKeys = new Set<string>();
  let rejectedLines = 0;
  let deduplicatedEvents = 0;

  for (const chunk of ndjsonChunks) {
    for (const rawLine of chunk.split(/\r?\n/)) {
      if (rawLine.trim() === "") continue;
      let line: unknown;
      try {
        line = JSON.parse(rawLine);
      } catch {
        rejectedLines++;
        continue;
      }
      const envelope = candidateRecords(line, rawLine);
      if (envelope.malformedEnvelope) {
        rejectedLines++;
        continue;
      }
      if (envelope.dedupKey !== null) {
        if (seenTraceKeys.has(envelope.dedupKey)) {
          deduplicatedEvents++;
          continue;
        }
        seenTraceKeys.add(envelope.dedupKey);
      }
      for (const candidate of envelope.values.map(readCandidate)) {
        if (candidate.kind === "other_event") continue;
        if (candidate.kind === "rejected") {
          rejectedLines++;
          continue;
        }
        const { record, day } = candidate;
        let bucket = days.get(day);
        if (!bucket) {
          bucket = { utility: emptyCohort(), news: emptyCohort(), neutralUsPvs: 0, excludedEvents: 0, byPathUsPvs: new Map() };
          days.set(day, bucket);
        }
        // Checked again here, so a bot, HEAD, prefetch, calc iframe or non-200 can never inflate the denominator.
        if (!record.us_pv_eligible || record.country_bucket !== "US" || record.status !== 200 || record.method !== "GET" || record.path.startsWith("/tools/calc/")) {
          bucket.excludedEvents++;
          continue;
        }
        bucket.byPathUsPvs.set(record.path, (bucket.byPathUsPvs.get(record.path) ?? 0) + 1);
        if (record.cohort !== "utility" && record.cohort !== "news") {
          bucket.neutralUsPvs++;
          continue;
        }
        const counts = bucket[record.cohort];
        counts.usPvs++;
        if (record.ads_served) counts.adsServedUsPvs++;
        // R3.13: an entry has no same-origin referrer, or one that is a neutral page.
        if (record.same_origin_ref_path !== null && cohortForPath(record.same_origin_ref_path) !== "neutral") counts.internalPvs++;
        else counts.entries++;
        if (record.entry_source !== "internal") {
          counts.sourceMix[record.entry_source] = (counts.sourceMix[record.entry_source] ?? 0) + 1;
        }
      }
    }
  }

  return {
    rejectedLines,
    deduplicatedEvents,
    days: [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dayInAdsenseTz, b]) => ({ dayInAdsenseTz, ...b, byPathUsPvs: Object.fromEntries(b.byPathUsPvs) })),
  };
}

/** Pages per session (R3.13, recorded and not gating): (entries + pageviews from a cohort page) / entries. */
export function pagesPerSession(counts: readonly CohortDayCounts[]): number | null {
  const entries = counts.reduce((sum, c) => sum + c.entries, 0);
  const internal = counts.reduce((sum, c) => sum + c.internalPvs, 0);
  return entries > 0 ? (entries + internal) / entries : null;
}
