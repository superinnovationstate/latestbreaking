/**
 * Path classification and the pre-registered neutral-page cohort order (R3.13 / T-61).
 * Shared by the compiler, the edge Worker and telemetry so the three can never disagree.
 */
import type { CohortTag } from "./types.ts";

const COHORT_PAGE_RE = /^\/(tools|news)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `/tools/{slug}` is utility, `/news/{slug}` is news; directories and every other page are neutral. */
export function cohortForPath(pathname: string): CohortTag {
  const m = COHORT_PAGE_RE.exec(pathname);
  if (!m) return "neutral";
  return m[1] === "tools" ? "utility" : "news";
}

export type CohortOrder = "utility_first" | "news_first";

const ADSENSE_TZ_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD in America/Los_Angeles (AdSense GOOGLE_TIME_ZONE). */
export function dayInAdsenseTzOf(date: Date): string {
  return ADSENSE_TZ_DAY.format(date);
}

/** R3.13: neutral pages list the two cohorts in the same positions, with the order alternating by day. */
export function cohortOrderForDay(dayInAdsenseTz: string): CohortOrder {
  const ms = Date.parse(`${dayInAdsenseTz}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid dayInAdsenseTz: ${dayInAdsenseTz}`);
  return Math.floor(ms / 86_400_000) % 2 === 0 ? "utility_first" : "news_first";
}

/** R2 key prefix of the news-first rendering of a neutral page. */
export const NEWS_FIRST_KEY_PREFIX = "_news-first/";
