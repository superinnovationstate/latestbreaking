import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { parseDayInAdsenseTz } from "../../contracts/src/types.ts";
import {
  adsenseDayEndUtcMs,
  evaluateAdSenseReviewPolicyStop,
  evaluateStep0Gate,
  posteriorProbs,
  weeklyStats,
  type Step0DailyObservation,
} from "../src/index.ts";

describe("@latestbreaking/step0-gate — Verbatim Python Cross-Verification & Gate Logic", () => {
  it("matches verbatim step0/step0_sim.py within < 1e-12 across all 6 pre-registered look days and degenerate edge cases (prior_med=1.8, prior_sd=1.0)", () => {
    const cases = [
      {
        name: "day60_strong_erpm",
        n: 60,
        pvs: Array.from({ length: 60 }, (_, i) => 120 + (i % 7) * 15 + Math.floor(i * 1.4)),
        earnings: Array.from({ length: 60 }, (_, i) => (120 + (i % 7) * 15 + Math.floor(i * 1.4)) * (0.0058 + (i % 5) * 0.0004)),
      },
      {
        name: "day67_low_erpm",
        n: 67,
        pvs: Array.from({ length: 67 }, (_, i) => 200 + (i % 6) * 20),
        earnings: Array.from({ length: 67 }, (_, i) => (200 + (i % 6) * 20) * (0.0019 + (i % 3) * 0.0002)),
      },
      {
        name: "day74_mid_erpm",
        n: 74,
        pvs: Array.from({ length: 74 }, (_, i) => 110 + (i % 5) * 13),
        earnings: Array.from({ length: 74 }, (_, i) => (110 + (i % 5) * 13) * (0.0049 + (i % 4) * 0.0003)),
      },
      {
        name: "day81_high_variance",
        n: 81,
        pvs: Array.from({ length: 81 }, (_, i) => 95 + (i % 9) * 17),
        earnings: Array.from({ length: 81 }, (_, i) => (95 + (i % 9) * 17) * (0.0035 + ((i * 3) % 7) * 0.0009)),
      },
      {
        name: "day88_pre_final",
        n: 88,
        pvs: Array.from({ length: 88 }, (_, i) => 140 + (i % 8) * 11),
        earnings: Array.from({ length: 88 }, (_, i) => (140 + (i % 8) * 11) * (0.0051 + (i % 6) * 0.0002)),
      },
      {
        name: "day90_borderline_erpm",
        n: 90,
        pvs: Array.from({ length: 90 }, (_, i) => 80 + (i % 11) * 9),
        earnings: Array.from({ length: 90 }, (_, i) => (80 + (i % 11) * 9) * (0.0044 + ((i * 7) % 9) * 0.00025)),
      },
      {
        name: "constant_erpm_zero_variance",
        n: 60,
        pvs: Array.from({ length: 60 }, () => 150),
        earnings: Array.from({ length: 60 }, () => 150 * 0.006),
      },
      {
        name: "all_zero_earnings",
        n: 60,
        pvs: Array.from({ length: 60 }, () => 150),
        earnings: Array.from({ length: 60 }, () => 0),
      },
      {
        name: "all_zero_pvs",
        n: 14,
        pvs: Array.from({ length: 14 }, () => 0),
        earnings: Array.from({ length: 14 }, () => 0),
      },
    ];

    const pyScript = `
import json, sys, numpy as np
sys.path.insert(0, "step0")
import step0_sim

payload = json.loads(sys.stdin.read())
out = []
for c in payload:
    E = np.array([c["earnings"]], dtype=float)
    P = np.array([c["pvs"]], dtype=float)
    r, se_log, K, SP = step0_sim.weekly_stats(E, P, c["n"])
    p5, p35 = step0_sim.posterior_probs(r, se_log, K, prior_med=1.8, prior_sd=1.0)
    out.append({
        "name": c["name"],
        "r": float(r[0]),
        "se_log": float(se_log[0]),
        "K": int(K),
        "SP": float(SP[0]),
        "p5": float(p5[0]),
        "p35": float(p35[0]),
    })
print(json.dumps(out))
`;

    const stdout = execFileSync(
      "uv",
      ["run", "--project", "step0", "--frozen", "python", "-c", pyScript],
      {
        cwd: path.resolve(process.cwd()),
        input: JSON.stringify(cases),
        encoding: "utf8",
      },
    );

    const pyResults = JSON.parse(stdout) as Array<{
      name: string;
      r: number;
      se_log: number;
      K: number;
      SP: number;
      p5: number;
      p35: number;
    }>;

    assert.equal(pyResults.length, cases.length);
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i]!;
      const py = pyResults[i]!;
      const tsStats = weeklyStats(c.earnings, c.pvs, c.n);
      const tsPost = posteriorProbs(tsStats.rHatPerPv, tsStats.seLog, tsStats.kWeeks, 1.8, 1.0);

      assert.equal(tsStats.kWeeks, py.K, `${c.name}: K mismatch`);
      assert.ok(Math.abs(tsStats.rHatPerPv - py.r) < 1e-12, `${c.name}: r diff=${Math.abs(tsStats.rHatPerPv - py.r)}`);
      assert.ok(Math.abs(tsStats.seLog - py.se_log) < 1e-12, `${c.name}: seLog diff=${Math.abs(tsStats.seLog - py.se_log)}`);
      assert.ok(Math.abs(tsStats.totalPvs - py.SP) < 1e-12, `${c.name}: SP diff`);
      assert.ok(Math.abs(tsPost.pGe5 - py.p5) < 1e-12, `${c.name}: p5 diff=${Math.abs(tsPost.pGe5 - py.p5)}`);
      assert.ok(Math.abs(tsPost.pGe35 - py.p35) < 1e-12, `${c.name}: p35 diff=${Math.abs(tsPost.pGe35 - py.p35)}`);
    }
  });

  /** `erpmOn(i)` gives the day's eRPM; the default overrides nothing else. */
  const makeSeries = (
    days: number,
    pvsPerDay: number,
    erpmOn: (day: number) => number,
    override: (day: number) => Partial<Step0DailyObservation> = () => ({}),
  ): Step0DailyObservation[] =>
    Array.from({ length: days }, (_, i) => ({
      dayInAdsenseTz: parseDayInAdsenseTz(new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)),
      usPageviews: pvsPerDay,
      adsServedUsPageviews: pvsPerDay,
      estimatedEarningsUsd: (pvsPerDay / 1000) * (erpmOn(i) + ((i % 3) - 1) * 0.25),
      incidentDay: false,
      ...override(i),
    }));

  it("waits out the 72h IVT lag before the first look", () => {
    const early = evaluateStep0Gate({ observations: makeSeries(62, 200, () => 7.5) });
    assert.equal(early.decision, "CONTINUE");
    assert.equal(early.lookDay, 59);
    const pass = evaluateStep0Gate({ observations: makeSeries(63, 200, () => 7.5) });
    assert.equal(pass.decision, "PASS");
    assert.equal(pass.lookDay, 60);
    const fail = evaluateStep0Gate({ observations: makeSeries(63, 200, () => 1.5) });
    assert.equal(fail.decision, "FAIL");
    assert.equal(fail.lookDay, 60);
  });

  it("enforces an exact 72-hour IVT lag across America/Los_Angeles DST transitions", () => {
    // 2027-03-14 is Spring Forward in America/Los_Angeles (23-hour day).
    // End of 2027-03-13 is 2027-03-14 00:00 PST = 2027-03-14T08:00:00Z.
    // End of 2027-03-14 is 2027-03-15 00:00 PDT = 2027-03-15T07:00:00Z.
    assert.equal(adsenseDayEndUtcMs(parseDayInAdsenseTz("2027-03-13")), Date.parse("2027-03-14T08:00:00Z"));
    assert.equal(adsenseDayEndUtcMs(parseDayInAdsenseTz("2027-03-14")), Date.parse("2027-03-15T07:00:00Z"));
    // 2027-11-07 is Fall Back in America/Los_Angeles (25-hour day).
    assert.equal(adsenseDayEndUtcMs(parseDayInAdsenseTz("2027-11-06")), Date.parse("2027-11-07T07:00:00Z"));
    assert.equal(adsenseDayEndUtcMs(parseDayInAdsenseTz("2027-11-07")), Date.parse("2027-11-08T08:00:00Z"));

    // 60 days ending on 2027-03-13 (starts 2027-01-13) + 3 provisional days (Mar 14, 15, 16) = 63 observations.
    const startMs = Date.UTC(2027, 0, 13);
    const dstSeries: Step0DailyObservation[] = Array.from({ length: 63 }, (_, i) => ({
      dayInAdsenseTz: parseDayInAdsenseTz(new Date(startMs + i * 86_400_000).toISOString().slice(0, 10)),
      usPageviews: 200,
      adsServedUsPageviews: 200,
      estimatedEarningsUsd: (200 / 1000) * (7.5 + ((i % 3) - 1) * 0.25),
      incidentDay: false,
    }));
    assert.equal(dstSeries[59]!.dayInAdsenseTz, "2027-03-13");
    // At 2027-03-17T07:30:00Z (00:30 PDT), LA calendar is 3 days past Mar 13, but only 71.5 real hours have elapsed!
    const tooEarly = evaluateStep0Gate({ observations: dstSeries, asOfUtc: "2027-03-17T07:30:00Z" });
    assert.equal(tooEarly.decision, "CONTINUE");
    assert.equal(tooEarly.lookDay, 59);
    // At 2027-03-17T08:00:00Z (01:00 PDT), exactly 72.0 real hours have elapsed since Mar 13 ended.
    const settled = evaluateStep0Gate({ observations: dstSeries, asOfUtc: "2027-03-17T08:00:00Z" });
    assert.equal(settled.decision, "PASS");
    assert.equal(settled.lookDay, 60);
    assert.throws(() => evaluateStep0Gate({ observations: dstSeries, asOfUtc: "2027-03-17" }), /Invalid RFC 3339/);
  });

  it("keeps the first look's decision however late the evaluator runs", () => {
    // Strong until day 60, then worthless. The day-60 PASS stands on every later run, look day or not.
    const series = makeSeries(93, 200, (d) => (d < 60 ? 7.5 : 0.5));
    for (const days of [63, 65, 70, 84, 93]) {
      const g = evaluateStep0Gate({ observations: series.slice(0, days) });
      assert.equal(g.decision, "PASS", `${days} days`);
      assert.equal(g.lookDay, 60, `${days} days`);
    }
    const weakThenStrong = makeSeries(93, 200, (d) => (d < 60 ? 1.5 : 40));
    assert.equal(evaluateStep0Gate({ observations: weakThenStrong }).decision, "FAIL");
  });

  it("returns NOT_MEASURED, never PASS or FAIL, when traffic is too thin", () => {
    const lowPv = evaluateStep0Gate({ observations: makeSeries(93, 30, () => 8) });
    assert.equal(lowPv.decision, "NOT_MEASURED");
    assert.match(lowPv.reason, /4000/);
    // 4,200 pageviews in 6 weeks: enough pageviews, not enough weeks.
    const fewWeeks = evaluateStep0Gate({
      observations: makeSeries(93, 100, () => 8, (d) => (d < 42 ? {} : { usPageviews: 1, adsServedUsPageviews: 1, estimatedEarningsUsd: 0 })),
    });
    assert.equal(fewWeeks.decision, "NOT_MEASURED");
    // Weeks without a single ad-bearing pageview do not count.
    const noAds = evaluateStep0Gate({ observations: makeSeries(93, 200, () => 8, () => ({ adsServedUsPageviews: 0 })) });
    assert.equal(noAds.decision, "NOT_MEASURED");
    assert.equal(noAds.qualifyingWeeks, 0);
  });

  it("returns POLICY_FAILURE whatever the eRPM", () => {
    const g = evaluateStep0Gate({ observations: makeSeries(93, 200, () => 9), policyFailureReason: "ad serving disabled" });
    assert.equal(g.decision, "POLICY_FAILURE");
  });

  it("enforces the AdSense policy hard-stop rule (2 consecutive remediated or 3 total low-value rejections)", () => {
    assert.equal(evaluateAdSenseReviewPolicyStop([]).status, "CAN_REAPPLY");
    assert.equal(
      evaluateAdSenseReviewPolicyStop([{ reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "approved" }]).status,
      "APPROVED",
    );
    // 1 initial + 1 remediated low_value_content -> still allowed to reapply once more.
    const twoTotalOneRemediated = evaluateAdSenseReviewPolicyStop([
      { reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: false },
      { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
    ]);
    assert.equal(twoTotalOneRemediated.status, "CAN_REAPPLY");
    assert.equal(twoTotalOneRemediated.totalLowValueRejections, 2);
    assert.equal(twoTotalOneRemediated.currentConsecutiveRemediatedLowValue, 1);

    // 2 consecutive remediated low_value_content -> POLICY_STOP (even with only 2 total!).
    const twoConsec = evaluateAdSenseReviewPolicyStop([
      { reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
    ]);
    assert.equal(twoConsec.status, "POLICY_STOP");
    assert.match(twoConsec.reason!, /2 consecutive remediated/);

    // Once tripped, POLICY_STOP remains latched even if an approval attempt is appended later.
    const latched = evaluateAdSenseReviewPolicyStop([
      { reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      { reviewedAtUtc: "2027-01-20T12:00:00Z", outcome: "approved" },
    ]);
    assert.equal(latched.status, "POLICY_STOP");

    // 3 non-consecutive total low_value_content rejections (interleaved with other_policy) -> POLICY_STOP.
    const threeTotal = evaluateAdSenseReviewPolicyStop([
      { reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      { reviewedAtUtc: "2027-01-05T12:00:00Z", outcome: "rejected", reason: "other_policy", afterRemediation: true },
      { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      { reviewedAtUtc: "2027-01-15T12:00:00Z", outcome: "rejected", reason: "other_policy", afterRemediation: true },
      { reviewedAtUtc: "2027-01-20T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
    ]);
    assert.equal(threeTotal.status, "POLICY_STOP");
    assert.match(threeTotal.reason!, /3 total/);

    // Passing a hard-stopped review history into evaluateStep0Gate forces POLICY_FAILURE regardless of eRPM.
    const gated = evaluateStep0Gate({
      observations: makeSeries(93, 200, () => 9),
      adsenseReviewAttempts: [
        { reviewedAtUtc: "2027-01-01T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
        { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      ],
    });
    assert.equal(gated.decision, "POLICY_FAILURE");
    assert.match(gated.reason, /2 consecutive remediated/);

    // Rejects malformed or out-of-order review timestamps.
    assert.throws(
      () => evaluateAdSenseReviewPolicyStop([{ reviewedAtUtc: "2027-01-01", outcome: "approved" }]),
      /Invalid RFC 3339/,
    );
    assert.throws(
      () =>
        evaluateAdSenseReviewPolicyStop([
          { reviewedAtUtc: "2027-01-10T12:00:00Z", outcome: "approved" },
          { reviewedAtUtc: "2027-01-05T12:00:00Z", outcome: "approved" },
        ]),
      /chronological/,
    );
  });

  it("extends the final day day for day after more than 21 incident days, up to day 120", () => {
    const incidentsBefore = (n: number) => (d: number): Partial<Step0DailyObservation> => ({ incidentDay: d < n });
    const undecided = (): number => 4.6;
    const at = (settledDays: number, incidents: number) =>
      evaluateStep0Gate({ observations: makeSeries(settledDays + 3, 30, undecided, incidentsBefore(incidents)) });
    assert.equal(at(90, 21).finalDay, 90);
    assert.equal(at(90, 21).decision, "NOT_MEASURED");
    assert.equal(at(90, 22).finalDay, 112);
    assert.equal(at(111, 22).decision, "CONTINUE");
    assert.equal(at(112, 22).decision, "NOT_MEASURED");
    assert.equal(at(120, 80).finalDay, 120);
    // Incidents inside the extension extend it again: 22 before day 90 and 3 more on days 100-102.
    const late = evaluateStep0Gate({
      observations: makeSeries(123, 30, undecided, (d) => ({ incidentDay: d < 22 || (d >= 100 && d < 103) })),
    });
    assert.equal(late.finalDay, 115);
  });

  it("removes incident days from both earnings and pageviews", () => {
    const g = evaluateStep0Gate({
      observations: makeSeries(63, 200, () => 7.5, (d) => (d === 5 ? { incidentDay: true, estimatedEarningsUsd: 9999 } : {})),
    });
    assert.equal(g.totalUsPvs, 59 * 200);
    assert.ok(g.observedErpmUsd !== null && g.observedErpmUsd < 8);
  });

  it("applies the month-end IVT deduction, flags more than 10%, handles zero estimated months, and never adds earnings", () => {
    const observations = makeSeries(93, 150, () => 5.2);
    const january = (finalizedTotalUsd: number) =>
      evaluateStep0Gate({ observations, monthlyReconciliations: [{ monthInAdsenseTz: "2027-01", estimatedTotalUsd: 25, finalizedTotalUsd }] });
    const none = january(25);
    const deducted = january(21);
    assert.equal(deducted.ivtDeductionFlagged, true);
    assert.ok(Math.abs(deducted.ivtDeductionPct - 16) < 1e-9);
    assert.ok(deducted.observedErpmUsd! < none.observedErpmUsd!);
    assert.equal(january(22.5).ivtDeductionFlagged, false, "exactly 10% is not above 10%");
    assert.equal(january(40).observedErpmUsd, none.observedErpmUsd, "finalized above estimated adds nothing");
    // Zero-estimated month must not divide by zero or produce NaN.
    const zeroMonth = evaluateStep0Gate({
      observations,
      monthlyReconciliations: [{ monthInAdsenseTz: "2027-01", estimatedTotalUsd: 0, finalizedTotalUsd: 0 }],
    });
    assert.equal(zeroMonth.ivtDeductionPct, 0);
    assert.equal(zeroMonth.ivtDeductionFlagged, false);
    assert.ok(Number.isFinite(zeroMonth.observedErpmUsd!));
  });

  it("applies the final hurdle on day 90: P5 >= 0.50 and P35 >= 0.95", () => {
    const pass = evaluateStep0Gate({ observations: makeSeries(93, 200, (d) => 5.12 + (Math.floor(d / 7) % 2 === 0 ? 1.4 : -1.4)) });
    assert.equal(pass.decision, "PASS");
    assert.equal(pass.isInterim, false);
    assert.equal(pass.lookDay, 90);
    const fail = evaluateStep0Gate({ observations: makeSeries(93, 200, (d) => 4.8 + (Math.floor(d / 7) % 2 === 0 ? 1.4 : -1.4)) });
    assert.equal(fail.decision, "FAIL");
    assert.equal(fail.isInterim, false);
    // P5 alone is not enough: this cohort clears 0.50 and misses only the 0.95 floor on P35.
    const volatile = evaluateStep0Gate({ observations: makeSeries(93, 200, (d) => 5.25 + (Math.floor(d / 7) % 2 === 0 ? 5 : -5)) });
    assert.ok(volatile.pGe5! >= 0.5 && volatile.pGe35! < 0.95, `P5 ${volatile.pGe5}, P35 ${volatile.pGe35}`);
    assert.equal(volatile.decision, "FAIL");
  });

  it("refuses gaps, negative/non-finite values, impossible ad PV counts, and duplicate or invalid months", () => {
    const series = makeSeries(63, 200, () => 7.5);
    assert.throws(() => evaluateStep0Gate({ observations: series.filter((_, i) => i !== 30) }), /contiguous/);
    assert.throws(() => evaluateStep0Gate({ observations: makeSeries(20, 200, () => 5, () => ({ usPageviews: -1 })) }), /Invalid observation/);
    assert.throws(() => evaluateStep0Gate({ observations: makeSeries(20, 200, () => 5, () => ({ adsServedUsPageviews: 201 })) }), /Invalid pageview/);
    const month = { monthInAdsenseTz: "2027-01", estimatedTotalUsd: 1, finalizedTotalUsd: 1 };
    assert.throws(() => evaluateStep0Gate({ observations: series, monthlyReconciliations: [month, month] }), /duplicate/);
    // Duplicate after a zero-estimated month must also be rejected!
    assert.throws(
      () =>
        evaluateStep0Gate({
          observations: series,
          monthlyReconciliations: [{ monthInAdsenseTz: "2027-01", estimatedTotalUsd: 0, finalizedTotalUsd: 0 }, month],
        }),
      /duplicate/,
    );
    assert.throws(
      () =>
        evaluateStep0Gate({
          observations: series,
          monthlyReconciliations: [{ monthInAdsenseTz: "2027-01", estimatedTotalUsd: Number.POSITIVE_INFINITY, finalizedTotalUsd: 1 }],
        }),
      /Invalid or duplicate/,
    );
    assert.throws(
      () =>
        evaluateStep0Gate({
          observations: series,
          monthlyReconciliations: [{ monthInAdsenseTz: "2027-13", estimatedTotalUsd: 1, finalizedTotalUsd: 1 }],
        }),
      /Invalid or duplicate/,
    );
    assert.throws(() => weeklyStats(Array(14).fill(NaN), Array(14).fill(100), 14), /finite non-negative/);
    assert.throws(() => weeklyStats(Array(14).fill(1), Array(14).fill(-5), 14), /finite non-negative/);
    assert.throws(() => weeklyStats(Array(15).fill(1), Array(15).fill(100), 14.5), /integer/);
    assert.throws(() => posteriorProbs(Number.NaN, 0.1, 8), /finite non-negative/);
    assert.throws(() => posteriorProbs(0.005, -0.1, 8), /finite non-negative/);
    assert.throws(() => posteriorProbs(0.005, 0.1, 1), /kWeeks >= 2/);
    assert.throws(() => posteriorProbs(0.005, 0.1, 8, 0, 1), /finite positive/);
  });
});
