/**
 * The decision engine on what the agencies really published (NEWSROOM D2). tests/fixtures/newsroom-replay.json holds the 211
 * items of November and December 2026 that 13 feeds and lists still showed on 2026-12-24. Older ones had left some lists.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { DAILY_CAP, decide, eventKeyOf, expectedReleases, looksLike, missedReleases, PENDING_CAP, readTables, textUrlOf, WEEKLY_CAP, type Decision, type DecisionContext } from "../../packages/newsroom/src/decide.ts";
import type { Observation } from "../../packages/newsroom/src/ledger.ts";
import { LANE_A } from "../../packages/newsroom/src/releases/templates.ts";
import { ALL_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { archivedReleases, briefFrom } from "../helpers/briefFixtures.ts";
import { FOMC } from "../../packages/newsroom/src/releases/fomc.ts";

const tables = readTables(fs.readFileSync("newsroom/topics.json", "utf8"), fs.readFileSync("newsroom/impact.json", "utf8"));
type Item = Pick<Observation, "sourceId" | "externalId" | "title" | "url" | "claimedUtc"> & { readonly effectiveOn?: string; readonly documentType?: string };
const REPLAY = JSON.parse(fs.readFileSync("tests/fixtures/newsroom-replay.json", "utf8")) as readonly Item[];

const seen = (item: Item, firstSeenUtc = item.claimedUtc!): Observation => ({ id: item.externalId, firstSeenUtc, snapshotKey: "x", ...item });
const later = (utc: string, hours: number): string => new Date(Date.parse(utc) + hours * 3_600_000).toISOString();
const context = (nowUtc: string, over: Partial<DecisionContext> = {}): DecisionContext => ({ nowUtc, tables, decidedKeys: new Set(), briefSlugs: new Set(["gdp-third-quarter-2026"]), acceptedUtc: [], pending: 0, ...over });
/** The decision an hour after publication. */
const decideOn = (item: Item, over: Partial<DecisionContext> = {}): Decision => decide(seen(item), context(later(item.claimedUtc!, 1), over));
const find = (part: string): Item => {
  const found = REPLAY.filter((i) => i.title.includes(part));
  assert.equal(found.length, 1, part);
  return found[0]!;
};
const invented = (title: string, over: Partial<Item> = {}): Item => ({ sourceId: "irs-news", externalId: title, title, url: "https://www.irs.gov/newsroom/an-invented-address-for-a-test", claimedUtc: "2026-12-20T12:00:00Z", ...over });

describe("replay of November and December 2026", () => {
  const decisions = REPLAY.map((item) => ({ item, decision: decideOn(item) }));
  const of = (kind: string, lane?: string) => decisions.filter(({ decision: d }) => d.kind === kind && (lane === undefined || (d.kind === "new" && d.lane === lane)));

  it("gives every scheduled release a brief, and misses none", () => {
    assert.deepEqual(
      of("new", "A").map(({ item }) => eventKeyOf(item)).sort(),
      ["bea:pio:2026-10", "bea:pio:2026-11", "bls:cpi:2026-10", "bls:cpi:2026-11", "bls:jobs:2026-10", "bls:jobs:2026-11", "fed:fomc:2026-12-09"],
    );
  });

  it("accepts only items about household money for Lane B", () => {
    assert.deepEqual(of("new", "B").map(({ item }) => item.title.slice(0, 60)).sort(), [
      "Application of the Personal Responsibility and Work Opportun",
      "IRS reminder: Permanent charitable contribution deduction be",
      "IRS reminder: Saver’s Match begins in 2027",
      "Public Law 119 - 119 - Improving Social Security's Service t",
      "Treasury, IRS issue final rules to help hardworking American",
      "Treasury, IRS issue final rules to protect refundable tax cr",
      "Treasury, IRS provide guidance for the Education Freedom Tax",
    ]);
  });

  it("drops the rest for a named reason", () => {
    const drops = of("drop");
    assert.ok(drops.length > 170, String(drops.length));
    for (const { decision } of drops) assert.ok(decision.kind === "drop" && decision.reason !== "");
  });

  it("never accepts more than one Lane B brief a day and three a week", () => {
    const accepted: string[] = [];
    for (const item of REPLAY.toSorted((a, b) => (a.claimedUtc! < b.claimedUtc! ? -1 : 1))) {
      const now = later(item.claimedUtc!, 1);
      const d = decide(seen(item), context(now, { acceptedUtc: accepted }));
      if (d.kind === "new" && d.lane === "B") accepted.push(now);
    }
    assert.ok(accepted.length >= 3);
    for (const at of accepted) {
      const within = (hours: number) => accepted.filter((x) => x <= at && Date.parse(at) - Date.parse(x) < hours * 3_600_000).length;
      assert.ok(within(24) <= DAILY_CAP && within(168) <= WEEKLY_CAP, at);
    }
  });
});

describe("the backtest of the plan, section 3.5", () => {
  const cases: readonly (readonly [string, Item, (d: Decision) => boolean])[] = [
    ["the Fed raises rates, 9 December: a brief", find("Federal Reserve issues FOMC statement"), (d) => d.kind === "new" && d.lane === "A" && d.template === "fed-fomc"],
    ["personal income and PCE, 23 December: a brief", find("Personal Income and Outlays, November 2026"), (d) => d.kind === "new" && d.lane === "A" && d.period === "2026-11"],
    ["the third GDP estimate, 23 December: an update", find("Third Estimate"), (d) => d.kind === "update" && d.page === "gdp-third-quarter-2026"],
    ["the IRS interest rate: an update", find("Interest rates increase for the first quarter of 2027"), (d) => d.kind === "update" && d.page === "estimated-tax-safe-harbor"],
    ["the veterans' COLA act: an update", find("Veterans' Compensation Cost-of-Living"), (d) => d.kind === "update" && d.page === "va-combined-disability-rating"],
    ["the Saver's Match: a brief, although the title says reminder", find("Saver’s Match begins in 2027"), (d) => d.kind === "new" && d.lane === "B" && d.score.novelty === 0 && d.score.total >= 65 && d.score.total < 75],
    ["the presidential action on SNAP: held as political", find("SUPPLEMENTAL NUTRITION ASSISTANCE PROGRAM"), (d) => d.kind === "hold" && d.reason === "political"],
    ["the Doral Declaration: outside the niche", find("Doral Declaration"), (d) => d.kind === "drop" && d.gate === "topic"],
    ["the OPM Tech Force: outside the niche", find("500 Strong, US Tech Force"), (d) => d.kind === "drop" && d.gate === "topic"],
    [
      "an airworthiness directive: outside the niche",
      invented("Airworthiness Directives; The Boeing Company Airplanes", { sourceId: "federal-register", documentType: "Rule", effectiveOn: "2027-01-28", url: "https://www.federalregister.gov/documents/2026/12/23/2026-26000/airworthiness-directives" }),
      (d) => d.kind === "drop" && d.gate === "topic",
    ],
  ];
  for (const [name, item, isRight] of cases) it(name, () => assert.ok(isRight(decideOn(item)), JSON.stringify(decideOn(item))));
});

describe("the six gates", () => {
  const good = find("Saver’s Match begins in 2027");
  const gate = (item: Item, over: Partial<DecisionContext> = {}): string => {
    const d = decideOn(item, over);
    return d.kind === "drop" ? d.gate : d.kind;
  };
  it("each drop for their own reason", () => {
    assert.equal(gate(good), "new");
    assert.equal(gate({ ...good, sourceId: "a-blog" }), "source");
    assert.equal(gate({ ...good, sourceId: "ssa-press" }), "source", "a source that is off");
    assert.equal(gate({ ...good, url: "https://www.irs.gov/search?q=savers" }), "lasting_text");
    assert.equal(gate({ ...good, url: "https://example.com/savers-match" }), "lasting_text");
    assert.equal(gate({ ...good, title: "IRS moves an office" }), "topic");
    assert.equal(gate(good, { decidedKeys: new Set([eventKeyOf(good)]) }), "new_key");
    for (const title of ["Tax return preparer sentenced for fraud scheme", "Company to pay back wages; workers get tax refunds", "Voters and the child tax credit", "Tax relief: tax deductions after the wildfires", "Income tax forecast for investors"]) {
      assert.equal(gate(invented(title)), "excluded_class", title);
    }
  });

  it("give scheduled data a day, rules a week and laws a month", () => {
    const after = (item: Item, hours: number): string => decide(seen(item), context(later(item.claimedUtc!, hours))).kind;
    const release = find("CPI for all items decreases 0.1% in November");
    assert.deepEqual([after(release, 24), after(release, 25)], ["new", "drop"]);
    assert.deepEqual([after(good, 168), after(good, 169)], ["new", "drop"]);
    const law = find("Public Law 119 - 119");
    assert.deepEqual([after(law, 720), after(law, 721)], ["new", "drop"]);
  });

  it("trust our own first sight when a feed gives no time, and drops unreadable timestamps", () => {
    const undated = seen({ ...good, claimedUtc: null }, "2026-12-03T10:00:00Z");
    assert.equal(decide(undated, context("2026-12-04T10:00:00Z")).kind, "new");
    assert.equal(decide(undated, context("2026-12-20T10:00:00Z")).kind, "drop");
    assert.deepEqual(decide(seen({ ...good, claimedUtc: "not-a-date" }), context("2026-12-04T10:00:00Z")), { kind: "drop", gate: "freshness", reason: "its date cannot be read" });
  });
});

describe("routing", () => {
  it("holds the yearly announcements for a person and names the page", () => {
    for (const [title, page] of [
      ["Cost-of-Living Increase and Other Determinations for 2028", "social-security-cola-adjustments"],
      ["401(k) limit increases to $26,000 for 2028", "retirement-401k-ira-hsa-limits"],
      ["IRS releases tax inflation adjustments for tax year 2028", "federal-income-tax-brackets"],
    ] as const) {
      assert.deepEqual(decideOn(invented(title)), { kind: "hold", reason: "no_template", pages: [page] }, title);
    }
  });

  it("points every update and every topic at a page that exists", () => {
    const slugs = new Set(ALL_UTILITY_PAGES.map((p) => p.slug));
    for (const t of tables.topics) for (const page of [...t.calculators, ...t.updates.map((u) => u.page)]) assert.ok(slugs.has(page), `${t.id}: ${page}`);
  });

  it("holds at the caps, when timestamps are unreadable, and when twelve drafts wait", () => {
    const item = find("Saver’s Match begins in 2027");
    const at = (hoursAgo: number): string => later(item.claimedUtc!, 1 - hoursAgo);
    const reason = (over: Partial<DecisionContext>): string => {
      const d = decideOn(item, over);
      return d.kind === "hold" ? d.reason : d.kind;
    };
    assert.equal(reason({ acceptedUtc: [at(23)] }), "cap");
    assert.equal(reason({ acceptedUtc: [at(25)] }), "new");
    assert.equal(reason({ acceptedUtc: ["corrupt-timestamp"] }), "cap");
    assert.equal(reason({ acceptedUtc: [at(25), at(50), at(167)] }), "cap");
    assert.equal(reason({ acceptedUtc: [at(25), at(50), at(169)] }), "new");
    assert.deepEqual([reason({ pending: PENDING_CAP - 1 }), reason({ pending: PENDING_CAP })], ["new", "queue_full"]);
  });

  it("treats a later GDP estimate without a page here as nothing to update", () => {
    assert.deepEqual(decideOn(find("Third Estimate"), { briefSlugs: new Set() }).kind, "drop");
  });
});

describe("keys and addresses", () => {
  it("gives one event one key, whichever source reports it", () => {
    const law = find("Veterans' Compensation Cost-of-Living");
    assert.equal(eventKeyOf(law), "law:119-publ-149");
    const rule = find("Application of the Personal Responsibility");
    assert.equal(eventKeyOf(rule), "fr:2026-26208");
    assert.equal(textUrlOf(rule.url), "https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm");
    assert.equal(eventKeyOf({ ...rule, title: "Another title" }), eventKeyOf(rule));
  });

  it("reads the month a release covers from its title, also after a delay", () => {
    const cpi = (title: string, date: string): string => eventKeyOf({ sourceId: "bls-cpi", externalId: "", title, url: `https://www.bls.gov/news.release/archives/cpi_${date}.htm` });
    assert.equal(cpi("CPI for all items rises 0.3% in December; shelter up", "01132026"), "bls:cpi:2025-12");
    assert.equal(cpi("CPI for all items rises 0.3% in September", "11202025"), "bls:cpi:2025-09", "published two months late");
    assert.equal(cpi("CPI news", "12182025"), "bls:cpi:2025-11");
  });

  it("agrees with the key that the finished brief carries", () => {
    const release = archivedReleases("fomc").at(-1)!;
    assert.equal(briefFrom(FOMC, release).eventKey, eventKeyOf({ sourceId: "fed-monetary", externalId: "", title: "Federal Reserve issues FOMC statement", url: release.url }));
    assert.deepEqual(LANE_A.map((t) => t.id).sort(), ["bea-gdp", "bea-pce", "bls-cpi", "bls-jobs", "fed-fomc"]);
  });

  it("flags look-alike titles and never merges them", () => {
    assert.ok(looksLike("Treasury, IRS issue final rules on refundable tax credits", "IRS and Treasury issue final rules on refundable tax credits today"));
    assert.ok(!looksLike("CPI for all items rises 0.3% in May", "Payroll employment rises by 165,000 in October"));
  });
});

describe("the calendar check", () => {
  const slots = [
    { name: "Consumer Price Index", dueUtc: "2026-12-10T13:30:00Z" },
    { name: "Employment Situation of Veterans", dueUtc: "2026-12-10T15:00:00Z" },
    { name: "BLS Consumer Price Index (November 2026)", dueUtc: "2026-12-10T13:30:00Z" },
    { name: "GDP (Second Estimate) and Corporate Profits, 3rd Quarter 2026", dueUtc: "2026-11-25T13:30:00Z" },
    { name: "GDP (Advance Estimate), 4th Quarter and Year 2026", dueUtc: "2027-01-28T13:30:00Z" },
  ];
  it("expects each release once, and no revision", () => {
    assert.deepEqual(expectedReleases(slots).map((e) => e.key), ["bls:cpi:2026-11", "bea:gdp:2026-Q4"]);
  });
  it("raises an alarm an hour after a release that nobody has seen", () => {
    const expected = expectedReleases(slots);
    const missed = (nowUtc: string, keys: readonly string[] = []) => missedReleases(expected, new Set(keys), nowUtc, 168).map((e) => e.key);
    assert.deepEqual(missed("2026-12-10T14:29:00Z"), []);
    assert.deepEqual(missed("2026-12-10T14:30:00Z"), ["bls:cpi:2026-11"]);
    assert.deepEqual(missed("2026-12-10T14:30:00Z", ["bls:cpi:2026-11"]), []);
  });
});
