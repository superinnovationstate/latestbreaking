/**
 * Step 0 pageview log (R3.13 / CRIT-07 / SPEC_AMENDMENT A8).
 *
 * A US pageview counts only for a GET that returned 200 from the US, outside the calculator frames, with
 * no prefetch or prerender purpose, and from a user agent that is not on the hash-pinned bot list.
 * The record shape and its parser live in packages/contracts/src/pvRecord.ts.
 */
import { cohortForPath, dayInAdsenseTzOf } from "../../../packages/contracts/src/cohortPath.ts";
import type { PvEntrySource, PvLogRecord } from "../../../packages/contracts/src/pvRecord.ts";
import botExclusions from "../../../step0/bot-ua-exclusions.json" with { type: "json" };

const EXCLUDED_UA_SUBSTRINGS: readonly string[] = botExclusions.case_insensitive_substrings.map((s) => s.toLowerCase());
const EXCLUDED_SEC_PURPOSE: readonly string[] = botExclusions.excluded_sec_purpose_tokens.map((s) => s.toLowerCase());

export function isExcludedBotOrPrefetch(request: Request): boolean {
  const purpose = `${request.headers.get("Sec-Purpose") ?? ""} ${request.headers.get("Purpose") ?? ""}`.toLowerCase();
  if (EXCLUDED_SEC_PURPOSE.some((token) => purpose.includes(token))) return true;
  const ua = (request.headers.get("User-Agent") ?? "").trim().toLowerCase();
  if (ua === "") return botExclusions.exclude_empty_ua;
  return EXCLUDED_UA_SUBSTRINGS.some((s) => ua.includes(s));
}

const SEARCH_HOST_RE = /(?:^|\.)(?:google|bing|duckduckgo|yahoo|ecosia|startpage|kagi|qwant|baidu|yandex|brave)\.[a-z.]{2,6}$/;
const AI_SEARCH_HOST_RE = /(?:^|\.)(?:perplexity\.ai|chatgpt\.com|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/;
const WEBMAIL_HOST_RE = /^(?:mail|outlook)\.|(?:^|\.)(?:outlook\.live\.com|outlook\.office\.com|mail\.google\.com|mail\.yahoo\.com|proton\.me)$/;
const REDDIT_HOST_RE = /(?:^|\.)(?:reddit\.com|redd\.it)$/;
const HACKER_NEWS_HOSTS: ReadonlySet<string> = new Set(["news.ycombinator.com", "hn.algolia.com"]);
const COMMUNITY_HOST_RE = /(?:^|\.)(?:x\.com|t\.co|twitter\.com|facebook\.com|linkedin\.com|lnkd\.in|bsky\.app|lobste\.rs|stackexchange\.com|bogleheads\.org|mastodon\.social)$/;
const SAFE_PATH_RE = /^\/[A-Za-z0-9/_.-]{0,200}$/;

/** Sorts a visit by where it came from. Only the referrer's host is read, and it is never stored. */
export function classifyEntry(
  request: Request,
  canonicalHost: string,
): { readonly source: PvEntrySource; readonly sameOriginRefPath: string | null } {
  if (new URL(request.url).searchParams.get("src") === "alert") return { source: "email_alert", sameOriginRefPath: null };
  const referrer = request.headers.get("Referer");
  if (!referrer) return { source: "none_direct", sameOriginRefPath: null };
  let from: URL;
  try {
    from = new URL(referrer);
  } catch {
    return { source: "other", sameOriginRefPath: null };
  }
  const host = from.hostname.toLowerCase();
  if (host === canonicalHost) {
    return { source: "internal", sameOriginRefPath: SAFE_PATH_RE.test(from.pathname) ? from.pathname : "/" };
  }
  const source: PvEntrySource = HACKER_NEWS_HOSTS.has(host)
    ? "hacker_news"
    : REDDIT_HOST_RE.test(host)
      ? "reddit"
      : WEBMAIL_HOST_RE.test(host)
        ? "email"
        : SEARCH_HOST_RE.test(host) || AI_SEARCH_HOST_RE.test(host)
          ? "search"
          : COMMUNITY_HOST_RE.test(host)
            ? "other_community"
            : "other";
  return { source, sameOriginRefPath: null };
}

export interface PvLogInput {
  readonly request: Request;
  readonly canonicalHost: string;
  readonly pathname: string;
  readonly country: string;
  readonly status: number;
  readonly adsServed: boolean;
  readonly rdpApplied: boolean;
  readonly now: Date;
}

/** R3.13: a page that a person loaded, wherever they are. */
function isReaderPageview({ request, pathname, status }: PvLogInput): boolean {
  return request.method === "GET" && status === 200 && !pathname.startsWith("/tools/calc/") && !isExcludedBotOrPrefetch(request);
}

/** The columns of the pageview dataset. scripts/weekly-pageviews.ts reads them by these names. */
export const PAGEVIEW_COLUMNS = { path: "blob1", cohort: "blob2", country: "blob3", source: "blob4" } as const;

/** One count, or null for a bot, a prefetch or an error. The page's path is the sampling key. */
export function pageviewDataPoint(input: PvLogInput, record: PvLogRecord): { readonly indexes: readonly string[]; readonly blobs: readonly string[] } | null {
  if (!isReaderPageview(input)) return null;
  return { indexes: [record.path], blobs: [record.path, record.cohort, record.country_bucket, record.entry_source] };
}

export function buildPvLogRecord(input: PvLogInput): PvLogRecord {
  const { request, pathname, country, status } = input;
  const entry = classifyEntry(request, input.canonicalHost);
  return {
    event: "lb_pv",
    v: 2,
    ts_utc: input.now.toISOString(),
    day_in_adsense_tz: dayInAdsenseTzOf(input.now),
    method: request.method === "HEAD" ? "HEAD" : "GET",
    path: pathname,
    cohort: cohortForPath(pathname),
    country_bucket: country === "US" ? "US" : "NON_US",
    status,
    us_pv_eligible: country === "US" && isReaderPageview(input),
    ads_served: input.adsServed,
    rdp_applied: input.rdpApplied,
    entry_source: entry.source,
    same_origin_ref_path: entry.sameOriginRefPath,
  };
}
