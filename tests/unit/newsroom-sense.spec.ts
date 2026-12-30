/** Reading the official sources: strict parsers, limits, freshness, and a memory that never overwrites (NEWSROOM D1, D5). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { officialUrl } from "../../packages/newsroom/src/adapters/found.ts";
import { parseXml, textOfNode } from "../../packages/newsroom/src/adapters/xml.ts";
import { easternToUtc, slotOf } from "../../packages/newsroom/src/clock.ts";
import { advance, claimSlot, eventSteps, holdHasExpired, observationId, observe, recordFailure, type Observation } from "../../packages/newsroom/src/ledger.ts";
import { documentLimits, sourceById, SOURCES } from "../../packages/newsroom/src/registry.ts";
import { CIRCUIT_FAILURES, CIRCUIT_OPEN_HOURS, mayFetch, parseSource, senseSource, stalenessProblem, type FetchRecord } from "../../packages/newsroom/src/sense.ts";
import { bodyText, comparableText, decodeEntities } from "../../packages/newsroom/src/text.ts";
import { collectReleases, fetchSources } from "../../scripts/newsroom.ts";
import { createMemoryStore } from "../helpers/memoryStore.ts";

const NOW = "2026-12-24T15:00:00Z";
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const rss = (items: string): string => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items}</channel></rss>`;
const item = (title: string, link: string, date = "Thu, 10 Dec 2026 13:30:00 GMT"): string => `<item><title>${title}</title><link>${link}</link><guid>${link}</guid><pubDate>${date}</pubDate></item>`;
const cpi = sourceById("bls-cpi");
const observation = (over: Partial<Observation> = {}): Observation => ({ id: "x", sourceId: "bls-cpi", externalId: "1", title: "t", url: "https://www.bls.gov/a", firstSeenUtc: NOW, claimedUtc: NOW, snapshotKey: "snapshots/x", ...over });

describe("the XML reader", () => {
  it("reads elements, attributes, CDATA and entities", () => {
    const root = parseXml(bytes(`<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><b><![CDATA[<i>5</i>]]> &#36;3</b><c/></a>`));
    assert.deepEqual([root.name, root.attributes, textOfNode(root)], ["a", { x: "1 & 2" }, "<i>5</i> $3"]);
  });

  it("refuses DOCTYPE and ENTITY wherever they stand, and anything not well formed", () => {
    const hostile: readonly (readonly [string, RegExp])[] = [
      [`<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>`, /DOCTYPE and ENTITY/],
      [`<a><![CDATA[x]]><!ENTITY b "c"></a>`, /DOCTYPE and ENTITY/],
      [`<a><!-- <!doctype html> --></a>`, /DOCTYPE and ENTITY/],
      [`<a>&xxe;</a>`, /unknown entity/],
      [`<a>&constructor;</a>`, /unknown entity/],
      [`<a>&toString;</a>`, /unknown entity/],
      [`<a>&#0;</a>`, /invalid character reference/],
      [`<a>&#xd800;</a>`, /invalid character reference/],
      [`<![CDATA[outside]]><a/>`, /CDATA outside/],
      [`<a></a x="1">`, /closes nothing/],
      [`<a></a/>`, /closes nothing/],
      [`<a x="1" x="2"/>`, /duplicate attribute/],
      [`<a><b></a></b>`, /closes nothing/],
      [`<a><b></b>`, /never closed/],
      [`<a/><b/>`, /one root/],
      [`<a>${"<b>".repeat(40)}${"</b>".repeat(40)}</a>`, /nested too deeply/],
      [`<a>${"<b/>".repeat(60_001)}</a>`, /too many parts/],
      [`<a x=1/>`, /not well formed/],
    ];
    for (const [text, message] of hostile) assert.throws(() => parseXml(bytes(text)), message, text.slice(0, 60));
    assert.throws(() => parseXml(bytes("x".repeat(5_000_001))), /too large/);
    assert.throws(() => parseXml(new Uint8Array([0x3c, 0xff, 0xfe])));
  });

  it("decodes HTML entities without prototype leaks or quadratic backtracking", () => {
    assert.equal(decodeEntities("&constructor;&toString;&#55296;"), "   ");
    const hostileScripts = `${"<script>".repeat(8_000)}<p>Rate is 4.5%.</p>`;
    const start = performance.now();
    assert.ok(comparableText(hostileScripts).includes("rate is 4.5 %"));
    assert.ok(bodyText(`${"<!--".repeat(8_000)}<p>Hello world.</p>`).includes("Hello world."));
    assert.ok(performance.now() - start < 1_000, "unclosed tags must scan in linear time");
  });
});

describe("the adapters", () => {
  it("keep only links on the source's own hosts, and repair the forms that agencies print", () => {
    const read = parseSource(cpi, bytes(rss(item("A &amp; B", "http://www.bls.gov/a#x") + item("off", "https://evil.example/a") + item("script", "javascript:alert(1)") + item("user", "https://www.bls.gov@evil.example/") + item("look-alike", "https://www.bls.gov.evil.example/a"))));
    assert.deepEqual(read.items.map((i) => [i.title, i.url]), [["A & B", "https://www.bls.gov/a"]]);
    assert.equal(officialUrl("www.bea.gov/news/2026/gdp", "https://apps.bea.gov/rss/rss.xml", ["apps.bea.gov", "www.bea.gov"]), "https://www.bea.gov/news/2026/gdp");
    assert.equal(officialUrl("/x", "https://www.bls.gov/feed", ["www.bls.gov"]), "https://www.bls.gov/x");
    for (const bad of ["https://www.bls.gov:8443/x", "https://www.bls.gov/%3Ca%3E", "ftp://www.bls.gov/x", "//evil.example/x"]) assert.equal(officialUrl(bad, "https://www.bls.gov/", ["www.bls.gov"]), null, bad);
  });

  it("read calendars in Washington time, on both sides of a clock change", () => {
    const event = (start: string, name: string): string => `BEGIN:VEVENT\r\nDTSTART${start}\r\nSUMMARY:${name}\r\nEND:VEVENT\r\n`;
    const calendar = (events: string): Uint8Array => bytes(`BEGIN:VCALENDAR\r\n${events}END:VCALENDAR\r\n`);
    const read = parseSource(sourceById("bls-calendar"), calendar(event(";TZID=US-Eastern:20261014T083000", "Consumer Price Index") + event(";TZID=US-Eastern:20261210T083000", "Consumer Price Index") + event(";VALUE=DATE:20261225", "Holiday")));
    assert.deepEqual(read.slots.map((s) => s.dueUtc), ["2026-10-14T12:30:00Z", "2026-12-10T13:30:00Z"]);
    assert.throws(() => parseSource(sourceById("bls-calendar"), calendar(event(";TZID=Mars:20261210T083000", "x"))), /unknown time zone/);
    assert.throws(() => parseSource(sourceById("bls-calendar"), calendar(event(":20269999T999900Z", "x"))), /invalid UTC time/);
    assert.throws(() => parseSource(sourceById("bls-calendar"), calendar(event(":20261210T133061Z", "x"))), /invalid time/);
    assert.throws(() => easternToUtc("2027-03-14", "02:30"), /does not exist/);
    assert.throws(() => parseSource(sourceById("bls-calendar"), bytes("<html>")), /not an iCalendar/);
  });

  it("read the Federal Register strictly, and an answer without a match as empty", () => {
    const register = sourceById("federal-register");
    const document = { document_number: "2026-1", title: "A <i>rule</i>", type: "Rule", publication_date: "2026-12-23", effective_on: "2027-02-22", html_url: "https://www.federalregister.gov/documents/2026/12/23/2026-1/a" };
    const read = parseSource(register, bytes(JSON.stringify({ count: 1, results: [document] })));
    assert.deepEqual(read.items[0], { externalId: "2026-1", title: "A rule", url: document.html_url, claimedUtc: "2026-12-23T00:00:00Z", documentType: "Rule", effectiveOn: "2027-02-22" });
    const badEffective = parseSource(register, bytes(JSON.stringify({ count: 1, results: [{ ...document, effective_on: "2027-02-30" }] })));
    assert.equal(badEffective.items[0]!.effectiveOn, undefined);
    assert.deepEqual(parseSource(register, bytes('{"count":0}')).items, []);
    assert.throws(() => parseSource(register, bytes(JSON.stringify({ results: [{ ...document, html_url: "https://evil.example/" }] }))), /no usable number or address/);
    assert.throws(() => parseSource(register, bytes('{"error":"x"}')), /not a list/);
  });

  it("fail loudly when a news page no longer looks the way it did, and stay linear on unclosed links", () => {
    const irs = sourceById("irs-news");
    const page = `<a href="/newsroom/interest-rates-increase-for-the-first-quarter-of-2027">Interest rates increase</a><p>Nov. 24, 2026</p>`;
    assert.deepEqual(parseSource(irs, bytes(page)).items.map((i) => [i.title, i.claimedUtc]), [["Interest rates increase", "2026-11-24T00:00:00Z"]]);
    assert.throws(() => parseSource(irs, bytes("<p>We have a new design</p>")), /No link on the page matches/);
    const start = performance.now();
    assert.throws(() => parseSource(irs, bytes(`<a href="/newsroom/x">`.repeat(8_000))), /No link on the page matches/);
    assert.ok(performance.now() - start < 1_000, "unclosed anchors must scan in linear time");
  });

  it("turn one unreadable source into a problem, and leave the others alone", () => {
    assert.match(senseSource(cpi, bytes("<html>"), { snapshotKey: "x", nowUtc: NOW }).problem ?? "", /bls-cpi could not be read/);
    assert.equal(senseSource(cpi, bytes(rss(item("CPI", "https://www.bls.gov/a"))), { snapshotKey: "x", nowUtc: NOW }).observations.length, 1);
  });
});

describe("freshness and limits", () => {
  it("counts old or unreadable dates as a failure even when the server says 200", () => {
    const old = rss(item("CPI", "https://www.bls.gov/a", "Mon, 10 Aug 2026 12:30:00 GMT"));
    const sensed = senseSource(cpi, bytes(old), { snapshotKey: "x", nowUtc: NOW });
    assert.match(sensed.problem ?? "", /bls-cpi is stale/);
    assert.deepEqual(sensed.observations, [], "nothing in it is used");
    assert.match(stalenessProblem(cpi, null, NOW) ?? "", /gives no date/);
    assert.match(stalenessProblem(cpi, "not-a-date", NOW) ?? "", /unreadable date/);
    assert.equal(stalenessProblem(cpi, "2026-12-10T13:30:00Z", NOW), null);
  });

  it("spaces its requests, stops at the daily limit, and rests after three failures", () => {
    const at = (minutesAgo: number, ok = true): FetchRecord => ({ atUtc: new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString(), ok, detail: "" });
    const reason = (history: readonly FetchRecord[]) => {
      const p = mayFetch(cpi, history, NOW);
      return p.allowed ? "yes" : p.reason;
    };
    assert.equal(reason([]), "yes");
    assert.equal(reason([at(5)]), "too_soon");
    assert.equal(reason([{ atUtc: "not-a-date", ok: true, detail: "" }]), "too_soon");
    assert.equal(reason([at(11)]), "yes");
    assert.equal(reason(Array.from({ length: cpi.limits.dailyRequests }, (_, i) => at(800 - i))), "daily_limit");
    assert.equal(CIRCUIT_FAILURES, 3);
    assert.equal(reason([at(50, false), at(40, false)]), "yes", "two failures");
    assert.equal(reason([at(50, false), at(40, false), at(30, false)]), "circuit_open");
    assert.equal(reason([at(50, false), at(40, false), { atUtc: "not-a-date", ok: false, detail: "" }]), "circuit_open");
    assert.equal(reason([at(50, false), at(40), at(30, false)]), "yes", "not in a row");
    const longAgo = CIRCUIT_OPEN_HOURS * 60 + 1;
    assert.equal(reason([at(longAgo + 20, false), at(longAgo + 10, false), at(longAgo, false)]), "yes", "one try after the rest");
    assert.equal(mayFetch({ ...cpi, mode: "off" }, [], NOW).allowed, false);
  });

  it("gives every source a host of its own, a limit, an age and a right to be read", () => {
    assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length);
    for (const s of SOURCES) {
      assert.ok(s.allowedHosts.includes(new URL(s.url).hostname) && s.allowedHosts.every((h) => /\.gov$/.test(h)), s.id);
      assert.ok(s.limits.maxBytes <= 8_000_000 && s.limits.timeoutMs <= 90_000 && s.limits.dailyRequests <= 150 && s.maxAgeHours > 0, s.id);
      assert.match(s.rights.basis, /105/);
      assert.ok(s.mode === "on" || (s.note ?? "") !== "", `${s.id} is off without a reason`);
    }
    assert.throws(() => documentLimits("https://fred.stlouisfed.org/x"), /not in the source registry/);
    assert.throws(() => sourceById("nothing"), /No source/);
  });
});

describe("the ledger", () => {
  it("gives a slot to the first clock and to no other", async () => {
    const store = createMemoryStore();
    const slot = slotOf(new Date("2026-12-24T15:07:12Z"), 10);
    assert.equal(slot, "2026-12-24T15:00:00Z");
    const claims = await Promise.all(["cloudflare", "github", "person"].map((clock) => claimSlot(store, slot, { clock, runId: clock, atUtc: NOW })));
    assert.equal(claims.filter(Boolean).length, 1);
  });

  it("keeps the first sight of an item, however often it is read", async () => {
    const store = createMemoryStore();
    const id = observationId("bls-cpi", observation());
    const first = await observe(store, observation({ id }));
    const again = await observe(store, observation({ id, firstSeenUtc: "2026-12-25T15:00:00Z" }));
    assert.deepEqual([first.isNew, again.isNew, again.observation.firstSeenUtc], [true, false, NOW]);
    assert.notEqual(observationId("bls-cpi", observation({ title: "changed" })), id);
  });

  it("allows only the steps an event can take, and only one run to take each", async () => {
    const store = createMemoryStore();
    const step = { atUtc: NOW, reason: "x" };
    await assert.rejects(advance(store, "e:1", "READY", step), /cannot go from nothing to READY/);
    await advance(store, "e:1", "OBSERVED", step);
    await assert.rejects(advance(store, "e:1", "LIVE", step), /cannot go from OBSERVED to LIVE/);
    const both = await Promise.all([advance(store, "e:1", "DECIDED", step), advance(store, "e:1", "DECIDED", step)]);
    assert.equal(both.filter((s) => s !== null).length, 1);
    await advance(store, "e:1", "DROPPED", step);
    await assert.rejects(advance(store, "e:1", "DECIDED", step), /cannot go from DROPPED/);
    await assert.rejects(recordFailure(store, "e:1", step), /has ended/);
  });

  it("ends an event after three failed tries, and a hold after 72 hours", async () => {
    const store = createMemoryStore();
    const step = { atUtc: NOW, reason: "x" };
    await advance(store, "e", "OBSERVED", step);
    await advance(store, "e", "DECIDED", { ...step, detail: { a: 1 } });
    for (const state of ["DECIDED", "DECIDED", "DEAD_LETTER"]) assert.equal((await recordFailure(store, "e", step))?.state, state);
    const steps = await eventSteps(store, "e");
    assert.deepEqual(steps.map((s) => s.n), [1, 2, 3, 4, 5]);
    const held = { n: 1, state: "HELD", atUtc: "2026-12-21T15:00:01Z", reason: "", attempts: 0 } as const;
    assert.deepEqual([holdHasExpired(held, NOW), holdHasExpired({ ...held, atUtc: "2026-12-21T15:00:00Z" }, NOW)], [false, true]);
  });
});

describe("the fetching job", () => {
  const inTemp = async (run: (dir: string) => Promise<void>): Promise<void> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-sense-"));
    try {
      await run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it("keeps each document, records each request, and leaves out what was handled before", () =>
    inTemp(async (dir) => {
      const store = createMemoryStore();
      const asked: string[] = [];
      const fetchDocument = async (url: string, limits: { readonly allowedHostnames: readonly string[] }) => {
        asked.push(url);
        assert.ok(limits.allowedHostnames.includes(new URL(url).hostname));
        return url.includes("cpi") ? { failure: "HTTP 503" } : { bytes: bytes(`body of ${url}`) };
      };
      const first = await fetchSources(store, dir, NOW, fetchDocument);
      const on = SOURCES.filter((s) => s.mode !== "off");
      assert.deepEqual([asked.length, first.sources.length, first.problems], [on.length, on.length - 1, ["bls-cpi could not be read: HTTP 503"]]);
      const [one] = first.sources;
      assert.ok(store.objects.has(one!.snapshotKey) && fs.existsSync(path.join(dir, one!.file)));
      asked.length = 0;
      await fetchSources(store, dir, NOW, fetchDocument);
      assert.deepEqual(asked, [], "the interval of each source is kept across runs");
      await store.createOnly(`parsed/${one!.id}/${one!.snapshotKey.replace("snapshots/", "")}.json`, bytes("{}"));
      const later = await fetchSources(store, dir, "2026-12-25T15:00:00Z", fetchDocument);
      assert.ok(!later.sources.some((s) => s.id === one!.id));
      assert.equal(later.sources.length, on.length - 2, "a document whose run stopped is read again");
    }));

  it("fetches a release with its second surface, and lets one failure stay alone", () =>
    inTemp(async (dir) => {
      const work = [
        { key: "fed:fomc:2026-12-09", template: "fed-fomc", period: "2026-12-09", url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm" },
        { key: "bls:cpi:2026-11", template: "bls-cpi", period: "2026-11", url: "https://www.bls.gov/news.release/archives/cpi_12102026.htm" },
      ];
      const fetched = await collectReleases(work, dir, NOW, async (url) => (url.includes("bls") ? { failure: "HTTP 403" } : { bytes: bytes(url) }));
      assert.deepEqual(fetched.items.map((i) => [i.file, i.secondFile, i.problem]), [["0.html", "0-second.html", null], [null, null, `${work[1]!.url}: HTTP 403`]]);
      assert.equal(fs.readFileSync(path.join(dir, "0-second.html"), "utf8"), "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a1.htm");
      await assert.rejects(collectReleases([{ ...work[1]!, url: "https://evil.example/x" }], dir, NOW, async () => ({ failure: "x" })), /not in the source registry/);
    }));
});
