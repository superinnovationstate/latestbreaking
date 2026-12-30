import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDayInAdsenseTz } from "../../contracts/src/types.ts";
import { buildPvLogRecord } from "../../../edge/worker/src/logpush.ts";
import {
  aggregateLogpushNdjson,
  buildStep0TelemetryReport,
  evaluateLiveDay0Readiness,
  formatStep0ReportMarkdown,
  pagesPerSession,
  summarizeGscFutures,
  verifyAdUnitChannelBijection,
  type AdSenseReportResponse,
  type Step0ChannelConfig,
} from "../src/index.ts";

const ORIGIN = "https://latestbreaking.com";
const UTILITY = "/tools/federal-income-tax-brackets";
const NEWS = "/news/cpi-november-2026";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const DAY_MS = 86_400_000;

const CHANNEL_CFG: Step0ChannelConfig = {
  toolsChannelId: "ch-tools",
  newsChannelId: "ch-news",
  utilityAdUnitIds: ["rail-u", "mob-u"],
  newsAdUnitIds: ["rail-n", "mob-n"],
  utilityUrlChannelIds: ["url-u1", "url-u2"],
  newsUrlChannelIds: ["url-n1"],
};

/** A log line written by the real Worker code, so the writer and the reader cannot drift apart. */
function pv(options: {
  readonly path: string;
  readonly now: string;
  readonly country?: string;
  readonly method?: string;
  readonly status?: number;
  readonly referrer?: string;
  readonly adsServed?: boolean;
  readonly ua?: string;
  readonly query?: string;
}): string {
  const headers = new Headers({ "User-Agent": options.ua ?? BROWSER_UA });
  if (options.referrer) headers.set("Referer", options.referrer);
  return JSON.stringify(
    buildPvLogRecord({
      request: new Request(`${ORIGIN}${options.path}${options.query ?? ""}`, { method: options.method ?? "GET", headers }),
      canonicalHost: "latestbreaking.com",
      pathname: options.path,
      country: options.country ?? "US",
      status: options.status ?? 200,
      adsServed: options.adsServed ?? false,
      rdpApplied: false,
      now: new Date(options.now),
    }),
  );
}

const report = (columns: readonly string[], rows: readonly (readonly string[])[]): AdSenseReportResponse => ({
  reportingTimeZone: "GOOGLE_TIME_ZONE",
  headers: columns.map((name) => ({ name, type: name === "ESTIMATED_EARNINGS" ? "METRIC_CURRENCY" : "DIMENSION" })),
  rows: rows.map((cells) => ({ cells: cells.map((value) => ({ value })) })),
});

const CLEAN_BIJECTION = report(
  ["CUSTOM_CHANNEL_ID", "AD_UNIT_ID"],
  [["ch-tools", "rail-u"], ["ch-tools", "mob-u"], ["ch-news", "rail-n"], ["ch-news", "mob-n"]],
);

describe("Step 0 edge log aggregation (CRIT-07)", () => {
  const now = "2027-01-02T07:30:00Z"; // still 1 January in Los Angeles

  it("counts only eligible US pageviews, on the Los Angeles day", () => {
    const { days, rejectedLines } = aggregateLogpushNdjson([
      [
        pv({ path: UTILITY, now, adsServed: true }),
        pv({ path: UTILITY, now }),
        pv({ path: NEWS, now }),
        pv({ path: "/about", now }),
        pv({ path: UTILITY, now, country: "DE" }),
        pv({ path: UTILITY, now, method: "HEAD" }),
        pv({ path: UTILITY, now, status: 304 }),
        pv({ path: UTILITY, now, ua: "Googlebot/2.1" }),
      ].join("\n"),
    ]);
    assert.equal(rejectedLines, 0);
    assert.equal(days.length, 1);
    const day = days[0]!;
    assert.equal(day.dayInAdsenseTz, "2027-01-01");
    assert.equal(day.utility.usPvs, 2);
    assert.equal(day.utility.adsServedUsPvs, 1);
    assert.equal(day.news.usPvs, 1);
    assert.equal(day.neutralUsPvs, 1);
    assert.equal(day.excludedEvents, 4);
    assert.equal(day.byPathUsPvs[UTILITY], 2);
  });

  it("unwraps Workers trace events, skips other console output, and deduplicates overlapping replays", () => {
    const line = pv({ path: UTILITY, now });
    const envelopeRay = JSON.stringify({
      Outcome: "ok",
      EventTimestampMs: 1_798_875_000_000,
      Event: { RayID: "8f1234567890abcd-LAX" },
      Logs: [
        { Level: "log", Message: [line] },
        { Level: "warn", Message: ['{"event":"lb_security","kind":"ads_refused"}', "plain text"] },
      ],
    });
    const envelopeTsOnly = JSON.stringify({
      Outcome: "ok",
      EventTimestampMs: 1_798_875_000_123,
      Logs: [{ Level: "log", Message: [pv({ path: NEWS, now })] }],
    });
    // Replay both envelopes in a second overlapping R2 batch chunk.
    const result = aggregateLogpushNdjson([`${envelopeRay}\n${envelopeTsOnly}`, `${envelopeRay}\n${envelopeTsOnly}`]);
    assert.equal(result.days[0]!.utility.usPvs, 1);
    assert.equal(result.days[0]!.news.usPvs, 1);
    assert.equal(result.deduplicatedEvents, 2);
    assert.equal(result.rejectedLines, 0);
  });

  it("counts lines that are broken, old, tampered with PII/unknown fields, malformed envelopes, or contradict themselves", () => {
    const good = JSON.parse(pv({ path: UTILITY, now })) as Record<string, unknown>;
    const calcTampered = {
      ...good,
      path: "/tools/calc/federal-income-tax-brackets/frame.html",
      cohort: "neutral",
      us_pv_eligible: true,
    };
    const lines = [
      "not json",
      JSON.stringify({ ...good, v: 1 }),
      JSON.stringify({ ...good, cohort: "news" }),
      JSON.stringify({ ...good, day_in_adsense_tz: "2027-01-02" }),
      JSON.stringify({ ...good, ip: "1.2.3.4" }),
      JSON.stringify({ ...good, status: 200.5 }),
      JSON.stringify({ ...good, entry_source: "search", same_origin_ref_path: "/tools/" }),
      JSON.stringify({ Outcome: "ok", EventTimestampMs: -5, Logs: [{ Message: [pv({ path: UTILITY, now })] }] }),
      JSON.stringify({ Outcome: "ok", RayID: "", Logs: [{ Message: [pv({ path: UTILITY, now })] }] }),
      JSON.stringify(calcTampered),
    ];
    const result = aggregateLogpushNdjson([lines.join("\n")]);
    assert.equal(result.rejectedLines, 9);
    assert.equal(result.days.length, 1);
    assert.equal(result.days[0]!.neutralUsPvs, 0, "calc iframe must never count as a PV even if writer marked eligible");
    assert.equal(result.days[0]!.excludedEvents, 1);
  });

  it("derives sources from the referrer host and pages per session from same-origin paths", () => {
    const { days } = aggregateLogpushNdjson([
      [
        pv({ path: UTILITY, now, referrer: "https://www.google.com/" }),
        pv({ path: UTILITY, now, referrer: "https://news.ycombinator.com/item?id=1" }),
        pv({ path: UTILITY, now, referrer: "https://old.reddit.com/r/tax" }),
        pv({ path: UTILITY, now, referrer: "https://notreddit.com/" }),
        pv({ path: UTILITY, now, query: "?src=alert" }),
        pv({ path: UTILITY, now }),
        pv({ path: UTILITY, now, referrer: `${ORIGIN}/tools/` }),
        pv({ path: UTILITY, now, referrer: `${ORIGIN}/tools/estimated-tax-safe-harbor?q=secret` }),
      ].join("\n"),
    ]);
    const { utility } = days[0]!;
    assert.deepEqual(utility.sourceMix, { search: 1, hacker_news: 1, reddit: 1, other: 1, email_alert: 1, none_direct: 1 });
    assert.equal(utility.entries, 7);
    assert.equal(utility.internalPvs, 1);
    assert.equal(pagesPerSession([utility]), 8 / 7);
  });
});

describe("T-61 channel and ad unit bijection", () => {
  it("accepts the exact mapping and names every kind of mismatch", () => {
    assert.deepEqual(verifyAdUnitChannelBijection(CLEAN_BIJECTION, CHANNEL_CFG), { ok: true, errors: [] });
    const errorsFor = (rows: readonly (readonly string[])[]): string =>
      verifyAdUnitChannelBijection(report(["CUSTOM_CHANNEL_ID", "AD_UNIT_ID"], rows), CHANNEL_CFG).errors.join("\n");
    assert.match(errorsFor([["ch-tools", "rail-n"]]), /CROSS-COHORT LEAK/);
    assert.match(errorsFor([["ch-tools", "rail-x"]]), /UNMAPPED UNIT/);
    assert.match(errorsFor([["ch-other", "rail-u"]]), /UNKNOWN CHANNEL/);
    assert.match(errorsFor([["ch-tools", "rail-u"]]), /MISSING UNIT: 'mob-n'/);
    assert.match(
      errorsFor([["ch-tools", "rail-u"], ["ch-tools", "rail-u"], ["ch-tools", "mob-u"], ["ch-news", "rail-n"], ["ch-news", "mob-n"]]),
      /DUPLICATE MAPPING/,
    );
    assert.equal(
      verifyAdUnitChannelBijection(CLEAN_BIJECTION, { ...CHANNEL_CFG, utilityAdUnitIds: [] }).ok,
      false,
    );
    assert.match(
      verifyAdUnitChannelBijection(CLEAN_BIJECTION, { ...CHANNEL_CFG, newsUrlChannelIds: ["url-u1"] }).errors.join("\n"),
      /URL_CHANNEL_ID 'url-u1'/,
    );
  });

  it("refuses a report whose time zone is wrong or missing (HIGH-08)", () => {
    const { reportingTimeZone: _zone, ...unlabelled } = CLEAN_BIJECTION;
    assert.equal(verifyAdUnitChannelBijection(unlabelled, CHANNEL_CFG).ok, false);
    assert.equal(verifyAdUnitChannelBijection({ ...CLEAN_BIJECTION, reportingTimeZone: "ACCOUNT_TIME_ZONE" }, CHANNEL_CFG).ok, false);
  });
});

describe("Step 0 daily report", () => {
  const START = parseDayInAdsenseTz("2027-01-01");
  const dayAt = (i: number): string => new Date(Date.parse(START) + i * DAY_MS).toISOString().slice(0, 10);

  /** 93 days: utility at $7.50 and news at $2.10 per 1,000. `edit` changes one day's figures. */
  function build(
    edit: (day: number) => {
      readonly account?: number;
      readonly tools?: number;
      readonly news?: number;
      readonly urlTools?: number;
      readonly urlNews?: number;
      readonly extraChannel?: readonly [string, number];
      readonly extraUrl?: readonly [string, number];
      readonly noLogs?: boolean;
    } = () => ({}),
    extra: Partial<Parameters<typeof buildStep0TelemetryReport>[0]> = {},
  ) {
    const counts = { usPvs: 100, adsServedUsPvs: 100, entries: 80, internalPvs: 20, sourceMix: { search: 80 } };
    const days = [];
    const account: string[][] = [];
    const channels: string[][] = [];
    const urls: string[][] = [];
    for (let i = 0; i < 93; i++) {
      const day = dayAt(i);
      const e = edit(i);
      const tools = e.tools ?? 0.75;
      const news = e.news ?? 0.21;
      if (!e.noLogs) {
        days.push({ dayInAdsenseTz: parseDayInAdsenseTz(day), utility: counts, news: counts, neutralUsPvs: 10, excludedEvents: 5, byPathUsPvs: {} });
      }
      account.push([day, "US", String(e.account ?? tools + news)], [day, "CA", "3.00"]);
      channels.push([day, "US", "ch-tools", String(tools)], [day, "US", "ch-news", String(news)]);
      if (e.extraChannel) channels.push([day, "US", e.extraChannel[0], String(e.extraChannel[1])]);
      urls.push([day, "US", "url-u1", String(e.urlTools ?? tools)], [day, "US", "url-n1", String(e.urlNews ?? news)]);
      if (e.extraUrl) urls.push([day, "US", e.extraUrl[0], String(e.extraUrl[1])]);
    }
    return buildStep0TelemetryReport({
      generatedAtUtc: "2027-04-04T12:00:00Z",
      windowStartDay: START,
      config: CHANNEL_CFG,
      logpush: { days, rejectedLines: 0 },
      accountUsReport: report(["DATE", "COUNTRY_CODE", "ESTIMATED_EARNINGS"], account),
      channelUsReport: report(["DATE", "COUNTRY_CODE", "CUSTOM_CHANNEL_ID", "ESTIMATED_EARNINGS"], channels),
      urlChannelUsReport: report(["DATE", "COUNTRY_CODE", "URL_CHANNEL_ID", "ESTIMATED_EARNINGS"], urls),
      bijectionReport: CLEAN_BIJECTION,
      ...extra,
    });
  }

  it("covers approval day to yesterday and decides each cohort", () => {
    const r = build(undefined, {
      gscMetrics: [{ dayInAdsenseTz: START, cohort: "utility", impressions: 12000, clicks: 480 }],
    });
    assert.equal(r.dailyRows.length, 93);
    assert.equal(r.dailyRows.at(-1)!.dayInAdsenseTz, dayAt(92));
    assert.equal(r.totalIncidentDays, 0);
    assert.equal(r.utilityGate.decision, "PASS");
    assert.equal(r.newsGate.decision, "FAIL");
    assert.equal(r.utility.pagesPerSession, 1.25);
    assert.equal(r.gscFutures.utilityCtrPct, 4);
    const md = formatStep0ReportMarkdown(r);
    assert.match(md, /\*\*PASS\*\*/);
    assert.match(md, /\*\*FAIL\*\*/);
  });

  it("marks a day over 1% drift as an incident, handles zero-earning edge cases, and flags unregistered channels even under 1%", () => {
    const over = build((d) => (d === 10 ? { account: 0.97 } : {})); // channels hold 0.96: 1.03% drift
    assert.deepEqual(over.dailyRows.filter((r) => r.incidentDay).map((r) => r.dayInAdsenseTz), [dayAt(10)]);
    const exact = build((d) => (d === 10 ? { account: 1, tools: 0.78 } : {})); // 1.00 against 0.99
    assert.equal(exact.totalIncidentDays, 0);
    // Clean zero-earning day passes T-61.
    const cleanZero = build((d) => (d === 12 ? { account: 0, tools: 0, news: 0, urlTools: 0, urlNews: 0 } : {}));
    assert.equal(cleanZero.totalIncidentDays, 0);
    // Zero account total with positive channels fails closed.
    const zeroAccountPosChannel = build((d) => (d === 12 ? { account: 0, tools: 0.05, news: 0, urlTools: 0.05, urlNews: 0 } : {}));
    assert.equal(zeroAccountPosChannel.totalIncidentDays, 1);
    // Positive account total with zero channels fails closed.
    const posAccountZeroChannel = build((d) => (d === 12 ? { account: 0.05, tools: 0, news: 0, urlTools: 0, urlNews: 0 } : {}));
    assert.equal(posAccountZeroChannel.totalIncidentDays, 1);
    // Unregistered custom channel earning 0.1% (< 1%) MUST STILL trigger an incident day!
    const rogueChannel = build((d) => (d === 15 ? { account: 100, tools: 79.9, news: 20, urlTools: 79.9, urlNews: 20, extraChannel: ["ch-rogue", 0.1] } : {}));
    assert.equal(rogueChannel.totalIncidentDays, 1);
    assert.match(rogueChannel.dailyRows[15]!.incidentReasons.join(), /unregistered CUSTOM_CHANNEL_ID 'ch-rogue'/);
    // Unregistered URL channel MUST STILL trigger an incident day!
    const rogueUrl = build((d) => (d === 16 ? { extraUrl: ["url-rogue", 0.001] } : {}));
    assert.equal(rogueUrl.totalIncidentDays, 1);
    assert.match(rogueUrl.dailyRows[16]!.incidentReasons.join(), /unregistered URL_CHANNEL_ID 'url-rogue'/);
  });

  it("ignores drift up to minAbsoluteDriftUsd only when the owner sets it", () => {
    const edit = (d: number) => (d === 10 ? { account: 0.97 } : {});
    assert.equal(build(edit, { minAbsoluteDriftUsd: 0.01 }).totalIncidentDays, 0);
    assert.equal(build(edit, { minAbsoluteDriftUsd: 0.009 }).totalIncidentDays, 1);
    assert.throws(() => build(edit, { minAbsoluteDriftUsd: -1 }), /non-negative/);
  });

  it("marks URL channel drift, missing logs, manual reports and a broken bijection as incidents", () => {
    assert.equal(build((d) => (d === 3 ? { urlTools: 0.5 } : {})).totalIncidentDays, 1);
    const noLogs = build((d) => (d === 4 ? { noLogs: true } : {}));
    assert.match(noLogs.dailyRows[4]!.incidentReasons.join(), /no edge logs/);
    assert.equal(noLogs.dailyRows.length, 93);
    assert.equal(build(undefined, { manualIncidentDays: new Map([[START, "ad serving limit"]]) }).totalIncidentDays, 1);
    const broken = build(undefined, { bijectionReport: report(["CUSTOM_CHANNEL_ID", "AD_UNIT_ID"], []) });
    assert.equal(broken.bijection.ok, false);
    assert.equal(broken.totalIncidentDays, 93);
    assert.notEqual(broken.utilityGate.decision, "PASS");
  });

  it("throws on malformed, overflowing, or non-USD earnings instead of skipping them", () => {
    const columns = ["DATE", "COUNTRY_CODE", "ESTIMATED_EARNINGS"];
    for (const bad of ["", "n/a", "-1", "1e3", "1,20"]) {
      assert.throws(() => build(undefined, { accountUsReport: report(columns, [[START, "US", bad]]) }), /Malformed/, bad);
    }
    assert.throws(
      () => build(undefined, { accountUsReport: report(columns, [[START, "US", "9999999999999999999999"]]) }),
      /Overflow/,
    );
    const euros = report(columns, []);
    const inEuros = { ...euros, headers: euros.headers.map((h) => ({ ...h, ...(h.name === "ESTIMATED_EARNINGS" ? { currencyCode: "EUR" } : {}) })) };
    assert.throws(() => build(undefined, { accountUsReport: inEuros }), /expected USD/);
  });

  it("validates GSC M2 metrics strictly and rejects NaN, negative, or clicks > impressions", () => {
    assert.equal(summarizeGscFutures([]).totalImpressions, 0);
    assert.throws(() => summarizeGscFutures([{ dayInAdsenseTz: START, cohort: "utility", impressions: Number.NaN, clicks: 0 }]), /Invalid GSC metric/);
    assert.throws(() => summarizeGscFutures([{ dayInAdsenseTz: START, cohort: "utility", impressions: -10, clicks: 0 }]), /Invalid GSC metric/);
    assert.throws(() => summarizeGscFutures([{ dayInAdsenseTz: START, cohort: "news", impressions: 10, clicks: 11 }]), /Invalid GSC metric/);
  });

  it("reports a policy failure for the affected cohort or on AdSense review hard-stop", () => {
    const r = build(undefined, { policyFailures: { utility: "ad serving disabled" } });
    assert.equal(r.utilityGate.decision, "POLICY_FAILURE");
    assert.equal(r.newsGate.decision, "FAIL");

    const stopped = build(undefined, {
      adsenseReviewAttempts: [
        { reviewedAtUtc: "2026-12-20T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
        { reviewedAtUtc: "2026-12-28T12:00:00Z", outcome: "rejected", reason: "low_value_content", afterRemediation: true },
      ],
    });
    assert.equal(stopped.utilityGate.decision, "POLICY_FAILURE");
    assert.equal(stopped.newsGate.decision, "POLICY_FAILURE");
  });

  it("verifies all Step 3.2 Live Day 0 entry invariants before opening the measurement clock", () => {
    const day0 = parseDayInAdsenseTz("2027-01-01");
    const goodParams = {
      day0,
      adsenseReviewAttempts: [{ reviewedAtUtc: "2027-01-01T00:00:00Z", outcome: "approved" as const }],
      config: CHANNEL_CFG,
      logpush: {
        rejectedLines: 0,
        days: [
          {
            dayInAdsenseTz: day0,
            utility: { usPvs: 50, adsServedUsPvs: 50, entries: 40, internalPvs: 10, sourceMix: { search: 40 } },
            news: { usPvs: 20, adsServedUsPvs: 20, entries: 18, internalPvs: 2, sourceMix: { search: 18 } },
            neutralUsPvs: 5,
            excludedEvents: 0,
            byPathUsPvs: {},
          },
        ],
      },
      accountUsReport: report(["DATE", "COUNTRY_CODE", "ESTIMATED_EARNINGS"], [[day0, "US", "0.96"]]),
      channelUsReport: report(["DATE", "COUNTRY_CODE", "CUSTOM_CHANNEL_ID", "ESTIMATED_EARNINGS"], [[day0, "US", "ch-tools", "0.75"], [day0, "US", "ch-news", "0.21"]]),
      urlChannelUsReport: report(["DATE", "COUNTRY_CODE", "URL_CHANNEL_ID", "ESTIMATED_EARNINGS"], [[day0, "US", "url-u1", "0.75"], [day0, "US", "url-n1", "0.21"]]),
      bijectionReport: CLEAN_BIJECTION,
    };
    assert.deepEqual(evaluateLiveDay0Readiness(goodParams), { ready: true, blockers: [] });
    assert.equal(evaluateLiveDay0Readiness({ ...goodParams, adsenseReviewAttempts: [] }).ready, false);
    assert.equal(evaluateLiveDay0Readiness({ ...goodParams, logpush: { ...goodParams.logpush, rejectedLines: 1 } }).ready, false);
    assert.equal(evaluateLiveDay0Readiness({ ...goodParams, logpush: { rejectedLines: 0, days: [] } }).ready, false);
    assert.equal(evaluateLiveDay0Readiness({ ...goodParams, bijectionReport: report(["CUSTOM_CHANNEL_ID", "AD_UNIT_ID"], []) }).ready, false);
    assert.equal(
      evaluateLiveDay0Readiness({
        ...goodParams,
        accountUsReport: report(["DATE", "COUNTRY_CODE", "ESTIMATED_EARNINGS"], [[day0, "US", "1.20"]]),
      }).ready,
      false,
    );
  });
});
