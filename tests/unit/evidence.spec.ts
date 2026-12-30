/**
 * SPEC_AMENDMENT_2026-12-23 B2, 2026-12-24 C5 and 2026-12-24-NEWSROOM D1: no person reviews the pages, so each text has to be
 * tied to evidence. These tests run offline; scripts/check-evidence.ts compares the ledger with the publications.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { claimHash, passagesOf, sentencesOf, statementsOf, surfacesOfPage, type EvidenceLedger } from "../../packages/compiler/src/evidence.ts";
import { getAllStep0Pages, STEP0_NEWS_PAGES } from "../../packages/compiler/src/index.ts";
import { CPI_U_ANNUAL_AVERAGE } from "../../packages/federal-math/data/blsCpi.ts";
import { releaseProblems, revisionsIn, seriesNeeded, withRevisions, type ServedSeries } from "../../packages/newsroom/src/revisions.ts";
import { CPI } from "../../packages/newsroom/src/releases/cpi.ts";
import { comparableText, containsPassage } from "../../packages/newsroom/src/text.ts";
import { awaitedProblem, cpiAverageProblems, cpiYearsFor, revisionProblems } from "../../scripts/check-evidence.ts";
import { archivedReleases, edited, FIXTURE_CPI, FIXTURE_JOBS } from "../helpers/briefFixtures.ts";

/** Pages whose evidence is in the ledger. Briefs hold their own, and neutral pages only describe the site. */
const PAGES = getAllStep0Pages().filter((p) => p.plane === "utility_reference" || p.plane === "fact_sheet");
const LEDGER = JSON.parse(fs.readFileSync("content/evidence.json", "utf8")) as EvidenceLedger;
const ENTRIES = Object.entries(LEDGER.pages).flatMap(([page, entries]) => entries.map((entry) => ({ page, entry })));

/** Only governments can register these. */
const OFFICIAL_HOST = /\.(gov|mil)$/;

describe("evidence for the calculator pages", () => {
  it("covers every text of every page, word for word", () => {
    const stale: string[] = [];
    for (const page of PAGES) {
      const surfaces = surfacesOfPage(page);
      const entries = LEDGER.pages[page.slug] ?? [];
      assert.deepEqual(entries.map((e) => e.surface), surfaces.map((s) => s.name), `${page.slug}: every text needs one entry in content/evidence.json`);
      surfaces.forEach((s, i) => {
        if (entries[i]!.sha256 !== claimHash(s.text)) stale.push(`${page.slug} ${s.name}: "${s.text.slice(0, 70)}"`);
      });
    }
    assert.deepEqual(stale, [], "this text changed after it was checked against its source");
    assert.deepEqual(Object.keys(LEDGER.pages).sort(), PAGES.map((p) => p.slug).sort());
  });

  it("leaves out no text that a reader or a search engine sees", () => {
    for (const page of PAGES) {
      const covered = comparableText(surfacesOfPage(page).map((s) => s.text.replaceAll("<", "&lt;")).join(" \n "));
      const blocks = page.blocks.flatMap((b) => ("text" in b ? [b.text] : b.kind === "list" ? b.items : b.kind === "formula" ? [b.expression, b.notes] : b.kind === "table" ? [b.caption, ...b.headers, ...b.rows.flat()] : []));
      const examples = (page.workedExamples ?? []).flatMap((e) => [e.scenario, ...e.outputs.flat()]);
      for (const text of [page.title, page.metaDescription, page.leadSummary, ...blocks, ...examples, ...(page.calculator?.fallbackRows.flat() ?? [])]) {
        const wanted = comparableText(text.replaceAll("<", "&lt;"));
        assert.ok(wanted === "" || covered.includes(wanted), `${page.slug} does not account for: ${text}`);
      }
    }
  });

  it("gives every statement a basis of its own, and never lets a label or a scope carry a figure", () => {
    let count = 0;
    for (const page of PAGES) {
      surfacesOfPage(page).forEach((surface, i) => {
        const statements = statementsOf(surface);
        const entry = LEDGER.pages[page.slug]![i]!;
        const at = `${page.slug} ${surface.name}`;
        assert.equal(entry.sentences.length, statements.length, `${at} has ${statements.length} sentences`);
        for (const [j, basis] of entry.sentences.entries()) {
          count++;
          if (typeof basis === "object") {
            assert.ok("file" in basis ? Object.hasOwn(LEDGER.files, basis.file) : basis.official.length > 0, `${at}: "${statements[j]}" names no passage`);
            continue;
          }
          assert.ok(["calculation", "bls_data", "scope", "label", "generated"].includes(basis), `${at}: unknown basis '${String(basis)}'`);
          // An amount or a percentage is never just context or a name: it is quoted, recomputed, or BLS data.
          if (basis === "scope" || basis === "label") assert.ok(!/\$\d|\d%/.test(statements[j]!), `${at}: "${statements[j]}" states a figure without evidence`);
          if (basis === "label") assert.match(surface.name, /^(?:title|tool|heading:\d+)$/, `${at} asserts something, so it is not a label`);
          assert.equal(basis === "generated", /^(?:reference|table:\d+)$/.test(surface.name), `${at}: only tables are generated, and all of them are`);
        }
      });
    }
    assert.ok(count > 1_800, `${count} statements`);
  });

  it("splits sentences where a reader would", () => {
    const text = "Use Pub. L. 119-21. The U.S. Treasury pays $5. It opens at 8:30 a.m. Eastern Time. Is that all? Yes.";
    assert.deepEqual(sentencesOf(text), ["Use Pub. L. 119-21.", "The U.S. Treasury pays $5.", "It opens at 8:30 a.m. Eastern Time.", "Is that all?", "Yes."]);
    assert.deepEqual(sentencesOf("one item;\nanother. Two parts."), ["one item;", "another.", "Two parts."]);
  });

  it("quotes only official documents, and every listed document and file is used", () => {
    const used = new Set<string>();
    for (const { page, entry } of ENTRIES) {
      for (const { document, quote } of passagesOf(entry)) {
        assert.ok(Object.hasOwn(LEDGER.documents, document), `${page}: unknown document ${document}`);
        assert.ok(comparableText(quote).split(" ").length >= 4, `${page}: "${quote}" is too short to identify a passage`);
        used.add(document);
      }
      for (const basis of entry.sentences) if (typeof basis === "object" && "file" in basis) used.add(basis.file);
    }
    assert.deepEqual([...Object.keys(LEDGER.documents), ...Object.keys(LEDGER.files)].filter((d) => !used.has(d)), []);
    for (const url of [...Object.values(LEDGER.documents), ...Object.values(LEDGER.files).map((f) => f.url)]) {
      assert.equal(new URL(url).protocol, "https:");
      assert.match(new URL(url).host, OFFICIAL_HOST);
    }
    for (const { sha256 } of Object.values(LEDGER.files)) assert.match(sha256, /^[0-9a-f]{64}$/);
  });

  it("quotes statements, not headings, menus or page code", () => {
    const VERB = /\b(?:figured|affects|resides|is|are|was|were|be|been|has|have|had|do|does|did|can|cannot|may|must|shall|should|will|would|means?|appl(?:y|ies|ied)|includes?|pays?|paid|owe|used?|get|make|made|take|counts?|change[sd]?|publish(?:es|ed)?|updated|rounded|rounding|sets?|begins?|ends?|receives?|deduct(?:ed|ing)?|give[sn]?|choose|enter|multiply|divid(?:e|ed|ing)|withheld|withhold|requires?|earned|increase[sd]?|reduc(?:e|es|ed|ing)|base[ds]?|computed?|calculates?|covers?|starts?|depends?|filed?|files|issued?|states?|adjust(?:ed|ment)?|limited|exceed(?:s|ing)?|determined|works?|sells?|offering|convert|anticipates|assuming|purchase|settle|collects?|acquired|satisfied|treated|considered|proposed|recognized|agree|specify|hold|cash|lose|claim|qualify|attach|prove|record|surveys|asks|remove|reflect|establishes|remain|cost|provides?|imposed|prescribe[ds]?|consists?|announce[sd]?)\b/i;
    const PAGE_CODE = /<|src=|datePosted|Skip to|INFORMATION FOR|Toggle|Breadcrumb/;
    const bad = ENTRIES.flatMap(({ page, entry }) => passagesOf(entry).filter(({ quote }) => PAGE_CODE.test(quote) || (quote.split(" ").length < 8 && !VERB.test(quote) && !/\d/.test(quote))).map(({ document, quote }) => `${page} ${document}: ${quote}`));
    assert.deepEqual([...new Set(bad)], []);
  });

  it("does not quote another year or amount from a page that its agency rewrites", () => {
    // These addresses keep one text for good, or are amended only by law.
    const LASTING = /uscode\.house\.gov|ecfr\.gov|govinfo\.gov|congress\.gov|\/newsroom\/|\/press-releases\/|\/news-release\/|feds-notes|2026-2027|dear-colleague/;
    const figures = (text: string): readonly string[] => [...text.matchAll(/\$\d[\d,.]*\d|\$\d|\b(?:19|20)\d\d\b/g)].map((m) => m[0].replace(/[.,]$/, ""));
    const bad: string[] = [];
    for (const page of PAGES) {
      surfacesOfPage(page).forEach(({ text }, i) => {
        for (const { document, quote } of passagesOf(LEDGER.pages[page.slug]![i]!)) {
          if (LASTING.test(LEDGER.documents[document]!)) continue;
          const extra = figures(quote).filter((f) => !text.includes(f) && f !== "$0" && !/^(?:19\d\d|200\d|201\d)$/.test(f)); // history does not change
          if (extra.length > 0) bad.push(`${page.slug} ${document} [${extra.join(" ")}]: ${quote}`);
        }
      });
    }
    assert.deepEqual([...new Set(bad)], []);
  });

  it("has every rate and amount of a formula in an official passage, or in another text of the page that rests on one", () => {
    // Arithmetic, not figures: 5/9 and 5/12 of 1% a month (42 U.S.C. 402(q)), and the distance between the two bend points.
    const arithmetic = new Map<string, readonly string[]>([["social-security-claiming-breakeven", ["900", "1200"]], ["social-security-pia-bend-points", ["6737"]]]);
    let checked = 0;
    for (const page of PAGES) {
      const passages = LEDGER.pages[page.slug]!.flatMap((e) => passagesOf(e).map((q) => q.quote)).join(" ");
      const others = JSON.stringify({ ...page, blocks: page.blocks.filter((x) => x.kind !== "formula") });
      const known = `${passages} ${others}`.replaceAll(",", "");
      for (const block of page.blocks) {
        if (block.kind !== "formula") continue;
        for (const [n] of block.expression.replace(/\$[\d,]+/g, (amount) => amount.replaceAll(",", "")).matchAll(/(?<![\w.])\d+(?:\.\d+)?/g)) {
          const value = Number(n);
          // Small whole numbers and 100 are counts, months and percent signs.
          if ((Number.isInteger(value) && value <= 250) || arithmetic.get(page.slug)?.includes(n)) continue;
          const forms = [String(value), n, ...(value < 1 ? [String(Number((value * 100).toFixed(4))), (value * 100).toFixed(1), (value * 100).toFixed(2)] : [])];
          assert.ok(forms.some((f) => new RegExp(`(?<![\\d.])${f.replace(".", "\\.")}(?!\\d|\\.\\d)`).test(known)), `${page.slug}: ${n} in "${block.expression}"`);
          checked++;
        }
      }
    }
    assert.ok(checked >= 25, String(checked));
  });

  it("finds a passage despite markup and typography, but never inside a longer figure", () => {
    const text = comparableText("<p>The rate&nbsp;is <b>5.51</b>&amp;#37; &mdash; you&#8217;ll pay <script>1.23</script>$2,400.</p>");
    assert.ok(containsPassage(text, "rate is 5.51% - you'll pay $2,400"));
    assert.ok(!containsPassage(text, "1.23"));
    assert.ok(!containsPassage(comparableText("a rate of 15.51 percent"), "5.51 percent"));
    assert.ok(!containsPassage(text, "—"));
  });

  it("watches for every figure a page calls unpublished", () => {
    const waiting = PAGES.filter((p) => surfacesOfPage(p).some(({ text }) => /had not been published when this page was last updated/.test(text)));
    assert.deepEqual(waiting.map((p) => p.slug).sort(), LEDGER.awaiting.map((a) => a.page).sort());
    for (const a of LEDGER.awaiting) {
      assert.equal(a.url === undefined, a.appears === undefined, a.figure);
      if (a.url !== undefined) assert.match(new URL(a.url).host, OFFICIAL_HOST);
      assert.match(a.recheck_by, /^2027-\d\d-\d\d$/);
    }
    const rates = { page: "p", figure: "2027 rates", url: "https://www.irs.gov/x", appears: "2027", recheck_by: "2027-01-15" };
    assert.equal(awaitedProblem(rates, "rates for 2026", "2026-12-23"), null);
    assert.match(awaitedProblem(rates, "rates for 2027", "2026-12-23") ?? "", /may be published now/);
    assert.match(awaitedProblem(rates, "rates for 2026", "2027-01-15") ?? "", /look again/);
    assert.match(awaitedProblem(rates, null, "2027-01-15") ?? "", /look again/);
  });

  it("rereads every year of CPI-U averages within a week", () => {
    const years = new Set<number>();
    for (let day = 1; day <= 7; day++) {
      const [from, to] = cpiYearsFor(new Date(Date.UTC(2027, 0, day)));
      assert.ok(to - from < 10, "the API serves ten years at most");
      for (let year = from; year <= to; year++) years.add(year);
    }
    assert.deepEqual([...years].sort(), Object.keys(CPI_U_ANNUAL_AVERAGE.value).map(Number));
    assert.equal(cpiAverageProblems(new Map(), 1970, 1979).length, 10, "no data is a problem, not a match");
  });
});

/** What the BLS API served on 2026-12-24 for the fixture briefs, typed here on its own. */
const SERVED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  CUSR0000SA0: { "2026-10": 337.476, "2026-11": 337.196 },
  CUUR0000SA0: { "2025-11": 324.122, "2026-11": 336.04 },
  CUSR0000SAF1: { "2026-10": 352.134, "2026-11": 353.972 },
  CUUR0000SAF1: { "2025-11": 341.721, "2026-11": 353.273 },
  CUSR0000SA0E: { "2026-10": 340.197, "2026-11": 324.69 },
  CUUR0000SA0E: { "2025-11": 279.588, "2026-11": 318.512 },
  CUSR0000SETB01: { "2026-10": 380.468, "2026-11": 347.809 },
  CUUR0000SETB01: { "2025-11": 276.152, "2026-11": 337.531 },
  CUSR0000SAH1: { "2026-10": 433.224, "2026-11": 434.992 },
  CUUR0000SAH1: { "2025-11": 418.593, "2026-11": 433.96 },
  CUSR0000SA0L1E: { "2026-10": 339.9, "2026-11": 340.732 },
  CUUR0000SA0L1E: { "2025-11": 330.425, "2026-11": 339.968 },
  CES0000000001: { "2026-09": 159071, "2026-10": 159215, "2026-11": 159209 },
  CES0500000003: { "2026-11": 38.1 },
  LNS14000000: { "2026-11": 4 },
  LNS11300000: { "2026-11": 61.8 },
};
const served = (change: Readonly<Record<string, Readonly<Record<string, number>>>> = {}): ServedSeries =>
  new Map(Object.entries(SERVED).map(([id, months]) => [id, new Map(Object.entries({ ...months, ...change[id] }))]));

describe("evidence for the release briefs", () => {
  const BRIEFS = [FIXTURE_CPI, FIXTURE_JOBS];

  it("agrees with a second BLS service, which the release parser never saw", () => {
    assert.deepEqual(seriesNeeded(BRIEFS), Object.keys(SERVED).sort());
    assert.deepEqual(revisionProblems(BRIEFS, served()), []);
    assert.ok(STEP0_NEWS_PAGES.length >= 1);
  });

  it("files a routine revision as a new vintage, and a change to a final index as the agency's correction", () => {
    const payrolls = served({ CES0000000001: { "2026-11": 159_300 } });
    assert.deepEqual(revisionsIn(FIXTURE_JOBS, payrolls), [{ fact: "payrolls.now", class: "new_vintage", was: "-6000", now: "85000" }]);
    assert.match(revisionProblems(BRIEFS, payrolls).join(), /jobs-november-2026: payrolls\.now was -6000 and is now 85000 \(new_vintage\)/);
    assert.deepEqual(revisionsIn(FIXTURE_CPI, served({ CUUR0000SA0: { "2026-11": 337 } })), [{ fact: "all.year", class: "agency_correction", was: "3.7", now: "4.0" }]);
    assert.deepEqual(revisionsIn(FIXTURE_JOBS, new Map()), [], "a month the service no longer lists is not a revision");
  });

  it("keeps the first figure, adds one dated note for each change, and then has nothing left to say", () => {
    const payrolls = served({ CES0000000001: { "2026-11": 159_300 } });
    const at = "2027-01-08T15:00:00Z";
    const noted = withRevisions(FIXTURE_JOBS, revisionsIn(FIXTURE_JOBS, payrolls), at);
    assert.deepEqual(noted.facts, FIXTURE_JOBS.facts);
    assert.equal(noted.updatedUtc, at);
    assert.equal(noted.revisions.length, 1);
    assert.match(noted.revisions[0]!.note, /was -6,000 and is now 85,000\.$/);
    assert.deepEqual(revisionsIn(noted, payrolls), []);
    assert.equal(withRevisions(noted, [{ fact: "payrolls.now", class: "new_vintage", was: "-6000", now: "85000" }], at), noted, "the same note is never added twice");
    // A subsequent benchmark revision back to the original value must still be recorded (A -> B -> A).
    const reverted = withRevisions(noted, revisionsIn(noted, served()), "2027-02-05T15:00:00Z");
    assert.equal(reverted.revisions.length, 2);
    assert.match(reverted.revisions[1]!.note, /was 85,000 and is now -6,000\.$/);
    // Negative zero in a level series formats cleanly without a leading minus sign.
    const zeroRate = revisionsIn(FIXTURE_JOBS, served({ LNS14000000: { "2026-11": -0.001 } }));
    assert.deepEqual(zeroRate, [{ fact: "unemployment.now", class: "new_vintage", was: "4.0", now: "0.0" }]);
  });

  it("calls a difference between a brief and its own release our error", () => {
    const release = archivedReleases("cpi").at(-1)!;
    assert.deepEqual(releaseProblems(FIXTURE_CPI, CPI, release.excerpt), []);
    const wrong = edited(FIXTURE_CPI, (d) => (d.facts.find((f) => f.id === "energy.month")!.value = "4.6"));
    assert.deepEqual(releaseProblems(wrong, CPI, release.excerpt), ["cpi-november-2026: energy.month is 4.6, and the release says -4.6 (our_bug)"]);
    assert.match(releaseProblems(FIXTURE_CPI, CPI, archivedReleases("cpi").at(-2)!.excerpt).join(), /period is 2026-11, and the release says 2026-10/);
    assert.match(releaseProblems(FIXTURE_CPI, CPI, "<p>gone</p>").join(), /can no longer be read/);
  });
});
