/**
 * Step 0 Daily Telemetry & AdSense API v2 Reconciliation Contracts (SPEC_AMENDMENT A8 / T-61 / CRIT-07 / HIGH-08)
 */
import type { PvEntrySource } from "../../contracts/src/pvRecord.ts";
import type { DayInAdsenseTz } from "../../contracts/src/types.ts";
import type { MonthlyIvtReconciliation, Step0GateDecision } from "../../step0-gate/src/index.ts";

export interface AdSenseReportHeader {
  readonly name: string;
  readonly type: string;
  readonly currencyCode?: string;
}

export interface AdSenseReportRow {
  readonly cells: readonly { readonly value?: string }[];
}

/**
 * Exact Google AdSense Management API v2 `accounts.reports.generate` JSON shape.
 * MUST be queried with `reportingTimeZone=GOOGLE_TIME_ZONE` (America/Los_Angeles) and joined
 * strictly on immutable `CUSTOM_CHANNEL_ID` and `AD_UNIT_ID` (HIGH-08).
 */
export interface AdSenseReportResponse {
  /** Written by the puller from its own request; Google does not echo it. A report without it is refused. */
  readonly reportingTimeZone?: string;
  readonly headers: readonly AdSenseReportHeader[];
  readonly rows?: readonly AdSenseReportRow[];
}

export interface Step0ChannelConfig {
  /** Immutable AdSense CUSTOM_CHANNEL_ID for Utility cohort (`step0_tools`). */
  readonly toolsChannelId: string;
  /** Immutable AdSense CUSTOM_CHANNEL_ID for News cohort (`step0_news`). */
  readonly newsChannelId: string;
  /** Exact set of `_u` AD_UNIT_IDs permitted exclusively on `toolsChannelId`. */
  readonly utilityAdUnitIds: readonly string[];
  /** Exact set of `_n` AD_UNIT_IDs permitted exclusively on `newsChannelId`. */
  readonly newsAdUnitIds: readonly string[];
  /** URL_CHANNEL_IDs of the 30 utility pages and the 15 news pages (reconciliation only). */
  readonly utilityUrlChannelIds: readonly string[];
  readonly newsUrlChannelIds: readonly string[];
}

export interface CohortDayCounts {
  readonly usPvs: number;
  readonly adsServedUsPvs: number;
  /** Pageviews with no same-origin referrer, or with a neutral page as the referrer. */
  readonly entries: number;
  /** Pageviews whose same-origin referrer is a cohort page. */
  readonly internalPvs: number;
  /** Pageviews that came from outside the site, by referrer category. */
  readonly sourceMix: Readonly<Partial<Record<PvEntrySource, number>>>;
}

export interface LogpushDailyCohortCounts {
  readonly dayInAdsenseTz: DayInAdsenseTz;
  readonly utility: CohortDayCounts;
  readonly news: CohortDayCounts;
  readonly neutralUsPvs: number;
  readonly excludedEvents: number;
  readonly byPathUsPvs: Readonly<Record<string, number>>;
}

export interface LogpushAggregate {
  readonly days: readonly LogpushDailyCohortCounts[];
  /** `lb_pv` lines that did not parse or contradict themselves. Anything above 0 needs a look. */
  readonly rejectedLines: number;
  /** Replayed Workers Logpush trace events skipped via invocation deduplication. */
  readonly deduplicatedEvents?: number;
}

export interface GscDailyMetric {
  readonly dayInAdsenseTz: DayInAdsenseTz;
  readonly cohort: "utility" | "news";
  readonly impressions: number;
  readonly clicks: number;
}

export interface GscFuturesSummary {
  readonly utilityImpressions: number;
  readonly utilityClicks: number;
  readonly utilityCtrPct: number;
  readonly newsImpressions: number;
  readonly newsClicks: number;
  readonly newsCtrPct: number;
  readonly totalImpressions: number;
}

export interface DailyReconciliationRow {
  readonly dayInAdsenseTz: DayInAdsenseTz;
  readonly utilityUsPvs: number;
  readonly newsUsPvs: number;
  readonly accountUsEarningsUsd: number;
  readonly toolsChannelEarningsUsd: number;
  readonly newsChannelEarningsUsd: number;
  readonly reconciliationDriftPct: number;
  readonly incidentDay: boolean;
  readonly incidentReasons: readonly string[];
}

export interface AdUnitBijectionResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export interface LiveDay0ReadinessResult {
  readonly ready: boolean;
  readonly blockers: readonly string[];
}

export interface CohortSummary {
  readonly pagesPerSession: number | null;
  readonly sourceMix: Readonly<Partial<Record<PvEntrySource, number>>>;
}

export interface Step0TelemetryReport {
  readonly generatedAtUtc: string;
  readonly bijection: AdUnitBijectionResult;
  readonly dailyRows: readonly DailyReconciliationRow[];
  readonly totalIncidentDays: number;
  readonly rejectedLogLines: number;
  readonly utility: CohortSummary;
  readonly news: CohortSummary;
  readonly utilityGate: Step0GateDecision;
  readonly newsGate: Step0GateDecision;
  readonly gscFutures: GscFuturesSummary;
  readonly monthlyReconciliations: readonly MonthlyIvtReconciliation[];
}
