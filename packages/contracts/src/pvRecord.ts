/**
 * The one edge pageview record (CRIT-07 / R3.13 / T-61). The Worker writes it, telemetry parses it.
 * Zero PII: no IP, user agent, cookie, query string or cross-origin referrer URL is ever stored.
 */
import type { CohortTag } from "./types.ts";

export const PV_ENTRY_SOURCES = [
  "internal",
  "search",
  "hacker_news",
  "reddit",
  "other_community",
  "email",
  "email_alert",
  "none_direct",
  "other",
] as const;

/** R3.13 source-mix categories, derived from the referrer host only. */
export type PvEntrySource = (typeof PV_ENTRY_SOURCES)[number];

export interface PvLogRecord {
  readonly event: "lb_pv";
  readonly v: 2;
  readonly ts_utc: string;
  readonly day_in_adsense_tz: string;
  readonly method: "GET" | "HEAD";
  readonly path: string;
  readonly cohort: CohortTag | "unknown";
  readonly country_bucket: "US" | "NON_US";
  readonly status: number;
  readonly us_pv_eligible: boolean;
  readonly ads_served: boolean;
  readonly rdp_applied: boolean;
  readonly entry_source: PvEntrySource;
  /** Path of a same-origin referrer, else null. */
  readonly same_origin_ref_path: string | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UTC_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const COHORTS: ReadonlySet<string> = new Set(["utility", "news", "neutral", "unknown"]);
const SOURCES: ReadonlySet<string> = new Set(PV_ENTRY_SOURCES);
const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  "event",
  "v",
  "ts_utc",
  "day_in_adsense_tz",
  "method",
  "path",
  "cohort",
  "country_bucket",
  "status",
  "us_pv_eligible",
  "ads_served",
  "rdp_applied",
  "entry_source",
  "same_origin_ref_path",
]);

/** Strict boundary parser. Anything that is not exactly a v2 record returns null. */
export function parsePvLogRecord(input: unknown): PvLogRecord | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  for (const key of Object.keys(r)) {
    if (!ALLOWED_KEYS.has(key)) return null;
  }
  const refPath = r["same_origin_ref_path"];
  const status = r["status"];
  if (
    r["event"] !== "lb_pv" ||
    r["v"] !== 2 ||
    typeof r["ts_utc"] !== "string" ||
    !UTC_TS_RE.test(r["ts_utc"]) ||
    typeof r["day_in_adsense_tz"] !== "string" ||
    !DAY_RE.test(r["day_in_adsense_tz"]) ||
    (r["method"] !== "GET" && r["method"] !== "HEAD") ||
    typeof r["path"] !== "string" ||
    !r["path"].startsWith("/") ||
    typeof r["cohort"] !== "string" ||
    !COHORTS.has(r["cohort"]) ||
    (r["country_bucket"] !== "US" && r["country_bucket"] !== "NON_US") ||
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    typeof r["us_pv_eligible"] !== "boolean" ||
    typeof r["ads_served"] !== "boolean" ||
    typeof r["rdp_applied"] !== "boolean" ||
    typeof r["entry_source"] !== "string" ||
    !SOURCES.has(r["entry_source"]) ||
    (refPath !== null && (typeof refPath !== "string" || !refPath.startsWith("/"))) ||
    (r["entry_source"] === "internal" ? refPath === null : refPath !== null)
  ) {
    return null;
  }
  return input as PvLogRecord;
}
