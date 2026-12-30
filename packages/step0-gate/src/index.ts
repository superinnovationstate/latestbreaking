/**
 * Step 0 go/no-go gate (FINAL_PLAN R3.13 / SPEC_AMENDMENT A8).
 *
 * weeklyStats and posteriorProbs match `step0/step0_sim.py` to within 1e-12. evaluateStep0Gate applies the
 * pre-registered rule: looks on window days 60, 67, 74, 81 and 88, then a final decision on day 90 (up to
 * day 120 after more than 21 incident days). Looks run in order and the first decision stands, so skipping
 * a daily run can neither add nor remove a chance to pass.
 */
import type { DayInAdsenseTz } from "../../contracts/src/types.ts";

export const STEP0_GRID_POINTS = 3000;
export const STEP0_GRID_MIN_USD = 0.05;
export const STEP0_GRID_MAX_USD = 200.0;
export const STEP0_PREREGISTERED_PRIOR_MED_USD = 1.8;
export const STEP0_PREREGISTERED_PRIOR_SD_LOG = 1.0;

export const STEP0_INTERIM_LOOK_DAYS: readonly number[] = Object.freeze([60, 67, 74, 81, 88]);
export const STEP0_FINAL_LOOK_DAY = 90;
export const STEP0_INCIDENT_EXTENSION_CAP_DAY = 120;
export const STEP0_INCIDENT_EXTENSION_TRIGGER_DAYS = 21;
export const STEP0_MIN_US_PVS = 4000;
export const STEP0_MIN_QUALIFYING_WEEKS = 8;
export const STEP0_MIN_WEEK_US_PVS = 100;
export const STEP0_IVT_LAG_DAYS = 3; // 72 hours
export const STEP0_IVT_FLAG_THRESHOLD_PCT = 10.0;
export const STEP0_INTERIM_PASS_P5 = 0.8;
export const STEP0_INTERIM_FAIL_P5 = 0.1;
export const STEP0_FINAL_PASS_P5 = 0.5;
export const STEP0_FINAL_PASS_P35 = 0.95;
export const STEP0_MAX_CONSECUTIVE_REMEDIATED_LOW_VALUE_REJECTIONS = 2;
export const STEP0_MAX_TOTAL_LOW_VALUE_REJECTIONS = 3;

export type AdSenseReviewOutcome =
  | { readonly reviewedAtUtc: string; readonly outcome: "approved" }
  | {
      readonly reviewedAtUtc: string;
      readonly outcome: "rejected";
      readonly reason: "low_value_content" | "other_policy";
      /** True when a recorded remediation was completed before this submission. */
      readonly afterRemediation: boolean;
    };

export interface AdSensePolicyStopResult {
  readonly status: "APPROVED" | "CAN_REAPPLY" | "POLICY_STOP";
  readonly totalLowValueRejections: number;
  readonly maxConsecutiveRemediatedLowValue: number;
  readonly currentConsecutiveRemediatedLowValue: number;
  readonly reason: string | null;
}

const RFC3339_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

/**
 * Evaluates the pre-registered AdSense review hard-stop policy (PREREGISTRATION.json / R3.13):
 * halt and audit after 2 consecutive remediated "Low value content" rejections OR 3 total
 * "Low value content" rejections. Once tripped, POLICY_STOP stays latched permanently.
 */
export function evaluateAdSenseReviewPolicyStop(
  attempts: readonly AdSenseReviewOutcome[],
): AdSensePolicyStopResult {
  let prevMs = Number.NEGATIVE_INFINITY;
  let totalLowValueRejections = 0;
  let currentConsecutiveRemediatedLowValue = 0;
  let maxConsecutiveRemediatedLowValue = 0;
  let stopReason: string | null = null;

  for (const attempt of attempts) {
    if (!RFC3339_UTC_RE.test(attempt.reviewedAtUtc)) {
      throw new RangeError(`Invalid RFC 3339 UTC timestamp in AdSense review history: '${attempt.reviewedAtUtc}'`);
    }
    const ms = Date.parse(attempt.reviewedAtUtc);
    if (Number.isNaN(ms) || ms < prevMs) {
      throw new RangeError(`AdSense review attempts must be in chronological order: '${attempt.reviewedAtUtc}'`);
    }
    prevMs = ms;

    if (attempt.outcome === "approved") {
      currentConsecutiveRemediatedLowValue = 0;
      continue;
    }

    if (attempt.reason === "low_value_content") {
      totalLowValueRejections += 1;
      if (attempt.afterRemediation) {
        currentConsecutiveRemediatedLowValue += 1;
        if (currentConsecutiveRemediatedLowValue > maxConsecutiveRemediatedLowValue) {
          maxConsecutiveRemediatedLowValue = currentConsecutiveRemediatedLowValue;
        }
      } else {
        currentConsecutiveRemediatedLowValue = 0;
      }

      if (stopReason === null) {
        if (currentConsecutiveRemediatedLowValue >= STEP0_MAX_CONSECUTIVE_REMEDIATED_LOW_VALUE_REJECTIONS) {
          stopReason = `AdSense policy hard stop: ${currentConsecutiveRemediatedLowValue} consecutive remediated 'Low value content' rejections (limit ${STEP0_MAX_CONSECUTIVE_REMEDIATED_LOW_VALUE_REJECTIONS})`;
        } else if (totalLowValueRejections >= STEP0_MAX_TOTAL_LOW_VALUE_REJECTIONS) {
          stopReason = `AdSense policy hard stop: ${totalLowValueRejections} total 'Low value content' rejections (limit ${STEP0_MAX_TOTAL_LOW_VALUE_REJECTIONS})`;
        }
      }
    } else {
      currentConsecutiveRemediatedLowValue = 0;
    }
  }

  if (stopReason !== null) {
    return {
      status: "POLICY_STOP",
      totalLowValueRejections,
      maxConsecutiveRemediatedLowValue,
      currentConsecutiveRemediatedLowValue,
      reason: stopReason,
    };
  }

  const last = attempts.at(-1);
  return {
    status: last?.outcome === "approved" ? "APPROVED" : "CAN_REAPPLY",
    totalLowValueRejections,
    maxConsecutiveRemediatedLowValue,
    currentConsecutiveRemediatedLowValue,
    reason: null,
  };
}

/** Precomputed 3,000-point log-space grid identical to `np.linspace(math.log(0.05), math.log(200.0), 3000)`. */
export const LOG_ERPM_GRID: readonly number[] = (() => {
  const lo = Math.log(STEP0_GRID_MIN_USD);
  const hi = Math.log(STEP0_GRID_MAX_USD);
  const step = (hi - lo) / (STEP0_GRID_POINTS - 1);
  const grid = new Array<number>(STEP0_GRID_POINTS);
  for (let i = 0; i < STEP0_GRID_POINTS; i++) {
    grid[i] = i === STEP0_GRID_POINTS - 1 ? hi : lo + step * i;
  }
  return Object.freeze(grid);
})();

export interface WeeklyStatsResult {
  /** Point estimate earnings per single US pageview ($/PV). Multiply by 1000 for eRPM ($/1,000 PVs). */
  readonly rHatPerPv: number;
  /** Standard error of log(rHat) using delta method over K weekly batch totals. */
  readonly seLog: number;
  /** Number of weekly batches K = floor(n / 7). */
  readonly kWeeks: number;
  /** Total US pageviews across the n days. */
  readonly totalPvs: number;
  /** Per-week US pageview totals (used to enforce min_week_us_pvs >= 100). */
  readonly weeklyPvs: readonly number[];
  /** Per-week earnings totals ($). */
  readonly weeklyEarnings: readonly number[];
}

/**
 * Exact TypeScript equivalent of `weekly_stats(E, P, n)` in `step0/step0_sim.py`.
 * Uses K = floor(n / 7) full 7-day weeks; remainder days (n - 7*K) join the last week.
 */
export function weeklyStats(
  earnings: readonly number[],
  pvs: readonly number[],
  n: number,
): WeeklyStatsResult {
  if (!Number.isInteger(n) || n < 14) {
    throw new RangeError(`weeklyStats requires an integer n >= 14 (K >= 2), got n=${n}`);
  }
  if (earnings.length < n || pvs.length < n) {
    throw new RangeError(`Input series shorter than n=${n} (earnings=${earnings.length}, pvs=${pvs.length})`);
  }
  for (let i = 0; i < n; i++) {
    const e = earnings[i]!;
    const p = pvs[i]!;
    if (!Number.isFinite(e) || e < 0 || !Number.isFinite(p) || p < 0) {
      throw new RangeError(`weeklyStats requires finite non-negative inputs at index ${i} (earnings=${e}, pvs=${p})`);
    }
  }

  const K = Math.floor(n / 7);
  const Ew = new Array<number>(K).fill(0);
  const Pw = new Array<number>(K).fill(0);

  for (let w = 0; w < K; w++) {
    let es = 0;
    let ps = 0;
    const base = w * 7;
    for (let d = 0; d < 7; d++) {
      es += earnings[base + d]!;
      ps += pvs[base + d]!;
    }
    Ew[w] = es;
    Pw[w] = ps;
  }

  if (n > K * 7) {
    let remE = 0;
    let remP = 0;
    for (let i = K * 7; i < n; i++) {
      remE += earnings[i]!;
      remP += pvs[i]!;
    }
    Ew[K - 1] = Ew[K - 1]! + remE;
    Pw[K - 1] = Pw[K - 1]! + remP;
  }

  let sumE = 0;
  let sumP = 0;
  for (let w = 0; w < K; w++) {
    sumE += Ew[w]!;
    sumP += Pw[w]!;
  }

  const denomP = Math.max(sumP, 1e-9);
  const r = sumE / denomP;

  let sumD2 = 0;
  for (let w = 0; w < K; w++) {
    const diff = Ew[w]! - r * Pw[w]!;
    sumD2 += diff * diff;
  }

  const variance = (K / (K - 1)) * (sumD2 / (denomP * denomP));
  const seLog = Math.sqrt(variance) / Math.max(r, 1e-12);

  return {
    rHatPerPv: r,
    seLog,
    kWeeks: K,
    totalPvs: sumP,
    weeklyPvs: Pw,
    weeklyEarnings: Ew,
  };
}

export interface PosteriorProbsResult {
  readonly pGe5: number;
  readonly pGe35: number;
}

/**
 * Exact TypeScript equivalent of `posterior_probs(r, se_log, K, prior_med, prior_sd)` in `step0/step0_sim.py`.
 * Defaults explicitly to pre-registered `priorMed = 1.8`, `priorSd = 1.0` (PREREGISTRATION.json).
 */
export function posteriorProbs(
  rHatPerPv: number,
  seLog: number,
  kWeeks: number,
  priorMed = STEP0_PREREGISTERED_PRIOR_MED_USD,
  priorSd = STEP0_PREREGISTERED_PRIOR_SD_LOG,
): PosteriorProbsResult {
  if (!Number.isInteger(kWeeks) || kWeeks < 2) {
    throw new RangeError(`posteriorProbs requires integer kWeeks >= 2 (nu >= 1), got kWeeks=${kWeeks}`);
  }
  if (!Number.isFinite(rHatPerPv) || rHatPerPv < 0 || !Number.isFinite(seLog) || seLog < 0) {
    throw new RangeError(`posteriorProbs requires finite non-negative rHatPerPv=${rHatPerPv} and seLog=${seLog}`);
  }
  if (!Number.isFinite(priorMed) || priorMed <= 0 || !Number.isFinite(priorSd) || priorSd <= 0) {
    throw new RangeError(`posteriorProbs requires finite positive priorMed=${priorMed} and priorSd=${priorSd}`);
  }
  const nu = kWeeks - 1;

  const lr = Math.log(Math.max(rHatPerPv * 1000, 1e-6));
  const s = Math.max(seLog, 1e-6);
  const logPriorMed = Math.log(priorMed);
  const log5 = Math.log(5);
  const log35 = Math.log(3.5);

  const lp = new Float64Array(STEP0_GRID_POINTS);
  let maxLp = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < STEP0_GRID_POINTS; i++) {
    const g = LOG_ERPM_GRID[i]!;
    const z = (lr - g) / s;
    const loglik = -((nu + 1) / 2) * Math.log1p((z * z) / nu);
    const pr = (g - logPriorMed) / priorSd;
    const logprior = -0.5 * pr * pr;
    const v = loglik + logprior;
    lp[i] = v;
    if (v > maxLp) maxLp = v;
  }

  let sumP = 0;
  let sumP5 = 0;
  let sumP35 = 0;
  for (let i = 0; i < STEP0_GRID_POINTS; i++) {
    const p = Math.exp(lp[i]! - maxLp);
    sumP += p;
    const g = LOG_ERPM_GRID[i]!;
    if (g >= log5) sumP5 += p;
    if (g >= log35) sumP35 += p;
  }

  return {
    pGe5: sumP5 / sumP,
    pGe35: sumP35 / sumP,
  };
}

export interface Step0DailyObservation {
  readonly dayInAdsenseTz: DayInAdsenseTz;
  /** US edge pageviews from the WORM log (GET, 200, no bots, no prefetch). */
  readonly usPageviews: number;
  /** Those of the pageviews above whose HTML carried ads. */
  readonly adsServedUsPageviews: number;
  /** AdSense estimated US earnings of the cohort's custom channel. */
  readonly estimatedEarningsUsd: number;
  /** Excluded from earnings and pageviews, for both cohorts. */
  readonly incidentDay: boolean;
}

export interface MonthlyIvtReconciliation {
  /** YYYY-MM in America/Los_Angeles. */
  readonly monthInAdsenseTz: string;
  readonly estimatedTotalUsd: number;
  readonly finalizedTotalUsd: number;
}

export interface Step0GateMetrics {
  /** Window day the figures cover: the deciding look, or the latest settled day. */
  readonly lookDay: number;
  readonly observedErpmUsd: number | null;
  readonly pGe5: number | null;
  readonly pGe35: number | null;
  readonly totalUsPvs: number;
  readonly qualifyingWeeks: number;
  /** Day 90, or later when incident days extended the window. */
  readonly finalDay: number;
  readonly ivtDeductionFlagged: boolean;
  readonly ivtDeductionPct: number;
}

/** PASS is the only outcome that passes; the other closed outcomes say why a cohort did not. */
export type Step0GateDecision = Step0GateMetrics &
  (
    | { readonly decision: "PASS"; readonly isInterim: boolean }
    | { readonly decision: "FAIL"; readonly isInterim: boolean; readonly reason: string }
    | { readonly decision: "NOT_MEASURED"; readonly reason: string }
    | { readonly decision: "POLICY_FAILURE"; readonly reason: string }
    | { readonly decision: "CONTINUE"; readonly reason: string }
  );

export interface EvaluateStep0GateInput {
  /** Every window day in order, starting on window day 0 (AdSense approval), with no gaps. */
  readonly observations: readonly Step0DailyObservation[];
  readonly monthlyReconciliations?: readonly MonthlyIvtReconciliation[];
  /** Set when AdSense disabled or restricted ads on this cohort's pages for a policy reason. */
  readonly policyFailureReason?: string;
  /** Optional AdSense site review history; triggers POLICY_FAILURE when the pre-registered hard stop trips. */
  readonly adsenseReviewAttempts?: readonly AdSenseReviewOutcome[];
  /**
   * Optional RFC 3339 UTC evaluation timestamp. When supplied, enforces an exact 72-hour elapsed IVT lag
   * from each day's end in America/Los_Angeles (handling PST/PDT DST transitions accurately).
   */
  readonly asOfUtc?: string;
}

const DAY_MS = 86_400_000;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const LA_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Exact UTC epoch ms of the end of `day` in America/Los_Angeles (= 00:00:00 local time on the next calendar day). */
export function adsenseDayEndUtcMs(day: DayInAdsenseTz): number {
  const nextDay = new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10);
  const nextUtcMidnight = Date.parse(`${nextDay}T00:00:00Z`);
  // America/Los_Angeles midnight is UTC+8h (PST) or UTC+7h (PDT); compute exact offset via Intl parts.
  const guess = nextUtcMidnight + 8 * 3_600_000;
  const parts = Object.fromEntries(LA_PARTS.formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const localAsUtc = Date.parse(`${parts["year"]}-${parts["month"]}-${parts["day"]}T${parts["hour"]}:${parts["minute"]}:${parts["second"]}Z`);
  const offsetMs = guess - localAsUtc;
  return nextUtcMidnight + offsetMs;
}

function assertObservations(observations: readonly Step0DailyObservation[]): void {
  observations.forEach((o, i) => {
    const previous = observations[i - 1];
    if (previous && Date.parse(o.dayInAdsenseTz) - Date.parse(previous.dayInAdsenseTz) !== DAY_MS) {
      throw new RangeError(`Observations must be contiguous days: ${previous.dayInAdsenseTz} is followed by ${o.dayInAdsenseTz}`);
    }
    for (const value of [o.usPageviews, o.adsServedUsPageviews, o.estimatedEarningsUsd]) {
      if (!Number.isFinite(value) || value < 0) throw new RangeError(`Invalid observation on ${o.dayInAdsenseTz}`);
    }
    if (!Number.isInteger(o.usPageviews) || !Number.isInteger(o.adsServedUsPageviews) || o.adsServedUsPageviews > o.usPageviews) {
      throw new RangeError(`Invalid pageview counts on ${o.dayInAdsenseTz}`);
    }
  });
}

/** More than 21 incident days extend the window day for day. Days in the extension can be incidents too. */
function effectiveFinalDay(settled: readonly Step0DailyObservation[]): number {
  let finalDay = STEP0_FINAL_LOOK_DAY;
  for (;;) {
    const incidents = settled.slice(0, finalDay).filter((o) => o.incidentDay).length;
    const next =
      incidents > STEP0_INCIDENT_EXTENSION_TRIGGER_DAYS
        ? Math.min(STEP0_INCIDENT_EXTENSION_CAP_DAY, STEP0_FINAL_LOOK_DAY + incidents)
        : STEP0_FINAL_LOOK_DAY;
    if (next === finalDay) return finalDay;
    finalDay = next;
  }
}

/** Finalized / estimated per month. Finalized figures can only take earnings away, so the ratio stops at 1. */
function ivtMultipliers(months: readonly MonthlyIvtReconciliation[]): {
  readonly byMonth: ReadonlyMap<string, number>;
  readonly deductionPct: number;
  readonly flagged: boolean;
} {
  const seenMonths = new Set<string>();
  const byMonth = new Map<string, number>();
  let estimated = 0;
  let deducted = 0;
  let flagged = false;
  for (const m of months) {
    if (
      !MONTH_RE.test(m.monthInAdsenseTz) ||
      !Number.isFinite(m.estimatedTotalUsd) ||
      !Number.isFinite(m.finalizedTotalUsd) ||
      m.estimatedTotalUsd < 0 ||
      m.finalizedTotalUsd < 0 ||
      seenMonths.has(m.monthInAdsenseTz)
    ) {
      throw new RangeError(`Invalid or duplicate monthly reconciliation for ${m.monthInAdsenseTz}`);
    }
    seenMonths.add(m.monthInAdsenseTz);
    if (m.estimatedTotalUsd === 0) {
      byMonth.set(m.monthInAdsenseTz, 1);
      continue;
    }
    const multiplier = Math.min(1, m.finalizedTotalUsd / m.estimatedTotalUsd);
    byMonth.set(m.monthInAdsenseTz, multiplier);
    estimated += m.estimatedTotalUsd;
    deducted += m.estimatedTotalUsd * (1 - multiplier);
    if ((1 - multiplier) * 100 > STEP0_IVT_FLAG_THRESHOLD_PCT) flagged = true;
  }
  return { byMonth, deductionPct: estimated > 0 ? (deducted / estimated) * 100 : 0, flagged };
}

function settledObservations(observations: readonly Step0DailyObservation[], asOfUtc?: string): readonly Step0DailyObservation[] {
  if (asOfUtc === undefined) {
    return observations.slice(0, Math.max(0, observations.length - STEP0_IVT_LAG_DAYS));
  }
  const asOfMs = Date.parse(asOfUtc);
  if (!RFC3339_UTC_RE.test(asOfUtc) || Number.isNaN(asOfMs)) {
    throw new RangeError(`Invalid RFC 3339 UTC timestamp for asOfUtc: '${asOfUtc}'`);
  }
  const minLagMs = STEP0_IVT_LAG_DAYS * DAY_MS;
  return observations.filter((o) => asOfMs - adsenseDayEndUtcMs(o.dayInAdsenseTz) >= minLagMs);
}

export function evaluateStep0Gate(input: EvaluateStep0GateInput): Step0GateDecision {
  assertObservations(input.observations);
  const settled = settledObservations(input.observations, input.asOfUtc);
  const finalDay = effectiveFinalDay(settled);
  const ivt = ivtMultipliers(input.monthlyReconciliations ?? []);

  // Weeks are fixed blocks of window days (R3.13), so an incident day adds zero to its own week.
  const clean = settled.map((o) => {
    const multiplier = ivt.byMonth.get(o.dayInAdsenseTz.slice(0, 7)) ?? 1;
    return o.incidentDay
      ? { earnings: 0, pvs: 0, adPvs: 0 }
      : { earnings: o.estimatedEarningsUsd * multiplier, pvs: o.usPageviews, adPvs: o.adsServedUsPageviews };
  });

  const measureAt = (lookDay: number): { readonly metrics: Step0GateMetrics; readonly measured: boolean } => {
    const window = clean.slice(0, lookDay);
    const totalUsPvs = window.reduce((sum, d) => sum + d.pvs, 0);
    const base = { lookDay, totalUsPvs, finalDay, ivtDeductionFlagged: ivt.flagged, ivtDeductionPct: ivt.deductionPct };
    if (lookDay < 14 || totalUsPvs === 0) {
      return { metrics: { ...base, observedErpmUsd: null, pGe5: null, pGe35: null, qualifyingWeeks: 0 }, measured: false };
    }
    const pvs = window.map((d) => d.pvs);
    const stats = weeklyStats(window.map((d) => d.earnings), pvs, lookDay);
    const adWeeks = weeklyStats(window.map((d) => d.adPvs), pvs, lookDay).weeklyEarnings;
    const qualifyingWeeks = stats.weeklyPvs.filter((p, w) => p >= STEP0_MIN_WEEK_US_PVS && adWeeks[w]! > 0).length;
    return {
      metrics: {
        ...base,
        observedErpmUsd: stats.rHatPerPv * 1000,
        ...posteriorProbs(stats.rHatPerPv, stats.seLog, stats.kWeeks),
        qualifyingWeeks,
      },
      measured: totalUsPvs >= STEP0_MIN_US_PVS && qualifyingWeeks >= STEP0_MIN_QUALIFYING_WEEKS,
    };
  };

  const reviewStop = input.adsenseReviewAttempts !== undefined ? evaluateAdSenseReviewPolicyStop(input.adsenseReviewAttempts) : null;
  const effectivePolicyFailure = input.policyFailureReason ?? (reviewStop?.status === "POLICY_STOP" ? reviewStop.reason ?? undefined : undefined);

  if (effectivePolicyFailure !== undefined) {
    const { metrics } = measureAt(settled.length);
    return { ...metrics, decision: "POLICY_FAILURE", reason: effectivePolicyFailure };
  }

  for (const lookDay of STEP0_INTERIM_LOOK_DAYS) {
    if (lookDay > settled.length) break;
    const { measured, metrics } = measureAt(lookDay);
    if (!measured || metrics.pGe5 === null) continue;
    if (metrics.pGe5 >= STEP0_INTERIM_PASS_P5) return { ...metrics, decision: "PASS", isInterim: true };
    if (metrics.pGe5 <= STEP0_INTERIM_FAIL_P5) {
      return {
        ...metrics,
        decision: "FAIL",
        isInterim: true,
        reason: `P(eRPM >= $5) = ${metrics.pGe5.toFixed(4)} is at or below ${STEP0_INTERIM_FAIL_P5.toFixed(2)}`,
      };
    }
  }

  if (settled.length < finalDay) {
    const { metrics } = measureAt(settled.length);
    return { ...metrics, decision: "CONTINUE", reason: `Day ${settled.length} of ${finalDay}; no look has decided yet` };
  }

  const { measured, metrics } = measureAt(finalDay);
  if (!measured || metrics.pGe5 === null || metrics.pGe35 === null) {
    return {
      ...metrics,
      decision: "NOT_MEASURED",
      reason: `NOT MEASURED (traffic): ${metrics.totalUsPvs} US pageviews (need ${STEP0_MIN_US_PVS}) and ${metrics.qualifyingWeeks} qualifying weeks (need ${STEP0_MIN_QUALIFYING_WEEKS})`,
    };
  }
  if (metrics.pGe5 >= STEP0_FINAL_PASS_P5 && metrics.pGe35 >= STEP0_FINAL_PASS_P35) {
    return { ...metrics, decision: "PASS", isInterim: false };
  }
  return {
    ...metrics,
    decision: "FAIL",
    isInterim: false,
    reason: `Final hurdle missed: P(>=5) = ${metrics.pGe5.toFixed(4)} (need ${STEP0_FINAL_PASS_P5.toFixed(2)}), P(>=3.5) = ${metrics.pGe35.toFixed(4)} (need ${STEP0_FINAL_PASS_P35.toFixed(2)})`,
  };
}
