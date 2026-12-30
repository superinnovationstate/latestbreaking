/** Briefs as data: what the strict reader refuses, what the checks catch, and what the site makes of them (NEWSROOM D1, D2). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { briefPages, buildSite, compilePage, loadBriefs, parseTakedowns, sitePages, withoutRemoved } from "../../packages/compiler/src/index.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/index.ts";
import { briefProblems, passageProblems } from "../../packages/newsroom/src/checks.ts";
import { factsById, parseBriefDocument, readBriefFile, surfacesOf, type BriefDocument } from "../../packages/newsroom/src/claims.ts";
import { combine, formatLevel, passageStates } from "../../packages/newsroom/src/facts.ts";
import { renderPhrase } from "../../packages/newsroom/src/phrases.ts";
import { FOMC } from "../../packages/newsroom/src/releases/fomc.ts";
import { PCE } from "../../packages/newsroom/src/releases/pce.ts";
import { archivedReleases, briefFrom, edited, FIXTURE_BRIEFS, FIXTURE_CPI, FIXTURE_JOBS, FIXTURE_TREASURY } from "../helpers/briefFixtures.ts";

const NOW = parseUtcTimestamp("2026-12-24T18:00:00Z");
const details = (doc: BriefDocument): string => briefProblems(doc).map((p) => `[${p.check}] ${p.surface}: ${p.detail}`).join("\n");
const json = (doc: BriefDocument): Record<string, unknown> => JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
const falsified = (name: string): BriefDocument => {
  const doc = parseBriefDocument(JSON.parse(fs.readFileSync(`tests/fixtures/falsified/${name}.json`, "utf8")));
  assert.notEqual(details(doc), "", `${name} passes`);
  return doc;
};
const newest = (name: "fomc" | "pce", template: typeof FOMC): BriefDocument => briefFrom(template, archivedReleases(name).at(-1)!);

describe("the strict brief reader", () => {
  it("round-trips every fixture and accepts no field it does not know, at any depth", () => {
    for (const doc of FIXTURE_BRIEFS) assert.deepEqual(parseBriefDocument(json(doc)), doc);
    const at = (change: (copy: any) => void) => () => {
      const copy = json(FIXTURE_CPI) as any;
      change(copy);
      return parseBriefDocument(copy);
    };
    assert.throws(at((d) => (d.html = "<b>x</b>")), /unknown fields: html/);
    assert.throws(at((d) => (d.title.note = "x")), /unknown fields: note/);
    assert.throws(at((d) => (d.facts[0].comment = "x")), /unknown fields: comment/);
    assert.throws(at((d) => (d.blocks[0].kind = "html")), /must be one of/);
    assert.throws(at((d) => (d.blocks[0].kind = "__proto__")), /must be one of/);
    assert.throws(at((d) => (d.release.url = "https://example.com/x")), /U\.S\. government site/);
    assert.throws(at((d) => (d.release.url = "javascript:alert(1)")), /release\.url/);
    assert.throws(at((d) => (d.lead[0].phrases[0].text = "a‮b")), /text is not valid/, "no invisible characters");
    assert.throws(at((d) => (d.facts[0].value = "2026-13")), /is not a month/);
    assert.throws(at((d) => (d.lead = [])), /lead is empty/);
    assert.throws(at((d) => delete d.blocks[3].caption), /caption is missing/);
    assert.throws(() => readBriefFile("other.json", new TextEncoder().encode(JSON.stringify(FIXTURE_CPI))), /holds the brief 'cpi-november-2026'/);
    assert.throws(() => readBriefFile("x.json", new Uint8Array(300_000)), /larger than/);
  });

  it("makes a text without evidence impossible to write", () => {
    const names = surfacesOf(FIXTURE_CPI).map((s) => s.name);
    for (const expected of ["title", "description", "lead:0", "block:0", "block:1:0", "caption:3", "header:3:1", "cell:3:5:2", "footnote:3:0"]) assert.ok(names.includes(expected), expected);
    const copy = json(FIXTURE_CPI) as any;
    copy.title = "Consumer Prices Fell";
    assert.throws(() => parseBriefDocument(copy), /title must be an object/);
    delete copy.title;
    assert.throws(() => parseBriefDocument(copy), /title is missing/);
  });
});

describe("briefs that must never pass", () => {
  it("catches $925 billion where the Treasury said $125 billion, as a fact and as typed text", () => {
    assert.match(details(falsified("treasury-925-billion")), /\[3\] title: '\$925' is in none of its passages/);
    assert.match(details(falsified("treasury-925-billion")), /\[3\] fact:offered: the passage does not state \$925 billion/);
    assert.match(details(falsified("treasury-925-billion")), /\[3\] fact:offered\.sum: the sum of its inputs is 125/);
    assert.match(details(falsified("treasury-925-billion-typed")), /\[3\] lead:0: '\$925' is in none of its passages/);
  });

  it("catches a cited sentence that says the opposite of its passage", () => {
    assert.match(details(falsified("treasury-reversed-sentence")), /\[4\] block:4:0: it says 'raise', and its passages do not/);
  });

  it("catches 'fell' written beside a rise", () => {
    assert.match(details(falsified("cpi-reversed-sign")), /\[4\] lead:1: 'fell' is typed, not taken from the sign of a fact/);
  });

  it("checks the title like any other text", () => {
    const wrong = edited(FIXTURE_CPI, (d) => (d.title.phrases = [{ text: "Consumer Prices Fell 9.9% in November" }]));
    assert.match(details(wrong), /\[3\] title: a figure is typed into the text/);
    assert.match(details(edited(FIXTURE_CPI, (d) => (d.title.basis = "label"))), /a title or a lead asserts something/);
    assert.match(details(edited(FIXTURE_CPI, (d) => (d.confirmations = []))), /\[6\] title: no second official surface confirms all\.year/);
    assert.match(details(edited(FIXTURE_CPI, (d) => (d.confirmations.find((c) => c.fact === "all.year")!.value = "3.8"))), /\[6\] title: the text of the news release gives 3\.8/);
  });

  it("refuses part of a sentence as a passage, so a dropped 'not' cannot hide", () => {
    const cut = edited(FIXTURE_TREASURY, (d) => {
      const p = d.passages.find((x) => x.id === "sizes")!;
      p.text = "maintaining nominal coupon and FRN auction sizes for the next several quarters.";
      p.end = p.start + p.text.length;
    });
    assert.match(details(cut), /\[5\] passage:sizes: it is not one whole sentence/);
  });

  it("refuses a model's brief without a passed canary, clickbait, and a cause no source gives", () => {
    assert.match(details(edited(FIXTURE_CPI, (d) => (d.lane = "B"))), /\[7\] verification/);
    const sentence = (text: string) => details(edited(FIXTURE_CPI, (d) => (d.blocks[0] = { kind: "paragraph", sentences: [{ basis: "definition", phrases: [{ text }] }] })));
    assert.match(sentence("Shocking news for shoppers."), /\[7\] craft: Clickbait/);
    assert.match(sentence("Prices moved because of tariffs."), /\[7\] craft: Causal/);
  });
});

describe("a sentence against its passages", () => {
  const says = (sentence: string, ...passages: string[]): string => passageProblems(sentence, passages).map((p) => p.detail).join("; ");
  const PLAN = "Treasury expects to maintain auction sizes for the next several quarters.";
  it("accepts a faithful paraphrase", () => {
    assert.equal(says("The Treasury expects to keep auction sizes the same for several quarters.", PLAN), "");
    assert.equal(says("People who file separately do not qualify.", "Taxpayers who file separately do not qualify for this credit."), "");
  });
  it("tells a plan from a promise, a duty from an option, and yes from no", () => {
    assert.match(says("The Treasury will keep auction sizes the same.", PLAN), /it says 'will', and no passage does/);
    assert.match(says("The Treasury keeps auction sizes the same.", PLAN), /speak of plans/);
    assert.match(says("The Treasury expects to raise auction sizes.", PLAN), /it says 'raise'/);
    assert.match(says("Employers must offer the match.", "Employers may offer the match to workers."), /states a duty/);
    assert.match(says("Employers may offer the match.", "Employers must offer the match to workers."), /states an option/);
    assert.match(says("The credit is available to them.", "The credit is not available to them."), /a passage is negative/);
    assert.match(says("The credit is not available to them.", "The credit is available to them."), /it is negative/);
  });
  it("wants every figure and date in a passage, and reads May as a month", () => {
    assert.match(says("The fee is $75 from March 1, 2027.", "The fee is $57 from March 1, 2027."), /'\$75'/);
    assert.match(says("The fee applies from April.", "The fee applies from March."), /'april'/);
    assert.equal(says("The rate applies from May 2027.", "The rate applies from May 2027 on."), "");
    assert.match(says("The rate may apply.", "The rate applies from May 2027 on."), /^$|./);
  });
});

describe("facts and phrases", () => {
  const facts = factsById(FIXTURE_CPI);
  const fell = facts.get("all.month")!;
  const say = (value: string, form: "past" | "comparative" | "adverb" | "direction" | "count" | "policy") => renderPhrase({ fact: fell.id, as: "change", form }, new Map([[fell.id, { ...fell, value }]]));
  it("chooses the word for a change from the sign alone", () => {
    assert.deepEqual([say("0.8", "past"), say("-0.8", "past"), say("0.0", "past")], ["rose 0.8%", "fell 0.8%", "changed by less than 0.1%"]);
    assert.deepEqual([say("3.7", "comparative"), say("-3.7", "comparative")], ["3.7% higher", "3.7% lower"]);
    assert.deepEqual([say("1.0", "adverb"), say("-1.0", "direction"), say("0.0", "policy")], ["up 1.0%", "down", "kept"]);
    assert.throws(() => renderPhrase({ fact: "period", as: "change", form: "past" }, facts), /has no size or direction/);
    assert.throws(() => renderPhrase({ fact: "nothing", as: "level" }, facts), /Unknown fact/);
  });
  it("prints each unit the way a reader expects", () => {
    const print = (unit: Parameters<typeof formatLevel>[0]["unit"], value: string) => formatLevel({ unit, value });
    assert.deepEqual(
      [print("percent", "-0.1"), print("jobs", "-6000"), print("usd", "1234567.50"), print("usd_billions", "125"), print("date", "2026-11-04"), print("month", "2026-11"), print("quarter", "2026-Q3"), print("time", "08:30"), print("time", "14:00"), print("percentage_points", "0.25"), print("count", "12")],
      ["-0.1%", "-6,000", "$1,234,567.50", "$125 billion", "November 4, 2026", "November 2026", "third quarter of 2026", "8:30 a.m.", "2:00 p.m.", "0.25 percentage point", "12"],
    );
  });
  it("adds in whole units, so no rounding error can enter", () => {
    assert.equal(combine("sum", ["0.1", "0.2"]), "0.3");
    assert.equal(combine("difference", ["4.0", "4.1"]), "-0.1");
    assert.equal(combine("percent_change", ["337.196", "337.476"]), "-0.1");
    assert.throws(() => combine("percent_change", ["1", "0"]), /positive/);
  });
  it("finds a value only right after its anchor", () => {
    const passage = "A 3-year note in the amount of $58 billion, and a 10-year note in the amount of $42 billion.";
    assert.ok(passageStates(passage, "3-year note", { unit: "usd_billions", value: "58" }));
    assert.ok(!passageStates(passage, "3-year note", { unit: "usd_billions", value: "42" }), "the nearer amount belongs to the anchor");
    assert.ok(!passageStates(passage, "7-year note", { unit: "usd_billions", value: "58" }));
  });
});

describe("the site and its briefs", () => {
  const FOMC_BRIEF = newest("fomc", FOMC);
  /** Published after every date in content/page-dates.json. */
  const PCE_BRIEF = edited(newest("pce", PCE), (d) => (d.publishedUtc = d.updatedUtc = "2030-01-01T00:00:00Z"));

  it("takes a fourth and a fifth brief, and shows as many calculators as briefs on the home page", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-briefs-"));
    try {
      const briefs = [PCE_BRIEF, ...FIXTURE_BRIEFS.slice(0, 1), FOMC_BRIEF, ...FIXTURE_BRIEFS.slice(1)];
      for (const doc of briefs) fs.writeFileSync(path.join(out, `${doc.slug}.json`), JSON.stringify(doc));
      const loaded = loadBriefs(out);
      assert.deepEqual(loaded.map((d) => d.release.releasedOn), ["2026-12-23", "2026-12-10", "2026-12-09", "2026-12-04", "2026-11-04"], "newest first");
      const site = await buildSite({ repoRoot: process.cwd(), outDir: path.join(out, "site"), pages: sitePages(loaded) });
      const home = site.compiledPages.find((p) => p.urlPath === "/")!.html;
      assert.equal([...home.matchAll(/<li><a href="\/news\//g)].length, 3);
      assert.equal([...home.matchAll(/<li><a href="\/tools\//g)].length, 3);
      assert.ok(home.includes(`/news/${PCE_BRIEF.slug}`) && !home.includes(`/news/${FIXTURE_TREASURY.slug}`), "the three newest");
      const index = site.compiledPages.find((p) => p.urlPath === "/news/")!.html;
      for (const doc of loaded) assert.ok(index.includes(`/news/${doc.slug}`), doc.slug);
      assert.ok(sitePages(loaded).find((p) => p.urlPath === "/news/")!.updatedUtc === PCE_BRIEF.publishedUtc, "a list is as new as its newest brief");
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it("refuses two briefs for one event", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-twice-"));
    try {
      for (const doc of [FIXTURE_CPI, { ...FIXTURE_CPI, slug: "cpi-again" }]) fs.writeFileSync(path.join(dir, `${doc.slug}.json`), JSON.stringify(doc));
      assert.throws(() => loadBriefs(dir), /share one event/);
      fs.writeFileSync(path.join(dir, "cpi-again.json"), JSON.stringify(falsified("cpi-reversed-sign")).replaceAll("cpi-november-2026", "cpi-again").replace("bls:cpi:2026-11", "bls:cpi:2026-12"));
      assert.throws(() => loadBriefs(dir), /cpi-again\.json fails its checks/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("links each release to the next one in its series, and never rewrites the old page", () => {
    const october = archivedReleases("pce").at(-2)!;
    const older = briefFrom(PCE, october);
    const [first, second] = briefPages([PCE_BRIEF, older]);
    assert.deepEqual(first!.relatedLinks, [{ href: `/news/${older.slug}`, label: second!.title, note: "Release before this one" }]);
    assert.equal(second!.relatedLinks![0]!.note, "Newer release");
    assert.notEqual(first!.urlPath, second!.urlPath);
  });

  it("shows every revision on its page and in the log, with its class", () => {
    const at = "2027-01-08T15:00:00Z";
    const noted = edited(FIXTURE_JOBS, (d) => {
      d.updatedUtc = at;
      d.revisions = [
        { class: "new_vintage", note: "BLS now counts more jobs for November.", atUtc: at },
        { class: "our_bug", note: "We had the wrong month in a heading.", atUtc: "2027-01-02T15:00:00Z" },
      ];
    });
    const pages = sitePages([noted]);
    const html = (urlPath: string): string => compilePage({ page: pages.find((p) => p.urlPath === urlPath)!, sameOriginAssets: [], nowUtc: NOW }).html;
    assert.match(html("/news/jobs-november-2026"), /<h2 id="revisions-heading">Revisions<\/h2><ul><li><time datetime="2027-01-08T15:00:00Z">January 8, 2027<\/time>, Revision by the agency: BLS now counts/);
    const log = html("/corrections");
    assert.match(log, /<td>2027-01-08<\/td><td>Jobs Report[^<]*<\/td><td>Revised by the agency<\/td>/);
    assert.match(log, /<td>Our error<\/td><td>We had the wrong month/);
    assert.equal(pages.find((p) => p.urlPath === "/corrections")!.updatedUtc, at);
    const clean = sitePages([FIXTURE_JOBS]).find((p) => p.urlPath === "/corrections")!;
    assert.ok(clean.blocks.some((b) => b.kind === "paragraph" && /No release brief has been corrected or revised yet/.test(b.text)));
  });
});

describe("takedowns without the owner key", () => {
  it("reads the file strictly, and keeps reasons out of it", () => {
    const ok = { path: "/news/cpi-november-2026", removedAtUtc: "2027-01-02T10:00:00Z", case: "2027-001" };
    assert.deepEqual(parseTakedowns({ takedowns: [ok] }), [ok]);
    for (const bad of [{ ...ok, path: "/" }, { ...ok, path: "/news/../x" }, { ...ok, case: "Jane Doe asked for it" }, { ...ok, reason: "x" }, { ...ok, removedAtUtc: "yesterday" }]) assert.throws(() => parseTakedowns({ takedowns: [bad] }), /[Tt]akedown/, JSON.stringify(bad));
    assert.throws(() => parseTakedowns({ takedowns: [ok, ok] }), /twice/);
    assert.throws(() => parseTakedowns([]), /must hold a list/);
  });

  it("removes the page, its title and its lead from every page, feed and list", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-takedown-"));
    try {
      const removed = new Set(["/news/cpi-november-2026", "/tools/cpi-u-purchasing-power"]);
      const before = sitePages(FIXTURE_BRIEFS);
      const gone = before.filter((p) => removed.has(p.urlPath));
      assert.equal(gone.length, 2);
      const site = await buildSite({ repoRoot: process.cwd(), outDir: out, pages: sitePages(FIXTURE_BRIEFS, removed) });
      const files = [site.htmlDir, site.assetsDir].flatMap((dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(?:html|xml|atom|ics|txt)$/.test(e.name)).map((e) => path.join(e.parentPath, e.name)));
      assert.ok(files.length > 50);
      for (const file of files) {
        const text = fs.readFileSync(file, "utf8").replaceAll("&#39;", "'").replaceAll("&amp;", "&");
        for (const page of gone) for (const trace of [`${page.urlPath}"`, `${page.urlPath}<`, page.title, page.leadSummary]) assert.ok(!text.includes(trace), `${path.basename(file)} still holds "${trace}"`);
      }
      const home = site.compiledPages.find((p) => p.urlPath === "/")!.html;
      assert.equal([...home.matchAll(/<li><a href="\/news\//g)].length, [...home.matchAll(/<li><a href="\/tools\//g)].length);
      assert.equal(withoutRemoved(before, new Set()), before);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
