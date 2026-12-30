/**
 * Lane A against the agencies' own releases from January 2024 to December 2026, archived in
 * tests/fixtures/releases/. The expected figures are typed here from the releases, apart from the parsers.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { briefProblems } from "../../packages/newsroom/src/checks.ts";
import { surfacesOf, type BriefDocument } from "../../packages/newsroom/src/claims.ts";
import { buildLaneABrief, UnreadableRelease, type LaneATemplate } from "../../packages/newsroom/src/releases/common.ts";
import { CPI } from "../../packages/newsroom/src/releases/cpi.ts";
import { FOMC, rateValue } from "../../packages/newsroom/src/releases/fomc.ts";
import { GDP } from "../../packages/newsroom/src/releases/gdp.ts";
import { JOBS } from "../../packages/newsroom/src/releases/jobs.ts";
import { PCE } from "../../packages/newsroom/src/releases/pce.ts";
import { LANE_A } from "../../packages/newsroom/src/releases/templates.ts";
import { archivedReleases, briefFrom, PUBLISHED, type ArchivedRelease } from "../helpers/briefFixtures.ts";

const fact = (doc: BriefDocument, id: string): string | undefined => doc.facts.find((f) => f.id === id)?.value;
const facts = (doc: BriefDocument, ...ids: string[]): readonly (string | undefined)[] => ids.map((id) => fact(doc, id));
const text = (doc: BriefDocument): string => surfacesOf(doc).map((s) => s.text).join("\n");
const release = (name: Parameters<typeof archivedReleases>[0], part: string): ArchivedRelease => {
  const found = archivedReleases(name).filter((r) => r.url.includes(part));
  assert.equal(found.length, 1, part);
  return found[0]!;
};

/** Every archived release becomes a brief that passes all checks, or is refused for the reason given here. */
function replay(template: LaneATemplate, name: Parameters<typeof archivedReleases>[0], refused: Readonly<Record<string, RegExp>> = {}): readonly BriefDocument[] {
  const briefs: BriefDocument[] = [];
  for (const r of archivedReleases(name)) {
    const why = Object.entries(refused).find(([part]) => r.url.includes(part))?.[1];
    if (why) {
      assert.throws(() => briefFrom(template, r), (err) => err instanceof UnreadableRelease && why.test(err.message), r.url);
      continue;
    }
    const doc = briefFrom(template, r);
    assert.deepEqual(briefProblems(doc), [], r.url);
    briefs.push(doc);
  }
  assert.equal(new Set(briefs.map((b) => b.eventKey)).size, briefs.length, "one event for each release");
  assert.equal(new Set(briefs.map((b) => b.slug)).size, briefs.length, "one address for each release");
  return briefs;
}

describe("CPI, December 2023 to November 2026", () => {
  const briefs = replay(CPI, "cpi");
  const of = (period: string): BriefDocument => briefs.find((b) => b.eventKey === `bls:cpi:${period}`)!;

  it("reads all 35 releases", () => {
    assert.equal(briefs.length, 35);
    assert.deepEqual(facts(of("2024-06"), "all.month", "all.year"), ["-0.1", "3.0"]);
    assert.deepEqual(facts(of("2024-05"), "all.month", "all.year"), ["0.0", "3.3"]);
    assert.deepEqual(facts(of("2026-03"), "all.month", "all.year", "gasoline.month"), ["0.9", "3.3", "21.2"]);
    assert.deepEqual(facts(of("2026-11"), "all.month", "all.year", "energy.month", "core.year", "next.date"), ["-0.1", "3.7", "-4.6", "2.9", "2027-01-13"]);
    assert.ok(!briefs.some((b) => b.eventKey.endsWith("2025-10")), "BLS never published October 2025");
  });

  it("says 'fell' for a fall, 'rose' for a rise, and neither for 0.0%", () => {
    assert.match(text(of("2024-06")), /From May to June they fell 0\.1% after seasonal adjustment/);
    assert.match(text(of("2026-03")), /From February to March they rose 0\.9%/);
    assert.match(text(of("2024-05")), /From April to May they changed by less than 0\.1%/);
  });

  it("leaves out what the October 2025 shutdown left out, instead of filling the gap", () => {
    const november2025 = of("2025-11");
    assert.deepEqual(facts(november2025, "all.month", "all.year", "gasoline.month"), [undefined, "2.7", "3.0"]);
    assert.match(text(november2025), /BLS published no one-month change for November 2025\./);
    assert.ok(!/0\.2%/.test(surfacesOf(november2025).filter((s) => /^(?:title|lead|description)/.test(s.name)).map((s) => s.text).join()), "the two-month change is not passed off as one month");
    const october2026 = of("2026-10");
    assert.deepEqual(facts(october2026, "all.month", "all.year", "gasoline.year"), ["0.4", undefined, "37.4"]);
    assert.match(text(october2026), /^Consumer Prices in October 2026: Up 0\.4% Over the Month/);
    assert.match(text(october2026), /BLS cannot compute a change over 12 months where the figure for October 2025 is missing/);
  });

  it("refuses last month's page, swapped columns, and a table that contradicts the text", () => {
    const r = release("cpi", "cpi_12102026");
    const build = (excerpt: string, expectedPeriod = "2026-11") => () => buildLaneABrief(CPI, excerpt, { url: r.url, publishedUtc: PUBLISHED, expectedPeriod });
    assert.doesNotThrow(build(r.excerpt));
    assert.throws(build(release("cpi", "cpi_11102026").excerpt), /the release is for 2026-10, not 2026-11/);
    assert.throws(build(r.excerpt.replace("decreased 0.1 percent", "increased 0.1 percent")), /disagree about all\.month/);
    assert.throws(build(r.excerpt.replace("increased 3.7 percent", "increased 7.3 percent")), /disagree about all\.year/);
    assert.throws(build(r.excerpt.replace(/Nov\.(<br ?\/?>)2026/g, "Oct.$12026")), /columns of Table A/);
    assert.throws(build(r.excerpt.replace("Energy", "Fuel")), /no single full row for Energy/);
    assert.throws(build("<html><body>Service unavailable</body></html>"), UnreadableRelease);
  });
});

describe("the jobs report, December 2023 to November 2026", () => {
  const briefs = replay(JOBS, "jobs");
  const of = (period: string): BriefDocument => briefs.find((b) => b.eventKey === `bls:jobs:${period}`)!;

  it("reads all 35 releases", () => {
    assert.equal(briefs.length, 35);
    assert.deepEqual(facts(of("2023-12"), "payrolls.now", "unemployment.now", "earnings.now"), ["216000", "3.7", "34.27"]);
    assert.deepEqual(facts(of("2026-02"), "payrolls.now", "unemployment.now"), ["-92000", "4.4"]);
    assert.deepEqual(facts(of("2026-11"), "payrolls.now", "unemployment.now", "unemployment.month_ago", "participation.now", "earnings.now", "earnings.month", "earnings.year"), ["-6000", "4.0", "4.1", "61.8", "38.10", "0.2", "3.0"]);
    assert.match(text(of("2026-11")), /Employers had 6,000 fewer payroll jobs than a month earlier/);
    assert.match(text(of("2026-02")), /92,000 fewer/);
    assert.match(text(of("2023-12")), /216,000 more/);
  });

  it("reports each revision with both figures, and its direction", () => {
    const november = text(of("2026-11"));
    assert.match(november, /BLS lowered its figure for October by 21,000, from a gain of 165,000 to a gain of 144,000\./);
    assert.match(november, /BLS lowered its figure for September by 57,000, from a gain of 60,000 to a gain of 3,000\./);
    assert.match(text(of("2026-03")), /BLS raised its figure for January by 34,000, from a gain of 126,000 to a gain of 160,000\./);
    assert.match(text(of("2026-02")), /from a gain of 48,000 to a loss of 17,000/);
    assert.ok(briefs.every((b) => fact(b, "revised.month_ago.now") !== undefined || b.eventKey.endsWith("2025-11")), "every report but the one after the shutdown revises the month before");
  });

  it("does not compare with a month BLS never surveyed", () => {
    const november2025 = of("2025-11");
    assert.deepEqual(facts(november2025, "unemployment.now", "unemployment.month_ago", "payrolls.month_ago"), ["4.6", undefined, "-105000"]);
    assert.match(text(november2025), /The unemployment rate was 4\.6% in November 2025\./);
    assert.ok(!/up from|down from|unchanged from/.test(text(november2025)));
  });

  it("refuses a revision it cannot read, and a table that still holds the old figure", () => {
    const r = release("jobs", "empsit_12042026");
    const build = (excerpt: string) => () => buildLaneABrief(JOBS, excerpt, { url: r.url, publishedUtc: PUBLISHED });
    assert.throws(build(r.excerpt.replace("The change in total nonfarm payroll employment for", "The figure for")), /a revision in words this parser does not know/);
    assert.throws(build(r.excerpt.replace("from +165,000 to +144,000", "from +165,000 to +141,000")), /does not add up/);
    assert.throws(build(r.excerpt.replace("by 21,000, from +165,000 to +144,000", "by 24,000, from +165,000 to +141,000")), /still has the old figure for October/);
    assert.throws(build(r.excerpt.replace("(-6,000)", "(+6,000)")), /gives -6000 jobs and the text gives 6000/);
    assert.throws(build(r.excerpt.replace("rate changed little at 4.0 percent", "rate changed little at 4.2 percent")), /disagree about the unemployment rate/);
  });
});

describe("personal income and PCE prices, January 2025 to November 2026", () => {
  const OLD = /no single table matches/;
  // BEA changed the layout with the release of February 2025. The parser refuses the older one.
  const refused = Object.fromEntries([
    ...["december-2023", ...["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].map((m) => `${m}-2024`), "january-2025"].map((p) => [`outlays-${p}`, OLD] as const),
    ["october-and-november-2025", /is not one month/],
    ["data-update-september-2025", /release date/],
  ]);
  const briefs = replay(PCE, "pce", refused);

  it("reads every release in the current layout", () => {
    assert.equal(briefs.length, 20);
    const last = briefs.at(-1)!;
    assert.equal(last.eventKey, "bea:pio:2026-11");
    assert.deepEqual(facts(last, "prices.month", "prices.year", "core.month", "core.year", "income.month", "spending.month", "real_spending.month", "saving.rate", "next.date"), ["0.1", "3.8", "0.2", "3.4", "0.3", "0.4", "0.3", "4.2", "2027-01-28"]);
    const april = briefs.find((b) => b.eventKey.endsWith("2026-04"))!;
    assert.match(text(april), /Personal income changed by less than 0\.1% from March to April/, "BEA: decreased less than 0.1 percent");
    assert.match(text(briefs.find((b) => b.eventKey.endsWith("2026-02"))!), /Personal income fell 0\.1% from January to February/);
  });

  it("does not swap the monthly and the yearly change", () => {
    const r = release("pce", "november-2026");
    const doc = briefFrom(PCE, r);
    assert.match(text(doc), /The PCE price index rose 0\.1% in November 2026\.\nOver the year it rose 3\.8%, and without food and energy it rose 3\.4%\./);
    assert.throws(() => briefFrom(PCE, { ...r, excerpt: r.excerpt.replace("index for November increased 0.1 percent", "index for November increased 3.8 percent") }), /disagree about prices\.month/);
  });
});

describe("the first estimate of GDP, late 2023 to the third quarter of 2026", () => {
  it("reads all twelve, and holds the four that print the figure only once", () => {
    const docs = archivedReleases("gdp").map((r) => briefFrom(GDP, r));
    assert.equal(docs.length, 12);
    const held = docs.filter((d) => briefProblems(d).length > 0);
    assert.deepEqual(held.map((d) => d.eventKey), ["bea:gdp:2023-Q4", "bea:gdp:2024-Q1", "bea:gdp:2024-Q2", "bea:gdp:2024-Q3"]);
    for (const d of held) assert.match(briefProblems(d)[0]!.detail, /no second official surface confirms gdp\.now/);
    const of = (period: string) => docs.find((d) => d.eventKey.endsWith(period))!;
    assert.deepEqual(facts(of("2026-Q3"), "gdp.now", "gdp.before", "pce_prices.now"), ["3.4", "2.2", "2.1"]);
    assert.match(text(of("2025-Q1")), /^GDP, First Quarter 2025: Down 0\.3% at an Annual Rate/);
    assert.match(text(of("2025-Q1")), /In the fourth quarter of 2024 it rose 2\.4%\./);
    assert.match(text(of("2025-Q3")), /rose 4\.3%/, "the shutdown's initial estimate replaced the advance one");
  });

  it("refuses the second and third estimates, which revise a page and get none", () => {
    const r = release("gdp", "gdp-advance-estimate-3rd-quarter-2026");
    for (const word of ["second", "third"]) assert.throws(() => briefFrom(GDP, { ...r, excerpt: r.excerpt.replace("the advance estimate", `the ${word} estimate`) }), new RegExp(`this is the ${word} estimate`));
  });
});

describe("FOMC decisions, January 2024 to December 2026", () => {
  const briefs = replay(FOMC, "fomc", { monetary20250822a: /release date/ });
  const of = (day: string): BriefDocument => briefs.find((b) => b.eventKey === `fed:fomc:${day}`)!;
  const outcome = (day: string) => facts(of(day), "range.low", "range.high", "range.change", "vote.for", "vote.against");

  it("reads the range, the change, the vote and the date of all 24", () => {
    assert.equal(briefs.length, 24);
    assert.deepEqual(outcome("2026-12-09"), ["4.00", "4.25", "0.25", "12", "0"]);
    assert.deepEqual(outcome("2024-09-18"), ["4.75", "5.00", "-0.50", "11", "1"]);
    assert.deepEqual(outcome("2025-07-30"), ["4.25", "4.50", "0.00", "9", "2"], "one governor was absent");
    assert.deepEqual(outcome("2025-12-10"), ["3.50", "3.75", "-0.25", "9", "3"]);
    assert.deepEqual(outcome("2026-04-29"), ["3.50", "3.75", "0.00", "8", "4"]);
    assert.deepEqual(outcome("2026-07-29"), ["3.50", "3.75", "0.00", "9", "3"]);
  });

  it("says raised, lowered or kept, and nothing about why", () => {
    assert.match(text(of("2026-12-09")), /^Fed Decision: Rate Raised to 4\.00% to 4\.25%\n/);
    assert.match(text(of("2024-09-18")), /lowered its target range for the federal funds rate to 4\.75% to 5\.00%\.\nThe change was 0\.50 percentage point\.\nThe vote was 11 to 1\./);
    assert.match(text(of("2026-10-28")), /kept its target range for the federal funds rate at 3\.75% to 4\.00%/);
    for (const doc of briefs) assert.ok(!/inflation remains|outlook|because|dual mandate|will /i.test(text(doc)), doc.slug);
  });

  it("needs the implementation note, from the same meeting and with the same decision", () => {
    const r = release("fomc", "monetary20261209a");
    const alone = buildLaneABrief(FOMC, r.excerpt, { url: r.url, publishedUtc: PUBLISHED });
    assert.match(briefProblems(alone).map((p) => p.detail).join(), /no second official surface confirms range\.(?:change|low)/);
    assert.throws(() => briefFrom(FOMC, { ...r, note: release("fomc", "monetary20261028a").note! }), /another meeting/);
    const contradicted = briefFrom(FOMC, { ...r, note: r.note!.replace("percentage point increase", "percentage point decrease") });
    assert.match(briefProblems(contradicted).map((p) => p.detail).join(), /the implementation note gives -0\.25 for range\.change/);
    assert.throws(() => briefFrom(FOMC, { ...r, excerpt: r.excerpt.replace("4 to 4-1/4 percent", "4 to 6 percent") }), /is not a target range/);
    assert.throws(() => briefFrom(FOMC, { ...r, excerpt: r.excerpt.replace("raise the target range", "maintain the target range") }), /gives a step/);
    assert.equal(FOMC.second!.urlFor(r.url), "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a1.htm");
  });

  it("reads the Board's fractions with every hyphen it uses", () => {
    assert.deepEqual(["4", "4-1/4", "3‑3/4", "1/2", "5-1/8"].map(rateValue), ["4.00", "4.25", "3.75", "0.50", "5.125"]);
    for (const bad of ["", "4-", "4.25", "40-1/4", "4-1/3"]) assert.throws(() => rateValue(bad), UnreadableRelease, bad);
  });
});

describe("Lane A as a whole", () => {
  it("has one template for each series, and no model in any brief", () => {
    assert.deepEqual(LANE_A.map((t) => t.id), ["bls-cpi", "bls-jobs", "bea-pce", "bea-gdp", "fed-fomc"]);
    assert.equal(new Set(LANE_A.map((t) => t.eventPrefix)).size, LANE_A.length);
    const doc = briefFrom(CPI, archivedReleases("cpi").at(-1)!);
    assert.deepEqual([doc.lane, doc.verification, doc.template], ["A", null, { id: "bls-cpi", version: 1 }]);
  });
});
