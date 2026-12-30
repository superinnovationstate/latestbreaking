/**
 * AdSense Management API v2 reconciliation, the T-61 channel/unit bijection and the daily Step 0 report
 * (R3.13 / T-61 / SPEC_AMENDMENT A8). Money is compared in whole micro-dollars.
 */
import { parseDayInAdsenseTz, type DayInAdsenseTz } from "../../contracts/src/types.ts";
import {
  evaluateAdSenseReviewPolicyStop,
  evaluateStep0Gate,
  type AdSenseReviewOutcome,
  type MonthlyIvtReconciliation,
  type Step0DailyObservation,
  type Step0GateDecision,
} from "../../step0-gate/src/index.ts";
import type { PvEntrySource } from "../../contracts/src/pvRecord.ts";
import { dayInAdsenseTzOf } from "../../contracts/src/cohortPath.ts";
import { pagesPerSession } from "./logpushAggregator.ts";
import type {
  AdSenseReportResponse,
  AdUnitBijectionResult,
  CohortDayCounts,
  CohortSummary,
  DailyReconciliationRow,
  GscDailyMetric,
  GscFuturesSummary,
  LiveDay0ReadinessResult,
  LogpushAggregate,
  Step0ChannelConfig,
  Step0TelemetryReport,
} from "./types.ts";

/** Pre-registered daily tolerance (PREREGISTRATION.json reconciliation_tolerance_pct). */
export const T61_MAX_RECONCILIATION_DRIFT_PCT = 1;

function getHeaderIndexMap(report: AdSenseReportResponse): ReadonlyMap<string, number> {
  if (report.reportingTimeZone !== "GOOGLE_TIME_ZONE") {
    throw new Error(
      `HIGH-08 / T-61 violation: AdSense report MUST use reportingTimeZone='GOOGLE_TIME_ZONE', got '${report.reportingTimeZone ?? "missing"}'`,
    );
  }
  const map = new Map<string, number>();
  report.headers.forEach((h, idx) => {
    if (h.currencyCode !== undefined && h.currencyCode !== "USD") {
      throw new Error(`AdSense report column ${h.name} is in ${h.currencyCode}, expected USD`);
    }
    map.set(h.name, idx);
  });
  return map;
}

function cellVal(cells: readonly { readonly value?: string }[], idx: number | undefined): string {
  if (idx === undefined) return "";
  return (cells[idx]?.value ?? "").trim();
}

/** Throws on anything but a plain non-negative amount: a skipped row would understate earnings silently. */
function parseMicros(text: string, where: string): number {
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error(`Malformed ESTIMATED_EARNINGS '${text}' on ${where}`);
  const micros = Math.round(Number(text) * 1_000_000);
  if (!Number.isSafeInteger(micros)) throw new Error(`Overflow in ESTIMATED_EARNINGS '${text}' on ${where}`);
  return micros;
}

/**
 * T-61 bijection: each cohort's custom channel holds exactly that cohort's ad units, and every configured
 * unit is present in the export.
 */
export function verifyAdUnitChannelBijection(
  report: AdSenseReportResponse,
  config: Step0ChannelConfig,
): AdUnitBijectionResult {
  const errors: string[] = [];
  if (config.toolsChannelId.trim() === "" || config.newsChannelId.trim() === "") {
    errors.push("toolsChannelId and newsChannelId must be non-empty");
  }
  if (config.toolsChannelId === config.newsChannelId) {
    errors.push("toolsChannelId and newsChannelId must be distinct");
  }

  const utilUnits = new Set(config.utilityAdUnitIds);
  const newsUnits = new Set(config.newsAdUnitIds);
  if (utilUnits.size === 0 || newsUnits.size === 0) {
    errors.push("utilityAdUnitIds and newsAdUnitIds must both be non-empty");
  }
  for (const u of utilUnits) {
    if (newsUnits.has(u)) {
      errors.push(`Config overlap: AD_UNIT_ID '${u}' is listed in both utility and news cohorts`);
    }
  }
  const utilUrlIds = new Set(config.utilityUrlChannelIds);
  for (const urlId of config.newsUrlChannelIds) {
    if (utilUrlIds.has(urlId)) {
      errors.push(`Config overlap: URL_CHANNEL_ID '${urlId}' is listed in both utility and news cohorts`);
    }
  }

  let headers: ReadonlyMap<string, number>;
  try {
    headers = getHeaderIndexMap(report);
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }

  const chIdx = headers.get("CUSTOM_CHANNEL_ID");
  const unitIdx = headers.get("AD_UNIT_ID");
  if (chIdx === undefined || unitIdx === undefined) {
    return {
      ok: false,
      errors: ["AdSense bijection report missing required CUSTOM_CHANNEL_ID or AD_UNIT_ID header (HIGH-08)"],
    };
  }

  const seen = new Set<string>();
  const seenPairs = new Set<string>();
  for (const row of report.rows ?? []) {
    const channelId = cellVal(row.cells, chIdx);
    const adUnitId = cellVal(row.cells, unitIdx);
    const pairKey = `${channelId}\u0000${adUnitId}`;
    if (seenPairs.has(pairKey)) {
      errors.push(`T-61 DUPLICATE MAPPING: ('${channelId}', '${adUnitId}') appears more than once`);
      continue;
    }
    seenPairs.add(pairKey);
    seen.add(adUnitId);

    if (channelId === config.toolsChannelId) {
      if (newsUnits.has(adUnitId)) {
        errors.push(`T-61 CROSS-COHORT LEAK: News unit '${adUnitId}' reported under toolsChannelId '${channelId}'`);
      } else if (!utilUnits.has(adUnitId)) {
        errors.push(`T-61 UNMAPPED UNIT: Unknown AD_UNIT_ID '${adUnitId}' under toolsChannelId '${channelId}'`);
      }
    } else if (channelId === config.newsChannelId) {
      if (utilUnits.has(adUnitId)) {
        errors.push(`T-61 CROSS-COHORT LEAK: Utility unit '${adUnitId}' reported under newsChannelId '${channelId}'`);
      } else if (!newsUnits.has(adUnitId)) {
        errors.push(`T-61 UNMAPPED UNIT: Unknown AD_UNIT_ID '${adUnitId}' under newsChannelId '${channelId}'`);
      }
    } else {
      errors.push(`T-61 UNKNOWN CHANNEL: Unregistered CUSTOM_CHANNEL_ID '${channelId}' for unit '${adUnitId}'`);
    }
  }

  for (const unit of [...utilUnits, ...newsUnits]) {
    if (!seen.has(unit)) errors.push(`T-61 MISSING UNIT: '${unit}' is configured but is in no channel`);
  }

  return { ok: errors.length === 0, errors };
}

/** US earnings in micro-dollars per day, split by `dimension` ("" when the report has no such split). */
function usEarningsMicros(
  report: AdSenseReportResponse,
  dimension: "CUSTOM_CHANNEL_ID" | "URL_CHANNEL_ID" | null,
): ReadonlyMap<DayInAdsenseTz, ReadonlyMap<string, number>> {
  const headers = getHeaderIndexMap(report);
  for (const name of ["DATE", "COUNTRY_CODE", "ESTIMATED_EARNINGS", ...(dimension ? [dimension] : [])]) {
    if (!headers.has(name)) throw new Error(`AdSense report is missing the ${name} column`);
  }
  const byDay = new Map<DayInAdsenseTz, Map<string, number>>();
  for (const row of report.rows ?? []) {
    if (cellVal(row.cells, headers.get("COUNTRY_CODE")).toUpperCase() !== "US") continue;
    const day = parseDayInAdsenseTz(cellVal(row.cells, headers.get("DATE")));
    const key = dimension ? cellVal(row.cells, headers.get(dimension)) : "";
    const micros = parseMicros(cellVal(row.cells, headers.get("ESTIMATED_EARNINGS")), day);
    const totals = byDay.get(day) ?? new Map<string, number>();
    totals.set(key, (totals.get(key) ?? 0) + micros);
    byDay.set(day, totals);
  }
  return byDay;
}

export function summarizeGscFutures(metrics: readonly GscDailyMetric[]): GscFuturesSummary {
  let utilityImpressions = 0;
  let utilityClicks = 0;
  let newsImpressions = 0;
  let newsClicks = 0;

  for (const m of metrics) {
    parseDayInAdsenseTz(m.dayInAdsenseTz);
    if (m.cohort !== "utility" && m.cohort !== "news") {
      throw new RangeError(`Invalid GSC cohort '${String(m.cohort)}' on ${m.dayInAdsenseTz}`);
    }
    if (
      !Number.isFinite(m.impressions) ||
      !Number.isFinite(m.clicks) ||
      !Number.isInteger(m.impressions) ||
      !Number.isInteger(m.clicks) ||
      m.impressions < 0 ||
      m.clicks < 0 ||
      m.clicks > m.impressions
    ) {
      throw new RangeError(
        `Invalid GSC metric on ${m.dayInAdsenseTz} (${m.cohort}): impressions=${m.impressions}, clicks=${m.clicks}`,
      );
    }
    if (m.cohort === "utility") {
      utilityImpressions += m.impressions;
      utilityClicks += m.clicks;
    } else {
      newsImpressions += m.impressions;
      newsClicks += m.clicks;
    }
  }

  return {
    utilityImpressions,
    utilityClicks,
    utilityCtrPct: utilityImpressions > 0 ? (utilityClicks / utilityImpressions) * 100 : 0,
    newsImpressions,
    newsClicks,
    newsCtrPct: newsImpressions > 0 ? (newsClicks / newsImpressions) * 100 : 0,
    totalImpressions: utilityImpressions + newsImpressions,
  };
}

const DAY_MS = 86_400_000;

function daysBetween(first: DayInAdsenseTz, last: DayInAdsenseTz): readonly DayInAdsenseTz[] {
  const days: DayInAdsenseTz[] = [];
  for (let ms = Date.parse(first); ms <= Date.parse(last); ms += DAY_MS) {
    days.push(parseDayInAdsenseTz(new Date(ms).toISOString().slice(0, 10)));
  }
  return days;
}

function summarizeCohort(days: readonly CohortDayCounts[]): CohortSummary {
  const sourceMix: Partial<Record<PvEntrySource, number>> = {};
  for (const day of days) {
    for (const [source, count] of Object.entries(day.sourceMix) as ReadonlyArray<[PvEntrySource, number]>) {
      sourceMix[source] = (sourceMix[source] ?? 0) + count;
    }
  }
  return { pagesPerSession: pagesPerSession(days), sourceMix };
}

const EMPTY_COHORT: CohortDayCounts = { usPvs: 0, adsServedUsPvs: 0, entries: 0, internalPvs: 0, sourceMix: {} };

/**
 * Verifies all Step 3.2 Live Day 0 entry invariants before Day 0 data may open the Step 0 clock:
 *  1. AdSense review status is APPROVED (and policy hard-stop has NOT tripped)
 *  2. T-61 immutable CUSTOM_CHANNEL_ID / AD_UNIT_ID bijection passes (HIGH-08)
 *  3. R2 WORM Logpush pipeline is active on Day 0 with zero rejected log lines (CRIT-07)
 *  4. Day 0 T-61 account-to-channel and URL-channel reconciliation passes within +/- 1%
 */
export function evaluateLiveDay0Readiness(params: {
  readonly day0: DayInAdsenseTz;
  readonly adsenseReviewAttempts: readonly AdSenseReviewOutcome[];
  readonly config: Step0ChannelConfig;
  readonly logpush: LogpushAggregate;
  readonly accountUsReport: AdSenseReportResponse;
  readonly channelUsReport: AdSenseReportResponse;
  readonly urlChannelUsReport: AdSenseReportResponse;
  readonly bijectionReport: AdSenseReportResponse;
}): LiveDay0ReadinessResult {
  const blockers: string[] = [];
  const review = evaluateAdSenseReviewPolicyStop(params.adsenseReviewAttempts);
  if (review.status !== "APPROVED") {
    blockers.push(review.reason ?? `AdSense review status is '${review.status}', expected 'APPROVED'`);
  }

  const bijection = verifyAdUnitChannelBijection(params.bijectionReport, params.config);
  if (!bijection.ok) {
    blockers.push(...bijection.errors);
  }

  if (params.logpush.rejectedLines > 0) {
    blockers.push(`Logpush WORM stream has ${params.logpush.rejectedLines} rejected lines`);
  }
  const day0Logs = params.logpush.days.find((d) => d.dayInAdsenseTz === params.day0);
  const totalDay0UsPvs = (day0Logs?.utility.usPvs ?? 0) + (day0Logs?.news.usPvs ?? 0) + (day0Logs?.neutralUsPvs ?? 0);
  if (!day0Logs || totalDay0UsPvs < 1) {
    blockers.push(`No verified US HTML pageviews observed in R2 WORM Logpush for Day 0 (${params.day0})`);
  }

  try {
    const account = usEarningsMicros(params.accountUsReport, null).get(params.day0)?.get("") ?? 0;
    const channels = usEarningsMicros(params.channelUsReport, "CUSTOM_CHANNEL_ID").get(params.day0);
    const urls = usEarningsMicros(params.urlChannelUsReport, "URL_CHANNEL_ID").get(params.day0);
    const allowedChannels = new Set([params.config.toolsChannelId, params.config.newsChannelId]);
    for (const id of channels?.keys() ?? []) {
      if (!allowedChannels.has(id)) blockers.push(`T-61 unregistered CUSTOM_CHANNEL_ID '${id}' on Day 0`);
    }
    const allowedUrls = new Set([...params.config.utilityUrlChannelIds, ...params.config.newsUrlChannelIds]);
    for (const id of urls?.keys() ?? []) {
      if (!allowedUrls.has(id)) blockers.push(`T-61 unregistered URL_CHANNEL_ID '${id}' on Day 0`);
    }
    const tools = channels?.get(params.config.toolsChannelId) ?? 0;
    const news = channels?.get(params.config.newsChannelId) ?? 0;
    const sumUrl = (ids: readonly string[]): number => ids.reduce((s, id) => s + (urls?.get(id) ?? 0), 0);
    for (const [label, expected, actual] of [
      ["account and custom channels", account, tools + news],
      ["utility channel and its URL channels", tools, sumUrl(params.config.utilityUrlChannelIds)],
      ["news channel and its URL channels", news, sumUrl(params.config.newsUrlChannelIds)],
    ] as const) {
      const drift = Math.abs(expected - actual);
      if (drift * 100 > expected * T61_MAX_RECONCILIATION_DRIFT_PCT) {
        const pct = (expected > 0 ? (drift / expected) * 100 : 100).toFixed(2);
        blockers.push(`Day 0 T-61 drift of ${pct}% between ${label}`);
      }
    }
  } catch (err) {
    blockers.push(err instanceof Error ? err.message : String(err));
  }

  return { ready: blockers.length === 0, blockers };
}

/**
 * Builds one row per window day from AdSense approval to yesterday. A day the logs or the T-61 checks
 * cannot vouch for becomes an incident day and leaves both cohorts' figures.
 */
export function buildStep0TelemetryReport(params: {
  readonly generatedAtUtc: string;
  /** Window day 0: the day AdSense approved the site. */
  readonly windowStartDay: DayInAdsenseTz;
  readonly config: Step0ChannelConfig;
  readonly logpush: LogpushAggregate;
  readonly accountUsReport: AdSenseReportResponse;
  readonly channelUsReport: AdSenseReportResponse;
  readonly urlChannelUsReport: AdSenseReportResponse;
  readonly bijectionReport: AdSenseReportResponse;
  readonly manualIncidentDays?: ReadonlyMap<DayInAdsenseTz, string>;
  readonly monthlyReconciliations?: readonly MonthlyIvtReconciliation[];
  readonly gscMetrics?: readonly GscDailyMetric[];
  readonly policyFailures?: { readonly utility?: string; readonly news?: string };
  readonly adsenseReviewAttempts?: readonly AdSenseReviewOutcome[];
  /**
   * Drift at or below this many dollars is ignored. The default of 0 is the pre-registered rule; a higher
   * value needs a signed amendment first.
   */
  readonly minAbsoluteDriftUsd?: number;
}): Step0TelemetryReport {
  if (Number.isNaN(Date.parse(params.generatedAtUtc))) {
    throw new RangeError(`Invalid generatedAtUtc timestamp: '${params.generatedAtUtc}'`);
  }
  const minAbsoluteDriftUsd = params.minAbsoluteDriftUsd ?? 0;
  if (!Number.isFinite(minAbsoluteDriftUsd) || minAbsoluteDriftUsd < 0) {
    throw new RangeError("minAbsoluteDriftUsd must be a non-negative amount");
  }
  const { config } = params;
  const bijection = verifyAdUnitChannelBijection(params.bijectionReport, config);
  const accountByDay = usEarningsMicros(params.accountUsReport, null);
  const channelByDay = usEarningsMicros(params.channelUsReport, "CUSTOM_CHANNEL_ID");
  const urlChannelByDay = usEarningsMicros(params.urlChannelUsReport, "URL_CHANNEL_ID");
  const logsByDay = new Map(params.logpush.days.map((d) => [d.dayInAdsenseTz, d]));
  const allowedChannels = new Set([config.toolsChannelId, config.newsChannelId]);
  const allowedUrlChannels = new Set([...config.utilityUrlChannelIds, ...config.newsUrlChannelIds]);

  const driftOf = (expected: number, actual: number): { readonly ratio: number; readonly failed: boolean } => {
    const drift = Math.abs(expected - actual);
    return {
      ratio: drift === 0 ? 0 : expected > 0 ? drift / expected : 1,
      failed: drift * 100 > expected * T61_MAX_RECONCILIATION_DRIFT_PCT && drift > minAbsoluteDriftUsd * 1_000_000,
    };
  };

  const yesterday = parseDayInAdsenseTz(
    new Date(Date.parse(dayInAdsenseTzOf(new Date(params.generatedAtUtc))) - DAY_MS).toISOString().slice(0, 10),
  );
  const dailyRows: DailyReconciliationRow[] = [];
  const observations: Record<"utility" | "news", Step0DailyObservation[]> = { utility: [], news: [] };

  for (const day of daysBetween(params.windowStartDay, yesterday)) {
    const logs = logsByDay.get(day);
    const account = accountByDay.get(day)?.get("") ?? 0;
    const channels = channelByDay.get(day);
    const urls = urlChannelByDay.get(day);
    const tools = channels?.get(config.toolsChannelId) ?? 0;
    const news = channels?.get(config.newsChannelId) ?? 0;
    const sumOfUrlChannels = (ids: readonly string[]): number =>
      ids.reduce((sum, id) => sum + (urls?.get(id) ?? 0), 0);

    const incidentReasons: string[] = [];
    if (!bijection.ok) incidentReasons.push("T-61 channel/unit bijection failed");
    if (!logs) incidentReasons.push("no edge logs for this day");
    for (const id of channels?.keys() ?? []) {
      if (!allowedChannels.has(id)) incidentReasons.push(`T-61 unregistered CUSTOM_CHANNEL_ID '${id}'`);
    }
    for (const id of urls?.keys() ?? []) {
      if (!allowedUrlChannels.has(id)) incidentReasons.push(`T-61 unregistered URL_CHANNEL_ID '${id}'`);
    }
    const accountDrift = driftOf(account, tools + news);
    for (const { label, drift } of [
      { label: "account and custom channels", drift: accountDrift },
      { label: "utility channel and its URL channels", drift: driftOf(tools, sumOfUrlChannels(config.utilityUrlChannelIds)) },
      { label: "news channel and its URL channels", drift: driftOf(news, sumOfUrlChannels(config.newsUrlChannelIds)) },
    ]) {
      if (drift.failed) incidentReasons.push(`T-61 drift of ${(drift.ratio * 100).toFixed(2)}% between ${label}`);
    }
    const manualReason = params.manualIncidentDays?.get(day);
    if (manualReason) incidentReasons.push(manualReason);

    const incidentDay = incidentReasons.length > 0;
    dailyRows.push({
      dayInAdsenseTz: day,
      utilityUsPvs: logs?.utility.usPvs ?? 0,
      newsUsPvs: logs?.news.usPvs ?? 0,
      accountUsEarningsUsd: account / 1_000_000,
      toolsChannelEarningsUsd: tools / 1_000_000,
      newsChannelEarningsUsd: news / 1_000_000,
      reconciliationDriftPct: accountDrift.ratio * 100,
      incidentDay,
      incidentReasons,
    });
    for (const [cohort, micros] of [["utility", tools], ["news", news]] as const) {
      const counts = logs?.[cohort] ?? EMPTY_COHORT;
      observations[cohort].push({
        dayInAdsenseTz: day,
        usPageviews: counts.usPvs,
        adsServedUsPageviews: counts.adsServedUsPvs,
        estimatedEarningsUsd: micros / 1_000_000,
        incidentDay,
      });
    }
  }

  const monthlyReconciliations = params.monthlyReconciliations ?? [];
  const gateFor = (cohort: "utility" | "news"): Step0GateDecision => {
    const policyFailureReason = params.policyFailures?.[cohort];
    return evaluateStep0Gate({
      observations: observations[cohort],
      monthlyReconciliations,
      asOfUtc: params.generatedAtUtc,
      ...(policyFailureReason !== undefined ? { policyFailureReason } : {}),
      ...(params.adsenseReviewAttempts !== undefined ? { adsenseReviewAttempts: params.adsenseReviewAttempts } : {}),
    });
  };
  const windowLogs = dailyRows.flatMap((r) => logsByDay.get(r.dayInAdsenseTz) ?? []);

  return {
    generatedAtUtc: params.generatedAtUtc,
    bijection,
    dailyRows,
    totalIncidentDays: dailyRows.filter((r) => r.incidentDay).length,
    rejectedLogLines: params.logpush.rejectedLines,
    utility: summarizeCohort(windowLogs.map((d) => d.utility)),
    news: summarizeCohort(windowLogs.map((d) => d.news)),
    utilityGate: gateFor("utility"),
    newsGate: gateFor("news"),
    gscFutures: summarizeGscFutures(params.gscMetrics ?? []),
    monthlyReconciliations,
  };
}

export function formatStep0ReportMarkdown(report: Step0TelemetryReport): string {
  const fmtGate = (name: string, g: Step0GateDecision): string => {
    const erpm = g.observedErpmUsd !== null ? `$${g.observedErpmUsd.toFixed(2)}` : "n/a";
    const p5 = g.pGe5 !== null ? g.pGe5.toFixed(4) : "n/a";
    const p35 = g.pGe35 !== null ? g.pGe35.toFixed(4) : "n/a";
    return `| ${name} | **${g.decision}** | Day ${g.lookDay} | ${g.totalUsPvs} | ${g.qualifyingWeeks} | ${erpm} | ${p5} | ${p35} | ${g.ivtDeductionPct.toFixed(2)}%${g.ivtDeductionFlagged ? " (FLAGGED)" : ""} |`;
  };

  const fmtCohort = (name: string, c: CohortSummary): string => {
    const mix = Object.entries(c.sourceMix).map(([source, count]) => `${source} ${count}`);
    return `- ${name}: ${c.pagesPerSession?.toFixed(2) ?? "n/a"} pages per session; sources: ${mix.join(", ") || "none"}`;
  };

  return [
    `# Step 0 Daily Telemetry & Reconciliation Report`,
    ``,
    `- Generated (UTC): \`${report.generatedAtUtc}\``,
    `- T-61 Channel/Unit Bijection: **${report.bijection.ok ? "PASS" : "FAIL"}**`,
    ...report.bijection.errors.map((e) => `  - ${e}`),
    `- Total Calendar Days Observed: **${report.dailyRows.length}** (Incident Days Excluded: **${report.totalIncidentDays}**)`,
    `- Rejected log lines: **${report.rejectedLogLines}**`,
    ``,
    `## Bayesian Gate Status (Pre-Registered Prior: Median $1.80, Log SD 1.0)`,
    ``,
    `| Cohort | Decision | Look Day | Settled US PVs | Qualifying Weeks | Observed eRPM | P(>= $5.00) | P(>= $3.50) | IVT Deduction |`,
    `| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |`,
    fmtGate("Utility (`step0_tools`)", report.utilityGate),
    fmtGate("News (`step0_news`)", report.newsGate),
    ``,
    ...[report.utilityGate, report.newsGate].flatMap((g, i) =>
      g.decision === "PASS" ? [] : [`- ${i === 0 ? "Utility" : "News"}: ${g.reason}`],
    ),
    ``,
    `## Sessions and Sources (recorded, not gating)`,
    ``,
    fmtCohort("Utility", report.utility),
    fmtCohort("News", report.news),
    ``,
    `## M2 Search-Impression Futures (Google Search Console)`,
    ``,
    `- Utility: ${report.gscFutures.utilityImpressions} impressions, ${report.gscFutures.utilityClicks} clicks (${report.gscFutures.utilityCtrPct.toFixed(2)}% CTR)`,
    `- News: ${report.gscFutures.newsImpressions} impressions, ${report.gscFutures.newsClicks} clicks (${report.gscFutures.newsCtrPct.toFixed(2)}% CTR)`,
    ``,
  ].join("\n");
}
