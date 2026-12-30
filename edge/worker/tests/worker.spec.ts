import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildNeutralPages, WAVE1_UTILITY_PAGES } from "../../../packages/compiler/src/index.ts";
import { cohortOrderForDay, dayInAdsenseTzOf } from "../../../packages/contracts/src/cohortPath.ts";
import type { EdgeManifestPage } from "../../../packages/contracts/src/controlPlane.ts";
import { parsePvLogRecord, type PvLogRecord } from "../../../packages/contracts/src/pvRecord.ts";
import { computeR30CompositeHash, computeRawSha256Hex } from "../../../packages/signing/canonical.ts";
import {
  createEdge,
  edgeRequest,
  HUMAN_UA,
  KILL_NOTHING,
  manifestPayload,
  PUBLISHER_ID,
  POINTER,
  RELEASE_ID,
  releaseBucket,
  SLOT_MAP,
  type EdgeHarness,
} from "../../../tests/helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext, TEST_AD_BOOT } from "../../../tests/helpers/signingFixture.ts";
import { buildAdFreeCsp, buildMonetizedUsCsp } from "../src/headers.ts";
import worker, { buildCanonicalCacheKey, handleWorkerFetch, matchesEtag, otherSpellings, urlPathToR2HtmlKey } from "../src/index.ts";
import { clearEdgeControlCache } from "../src/killSwitch.ts";
import { stampMonetizedAdMarkers } from "../src/markerTransform.ts";
import { clearReleaseCache } from "../src/release.ts";
import { withoutRemovedPages } from "../src/removed.ts";
import type { CacheLike, WorkerEnv } from "../src/types.ts";

const ctx = createEphemeralSigningContext();
const { page, envelope, compiled } = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);
const SLUG = page.calculator!.slug;
const FRAME_PATH = `/tools/calc/${SLUG}/frame.html`;
const FRAME_HTML = "<!DOCTYPE html><title>frame</title>";
const MANIFEST_ENTRY: EdgeManifestPage = {
  plane: "utility_reference",
  cohort: "utility",
  compositeHashSha256: compiled.compositeHashSha256,
  htmlSha256: compiled.htmlSha256,
  monetization: "signed_ads",
};
const manifest = (entry: Partial<EdgeManifestPage> = {}) =>
  manifestPayload(TEST_AD_BOOT, { [page.urlPath]: { ...MANIFEST_ENTRY, ...entry } }, { [SLUG]: computeRawSha256Hex(FRAME_HTML) });

describe("Edge Worker", () => {
  let edge: EdgeHarness;
  beforeEach(() => {
    edge = createEdge(ctx);
    edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
    edge.html.objects.set(FRAME_PATH.slice(1), FRAME_HTML);
    edge.manifests.add(manifest(), 60);
  });

  const get = (target: string, init: Parameters<typeof edgeRequest>[1] = {}, env: WorkerEnv = edge.env) =>
    handleWorkerFetch(edgeRequest(target, init), env);
  const servesAds = async (env: WorkerEnv = edge.env): Promise<boolean> => {
    const res = await get(page.urlPath, {}, env);
    assert.equal(res.status, 200);
    const html = await res.text();
    const ads = html.includes("adsbygoogle");
    // Ads and the script policy always change together.
    assert.equal((res.headers.get("Content-Security-Policy") ?? "").includes("script-src 'none'"), !ads);
    assert.ok(ads || !/ad-boot|<!--ad:begin slot=(?!adsense_verify)|__LB_/.test(html));
    return ads;
  };
  const securityEvents = () => edge.logs.map((l) => JSON.parse(l) as { event: string; kind?: string }).filter((l) => l.event === "lb_security");
  const pageviews = (): PvLogRecord[] => edge.logs.map((l) => parsePvLogRecord(JSON.parse(l))).filter((r) => r !== null);

  describe("monetized US pages (CRIT-01 / SIG-04)", () => {
    it("stamps a fresh nonce and the publisher ID, is never cacheable or 304, and keeps the signed hash", async () => {
      const first = await get(page.urlPath, {
        headers: { "If-None-Match": '"x"', "If-Modified-Since": "Wed, 21 Oct 2099 07:28:00 GMT" },
      });
      assert.equal(first.status, 200);
      assert.equal(first.headers.get("ETag"), null);
      assert.equal(first.headers.get("Last-Modified"), null);
      assert.equal(first.headers.get("Cache-Control"), "private, no-cache, no-transform");
      assert.equal(first.headers.get("Server-Timing"), 'geo;desc="US"');
      const nonceOf = (res: Response) => /'nonce-([^']+)'/.exec(res.headers.get("Content-Security-Policy") ?? "")?.[1];
      const nonce = nonceOf(first);
      assert.match(nonce ?? "", /^[A-Za-z0-9+/=]{24}$/);
      const html = await first.text();
      assert.deepEqual(new Set([...html.matchAll(/nonce="([^"]*)"/g)].map((m) => m[1])), new Set([nonce]));
      assert.ok(html.includes(`data-ad-client="${PUBLISHER_ID}"`));
      assert.ok(html.includes(`data-ad-slot="${SLOT_MAP["RAIL_TOP_U"]}"`) && html.includes(`data-ad-slot="${SLOT_MAP["MOB_MID_1_U"]}"`));
      assert.ok(!html.includes("__LB_"));
      assert.notEqual(nonceOf(await get(page.urlPath)), nonce);
      const hashed = computeR30CompositeHash({ ...page, renderedHtml: html, sameOriginAssets: [] });
      assert.equal(hashed.compositeHashSha256, envelope.compositeHashSha256);
      assert.equal(pageviews()[0]!.ads_served, true);
    });

    it("sends Google's strict CSP, with no directive that would block ad frames or requests", () => {
      const csp = buildMonetizedUsCsp("AAAAAAAAAAAAAAAAAAAAAA==");
      assert.ok(csp.includes("script-src 'nonce-AAAAAAAAAAAAAAAAAAAAAA==' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:"));
      assert.ok(csp.includes("object-src 'none'") && csp.includes("base-uri 'none'"));
      assert.ok(!/default-src|frame-src|connect-src|img-src/.test(csp));
      assert.throws(() => buildMonetizedUsCsp("'; script-src *"), /nonce/);
      assert.ok(buildAdFreeCsp().includes("script-src 'none'"));
    });

    it("has no ads without every one of its conditions", async () => {
      assert.equal(await servesAds(), true);
      const without = (key: keyof WorkerEnv): WorkerEnv => Object.fromEntries(Object.entries(edge.env).filter(([k]) => k !== key)) as unknown as WorkerEnv;
      for (const key of ["ADSENSE_PUBLISHER_ID", "AD_SLOT_MAP_JSON", "OWNER_ROOT_PUBLIC_KEY_PEM", "MANIFEST_PUBLIC_KEY_PEM"] as const) {
        clearEdgeControlCache();
        assert.equal(await servesAds(without(key)), false, `${key} missing`);
      }
      clearEdgeControlCache();
      assert.equal(await servesAds({ ...edge.env, ADSENSE_PUBLISHER_ID: 'ca-pub-1"><script>' }), false);
      const { RAIL_TOP_U: _rail, ...partialMap } = SLOT_MAP;
      assert.equal(await servesAds({ ...edge.env, AD_SLOT_MAP_JSON: JSON.stringify(partialMap) }), false, "one unit has no slot ID");
      assert.equal(await servesAds({ ...edge.env, AD_SLOT_MAP_JSON: JSON.stringify({ ...SLOT_MAP, RAIL_TOP_U: '1"onload="x' }) }), false);
      assert.equal(await servesAds({ ...edge.env, AD_SLOT_MAP_JSON: "not json" }), false);
      assert.equal(await servesAds(), true, "the page still qualifies");
    });
  });

  describe("signed edge manifest (R2 bytes, SIG-10)", () => {
    it("monetizes only a page the manifest lists as signed, with exactly these bytes", async () => {
      edge.manifests.add(manifest({ monetization: "ad_free" }));
      assert.equal(await servesAds(), false);
      edge.manifests.add(manifestPayload(TEST_AD_BOOT, {}));
      assert.equal(await servesAds(), false);
      assert.deepEqual(securityEvents(), []);
      edge.manifests.add(manifest({ htmlSha256: "0".repeat(64) }), 60);
      assert.equal(await servesAds(), false);
      assert.deepEqual(securityEvents().map((e) => e.kind), ["ads_refused"]);
    });

    it("refuses R2 bytes that differ from the manifest anywhere, inside a marker or outside", async () => {
      for (const [from, to] of [["</main>", "<p>x</p></main>"], ["</aside>", "<p>x</p></aside>"]] as const) {
        edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html.replace(from, to));
        assert.equal(await servesAds(), false, to);
      }
    });

    it("refuses markers outside the closed template even when the manifest lists their bytes", async () => {
      const smuggled = compiled.html.replace("</aside>", "</aside><p>Buy now</p>");
      edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), smuggled);
      edge.manifests.add(manifest({ htmlSha256: computeRawSha256Hex(smuggled) }));
      assert.equal(await servesAds(), false);
      assert.deepEqual(securityEvents().map((e) => e.kind), ["ads_refused"]);
    });

    it("answers 503 when the stored markers cannot be stripped safely", async () => {
      edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html.replace("<!--ad:end-->", ""));
      const res = await get(page.urlPath, { country: "DE" });
      assert.equal(res.status, 503);
      assert.ok(!(await res.text()).includes("adsbygoogle"));
    });

    it("waits 10 minutes before a page newly gets ads, and none to take them away", async () => {
      const fresh = createEdge(ctx);
      fresh.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
      assert.equal(await servesAds(fresh.env), false, "no manifest yet");
      fresh.manifests.add(manifest(), 9);
      assert.equal(await servesAds(fresh.env), false, "9 minutes after signing");
      const ready = createEdge(ctx);
      ready.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
      ready.manifests.add(manifest(), 11);
      assert.equal(await servesAds(ready.env), true, "11 minutes after signing");
      ready.manifests.add(manifest({ monetization: "ad_free" }));
      assert.equal(await servesAds(ready.env), false);
    });

    it("keeps the two control keys apart: neither can sign for the other", async () => {
      const swapped = { ...edge.env, OWNER_ROOT_PUBLIC_KEY_PEM: ctx.manifest.publicKey };
      clearEdgeControlCache();
      assert.equal(await servesAds(swapped), false);
      clearEdgeControlCache();
      assert.equal(await servesAds({ ...edge.env, MANIFEST_PUBLIC_KEY_PEM: ctx.owner.publicKey }), false);
      const forged = createEdge({ ...ctx, owner: ctx.manifest });
      forged.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
      forged.manifests.add(manifest(), 60);
      assert.equal(await servesAds({ ...forged.env, OWNER_ROOT_PUBLIC_KEY_PEM: ctx.owner.publicKey }), false, "kill-sheet signed by the CI key");
    });
  });

  describe("kill-switch (R3.10 / T-59)", () => {
    it("stops ads at once, globally or for one page, and lifts only after the delay", async () => {
      edge.killSheets.add({ globalKilled: false, killedPaths: [page.urlPath], reason: "one page" });
      assert.equal(await servesAds(), false);
      edge.killSheets.add(KILL_NOTHING);
      assert.equal(await servesAds(), false, "the lift is still waiting");
      const lifted = createEdge(ctx);
      lifted.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
      lifted.manifests.add(manifest(), 60);
      assert.equal(await servesAds(lifted.env), true);
      lifted.killSheets.add({ globalKilled: true, killedPaths: [], reason: "everything" });
      assert.equal(await servesAds(lifted.env), false);
    });

    it("fails closed when a record is tampered with, missing from the sequence, or unreadable", async () => {
      const kill = edge.killSheets.add({ globalKilled: true, killedPaths: [], reason: "stop" });
      edge.killSheets.store({ ...kill, payload: KILL_NOTHING });
      assert.equal(await servesAds(), false, "tampered payload");
      edge.killSheets.store(kill);
      const third = edge.killSheets.add(KILL_NOTHING, 60);
      const keys = [...edge.control.objects.keys()].filter((k) => k.startsWith("kill-sheet/"));
      edge.control.objects.delete(keys.find((k) => k.endsWith("-2.json"))!);
      clearEdgeControlCache();
      assert.equal(await servesAds(), false, "sequence gap");
      assert.equal(third.sequence, 3);
      edge.control.objects.set("kill-sheet/zzz.json", "{}");
      clearEdgeControlCache();
      assert.equal(await servesAds(), false, "stray object");
    });

    it("notices when the newest record disappears instead of rolling back to an older one", async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      edge.killSheets.add({ globalKilled: true, killedPaths: [], reason: "stop" });
      assert.equal(await servesAds(), false);
      edge.control.objects.delete([...edge.control.objects.keys()].find((k) => k.endsWith("-2.json"))!);
      t.mock.timers.tick(61_000);
      assert.equal(await servesAds(), false);
    });
  });

  describe("takedowns (DATA-05)", () => {
    const entry = { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) };

    it("answers 410 with no page content, and logs no eligible pageview", async () => {
      edge.tombstones.add({ tombstones: { [page.urlPath]: entry } });
      const res = await get(page.urlPath);
      assert.equal(res.status, 410);
      assert.ok(!(await res.text()).includes(page.title));
      assert.equal(pageviews()[0]!.us_pv_eligible, false);
      assert.equal((await get(page.urlPath, { method: "HEAD" })).status, 410);
    });

    it("answers 503 when the list was never readable, and keeps the last good list after an outage", async (t) => {
      const target = { ...edge.env, OWNER_ROOT_PUBLIC_KEY_PEM: "" };
      edge.tombstones.add({ tombstones: { "/news/x": entry } });
      const blind = await get(page.urlPath, {}, target);
      assert.equal(blind.status, 503);
      assert.equal(blind.headers.get("Retry-After"), "60");
      assert.deepEqual(securityEvents().map((e) => e.kind), ["tombstones_unavailable"]);

      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      edge.tombstones.add({ tombstones: { "/news/x": entry, [page.urlPath]: entry } });
      assert.equal((await get(page.urlPath)).status, 410);
      edge.control.failing = true;
      t.mock.timers.tick(61_000);
      assert.equal((await get(page.urlPath)).status, 410, "the takedown outlives the outage");
      assert.equal((await get("/news/y")).status, 404);
    });

    it("needs 10 minutes to bring a page back", async () => {
      edge.tombstones.add({ tombstones: { [page.urlPath]: entry } });
      edge.tombstones.add({ tombstones: {} });
      assert.equal((await get(page.urlPath)).status, 410);
    });
  });

  describe("ad-free responses (HIGH-02 / A7)", () => {
    it("gives non-US visitors no ad code, a validator, the verification tag and the signed hash", async () => {
      const res = await get(page.urlPath, { country: "DE" });
      const html = await res.text();
      assert.ok(!/adsbygoogle|ad-boot/.test(html));
      assert.ok(html.includes(`<meta name="google-adsense-account" content="${PUBLISHER_ID}">`));
      assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
      const hashed = computeR30CompositeHash({ ...page, renderedHtml: html, sameOriginAssets: [] });
      assert.equal(hashed.compositeHashSha256, envelope.compositeHashSha256);
      const etag = res.headers.get("ETag")!;
      assert.equal((await get(page.urlPath, { country: "DE", headers: { "If-None-Match": etag } })).status, 304);
      assert.deepEqual(pageviews().map((r) => [r.country_bucket, r.us_pv_eligible]), [["NON_US", false], ["NON_US", false]]);
    });

    it("lets Cloudflare compress ad-free pages, and nothing whose exact bytes are signed", async () => {
      edge.html.objects.set("about.html", "<head></head>about");
      edge.html.objects.set("_news-first/about.html", "<head></head>about");
      const says = async (target: string, init: Parameters<typeof edgeRequest>[1] = {}) => ((await get(target, init)).headers.get("Cache-Control") ?? "").includes("no-transform");
      assert.deepEqual([await says(page.urlPath), await says(FRAME_PATH)], [true, true], "a page with ads, and a calculator frame");
      for (const target of [page.urlPath, "/about", "/missing", "/ads.txt"]) assert.equal(await says(target, { country: "DE" }), false, target);
    });

    it("recognizes its own ETag after Cloudflare has marked it as weak", async () => {
      const etag = (await get(page.urlPath, { country: "DE" })).headers.get("ETag")!;
      for (const [sent, status] of [[`W/${etag}`, 304], [`"other", W/${etag}`, 304], ["*", 304], ['W/"other"', 200], ["", 200]] as const) {
        assert.equal((await get(page.urlPath, { country: "DE", headers: { "If-None-Match": sent } })).status, status, sent);
      }
      assert.equal(matchesEtag(null, ""), false);
    });

    it("treats a missing or malformed country as non-US", async () => {
      for (const country of ["", "XX", "T1", "USA"]) {
        assert.ok(!(await (await get(page.urlPath, { country })).text()).includes("adsbygoogle"), country);
      }
    });

    it("shares one cache entry across query strings, and never caches a page with ads", async () => {
      const store = new Map<string, Response>();
      const cache: CacheLike = {
        match: async (req) => store.get(req.url)?.clone(),
        put: async (req, res) => void store.set(req.url, res),
      };
      const env = { ...edge.env, EDGE_CACHE: cache };
      await get(`${page.urlPath}?a=1`, {}, env);
      assert.equal(store.size, 0);
      await get(`${page.urlPath}?a=1`, { country: "DE" }, env);
      await get(`${page.urlPath}?b=2`, { country: "FR" }, env);
      assert.deepEqual([...store.keys()], [`https://latestbreaking.com${page.urlPath}?version=${RELEASE_ID}`]);
      assert.equal(buildCanonicalCacheKey("https://latestbreaking.com/x?y#z", "https://latestbreaking.com", "1").url, "https://latestbreaking.com/x?version=1");
    });

    it("answers from the edge cache without reading R2, for each visitor separately, but never before a takedown", async () => {
      const store = new Map<string, Response>();
      const cache: CacheLike = {
        match: async (req) => store.get(req.url)?.clone(),
        put: async (req, res) => void store.set(req.url, res),
      };
      const env = { ...edge.env, EDGE_CACHE: cache };
      const etag = (await get(page.urlPath, { country: "DE" }, env)).headers.get("ETag")!;
      edge.html.objects.delete(urlPathToR2HtmlKey(page.urlPath));
      const again = await get(page.urlPath, { country: "FR" }, env);
      assert.deepEqual([again.status, again.headers.get("Server-Timing"), again.headers.get("ETag")], [200, 'geo;desc="FR"', etag]);
      assert.ok((await again.text()).includes("</html>"));
      assert.equal((await get(page.urlPath, { country: "FR", headers: { "If-None-Match": `W/${etag}` } }, env)).status, 304);
      assert.equal(await (await get(page.urlPath, { country: "FR", method: "HEAD" }, env)).text(), "");
      assert.equal(pageviews().length, 4, "a cached page is still counted");
      assert.equal((await get(page.urlPath, {}, env)).status, 404, "a visitor who may see ads gets the stored bytes or nothing");

      edge.tombstones.add({ tombstones: { [page.urlPath]: { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) } } });
      clearEdgeControlCache();
      assert.equal((await get(page.urlPath, { country: "FR" }, env)).status, 410);
    });

    it("keeps the two orders of a neutral page apart in the cache", async (t) => {
      const store = new Map<string, Response>();
      const env = { ...edge.env, EDGE_CACHE: { match: async (req: Request) => store.get(req.url)?.clone(), put: async (req: Request, res: Response) => void store.set(req.url, res) } };
      edge.html.objects.set("index.html", "<head></head>utility first");
      edge.html.objects.set("_news-first/index.html", "<head></head>news first");
      const bodies = new Set<string>();
      for (const day of ["2027-01-01", "2027-01-02"]) {
        t.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${day}T20:00:00Z`) });
        clearEdgeControlCache();
        bodies.add(await (await get("/", {}, env)).text());
        t.mock.timers.reset();
      }
      assert.deepEqual([bodies.size, store.size], [2, 2]);
    });

    it("uses Cloudflare's own cache in production", async (t) => {
      const used: string[] = [];
      const own: CacheLike = { match: async (req) => void used.push(`match ${req.url}`), put: async (req) => void used.push(`put ${req.url}`) };
      Object.assign(globalThis, { caches: { default: own } });
      t.after(() => Reflect.deleteProperty(globalThis, "caches"));
      const waiting: Promise<unknown>[] = [];
      const res = await worker.fetch(edgeRequest(page.urlPath, { country: "DE" }), edge.env, { waitUntil: (p) => void waiting.push(p) });
      await Promise.all(waiting);
      const address = `https://latestbreaking.com${page.urlPath}?version=${RELEASE_ID}`;
      assert.deepEqual([res.status, used], [200, [`match ${address}`, `put ${address}`]]);
    });
  });

  describe("neutral pages and routing", () => {
    it("serves the news-first copy on its days only", async (t) => {
      edge.html.objects.set("index.html", "<head></head>utility first");
      edge.html.objects.set("_news-first/index.html", "<head></head>news first");
      const seen = new Set<string>();
      for (const day of ["2027-01-01", "2027-01-02"]) {
        t.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${day}T20:00:00Z`) });
        clearEdgeControlCache();
        const expected = cohortOrderForDay(dayInAdsenseTzOf(new Date())) === "news_first" ? "news first" : "utility first";
        assert.ok((await (await get("/")).text()).endsWith(expected), day);
        seen.add(expected);
        t.mock.timers.reset();
      }
      assert.equal(seen.size, 2);
    });

    it("keeps staging, and only staging, out of search results", async () => {
      edge.html.objects.set("index.html", "<head></head>x");
      edge.html.objects.set("_news-first/index.html", "<head></head>x");
      const staging = { ...edge.env, ENVIRONMENT: "staging", CANONICAL_ORIGIN: "https://staging.latestbreaking.com" };
      for (const target of ["/", FRAME_PATH, "/missing"]) {
        assert.equal((await get(target, { origin: "https://staging.latestbreaking.com" }, staging)).headers.get("X-Robots-Tag"), "noindex", target);
        assert.equal((await get(target)).headers.get("X-Robots-Tag"), null, target);
      }
    });

    it("hides internal object names", async () => {
      for (const key of ["_news-first/index.html", "index.html", "tools/index.html", "tools/calc/index.html"]) edge.html.objects.set(key, "<head></head>x");
      for (const p of ["/_news-first/index", "/_news-first/", "/index", "/tools/index", `/tools/calc/${SLUG}/frame`, "/tools/calc/"]) {
        assert.equal((await get(p)).status, 404, p);
      }
    });

    it("sends every other spelling of an address to the one page, in a single step", async () => {
      const pages = buildNeutralPages().map((p) => p.urlPath);
      for (const urlPath of pages) for (const prefix of ["", "_news-first/"]) edge.html.objects.set(`${prefix}${urlPathToR2HtmlKey(urlPath)}`, "<head></head>x");
      for (const urlPath of [...pages, page.urlPath]) {
        const plain = urlPath.replace(/\/$/, "");
        const spellings = [plain, `${plain}/`, `${plain}//`, `${plain}.html`, `${plain}/index.html`, plain.toUpperCase()].filter((p) => p.startsWith("/") && p !== urlPath && p !== "//");
        for (const spelling of spellings) {
          const res = await get(`${spelling}?utm_source=x`, { country: "DE" });
          assert.deepEqual([res.status, res.headers.get("Location")], [301, `https://latestbreaking.com${urlPath}`], spelling);
        }
        assert.equal((await get(urlPath, { country: "DE" })).status, 200, `${urlPath} answers without another step`);
      }
      assert.equal(pageviews().filter((r) => r.path === "/ABOUT").length, 0, "a redirect is not a pageview");
    });

    it("redirects nowhere else: unknown pages stay 404, and a removed page stays removed", async () => {
      for (const target of ["/nothing", "/nothing/", "/tools/nothing/", "//evil.example/about", "/index/", "/_news-first/about/"]) {
        const res = await get(target, { country: "DE" });
        assert.deepEqual([res.status, res.headers.get("Location")], [404, null], target);
      }
      assert.deepEqual(otherSpellings("//Evil.example/"), ["/evil.example", "/evil.example/"], "always a path on this site");
      edge.html.objects.delete(urlPathToR2HtmlKey(page.urlPath));
      edge.tombstones.add({ tombstones: { [page.urlPath]: { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) } } });
      assert.equal((await get(`${page.urlPath}/`)).headers.get("Location"), `https://latestbreaking.com${page.urlPath}`);
      assert.equal((await get(page.urlPath)).status, 410);
    });

    it("gives error pages a readable layout and a way back", async () => {
      const res = await get("/nothing");
      const html = await res.text();
      assert.equal(res.status, 404);
      for (const part of ['<html lang="en">', 'name="viewport"', "<h1>Page Not Found</h1>", '<a href="/">Go to the home page</a>', "max-width:640px"]) assert.ok(html.includes(part), part);
      assert.ok(!/<script/.test(html));
    });

    it("redirects www and http to the canonical origin without the query string", async () => {
      for (const origin of ["https://www.latestbreaking.com", "http://latestbreaking.com"]) {
        const res = await get(`${page.urlPath}?utm=1`, { origin });
        assert.equal(res.status, 301);
        assert.equal(res.headers.get("Location"), `https://latestbreaking.com${page.urlPath}`);
      }
    });

    it("rejects other methods, and answers HEAD with headers only", async () => {
      assert.equal((await get(page.urlPath, { method: "POST", body: "x" })).status, 405);
      const head = await get(page.urlPath, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), "");
    });

    it("publishes the ads.txt record", async () => {
      assert.equal(await (await get("/ads.txt", { country: "DE" })).text(), "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n");
    });

    it("knows every compiled neutral path", () => {
      for (const p of buildNeutralPages()) assert.match(urlPathToR2HtmlKey(p.urlPath), /^[a-z-]*(?:\/index)?\.html$|^index\.html$/);
    });
  });

  describe("calculator frames (A5 / CRIT-06)", () => {
    it("sends the exact sandbox policy and no Integrity-Policy", async () => {
      const res = await get(FRAME_PATH);
      assert.equal(res.status, 200);
      const own = `https://latestbreaking.com/tools/calc/${SLUG}/`;
      assert.equal(
        res.headers.get("Content-Security-Policy"),
        `sandbox allow-scripts; default-src 'none'; script-src ${own}; style-src ${own}; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https://latestbreaking.com`,
      );
      assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
      assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
      assert.equal(res.headers.get("Integrity-Policy"), null);
      assert.equal(pageviews().length, 0, "frames are not pageviews");
    });

    it("refuses frame bytes no recent signed manifest lists, and accepts a new frame during the delay", async () => {
      edge.html.objects.set(FRAME_PATH.slice(1), `${FRAME_HTML}<script>x</script>`);
      assert.equal((await get(FRAME_PATH)).status, 503);
      assert.deepEqual(securityEvents().map((e) => e.kind), ["calculator_frame_hash_mismatch"]);
      const updated = `${FRAME_HTML}<!-- v2 -->`;
      edge.html.objects.set(FRAME_PATH.slice(1), updated);
      // This manifest also adds ads to a new page, so it is not in force yet.
      const next = manifest();
      const extra = { "/tools/new-page": MANIFEST_ENTRY };
      edge.manifests.add({ ...next, pages: { ...next.pages, ...extra }, calculatorFrames: { [SLUG]: computeRawSha256Hex(updated) } });
      assert.equal((await get(FRAME_PATH)).status, 200);
    });

    it("serves calculator scripts with CORS and immutable caching", async () => {
      edge.files.objects.set(`/tools/calc/${SLUG}/calc.deadbeef.js`, "x");
      const res = await get(`/tools/calc/${SLUG}/calc.deadbeef.js`);
      assert.equal(res.headers.get("Content-Type"), "application/javascript; charset=utf-8");
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");
      assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
    });
  });

  describe("releases (NEWSROOM D4)", () => {
    const LATER_ID = "f".repeat(32);
    const list = `<ul><li><a href="${page.urlPath}">A title</a> <span class="lb-note">A lead</span></li><li><a href="/news/other">Other</a></li></ul>`;
    const feed = `<feed>\n  <entry>\n    <id>https://latestbreaking.com${page.urlPath}</id>\n    <summary>A lead</summary>\n  </entry>\n  <entry>\n    <id>https://latestbreaking.com/news/other</id>\n  </entry>\n</feed>`;
    const sitemap = `<urlset>\n  <url><loc>https://latestbreaking.com${page.urlPath}</loc><lastmod>2026-12-01</lastmod></url>\n  <url><loc>https://latestbreaking.com/news/other</loc></url>\n</urlset>`;

    it("serves files from the live release, and only hashed files of the one before", async () => {
      const live = createEdge(ctx);
      const objects = new Map([
        [`releases/${LATER_ID}/files/sitemap.xml`, "<new/>"],
        [`releases/${RELEASE_ID}/files/sitemap.xml`, "<old/>"],
        [`releases/${RELEASE_ID}/files/feeds/tools.atom`, "<old/>"],
        [`releases/${RELEASE_ID}/files/tools/calc/x/calc.0a.js`, "old script"],
        ["current.json", JSON.stringify({ ...POINTER, releaseId: LATER_ID, previousReleaseId: RELEASE_ID })],
      ]);
      const read = async (key: string) => {
        const text = objects.get(key);
        return text === undefined ? null : { key, etag: "", size: text.length, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer };
      };
      const env = { ...live.env, SITE_R2: { get: read, head: read, put: async () => assert.fail("read only") } };
      assert.equal(await (await get("/sitemap.xml", {}, env)).text(), "<new/>");
      assert.equal(await (await get("/tools/calc/x/calc.0a.js", {}, env)).text(), "old script", "a page in a cache still works");
      assert.equal((await get("/feeds/tools.atom", {}, env)).status, 404);
      for (const target of ["/release.json", "/../release.json", "/current.json", "/html/index.html", "/assets/x.html"]) assert.equal((await get(target, {}, env)).status, 404, target);
    });

    it("follows a switch within 30 seconds, and keeps the last known release through an outage", async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
      let failing = false;
      const release = releaseBucket(edge.html, edge.files, () => {
        if (failing) throw new Error("R2 is unavailable");
        return POINTER;
      });
      const env = { ...edge.env, SITE_R2: release };
      failing = true;
      assert.equal((await get(page.urlPath, {}, env)).status, 503, "nothing known yet");
      failing = false;
      assert.equal((await get(page.urlPath, {}, env)).status, 200);
      failing = true;
      t.mock.timers.tick(31_000);
      assert.equal((await get(page.urlPath, {}, env)).status, 200);
      failing = false;
      assert.equal((await get(page.urlPath)).status, 200, "reads the pointer again at once");
      edge.removedPaths.push(page.urlPath);
      t.mock.timers.tick(29_000);
      clearEdgeControlCache();
      assert.equal((await get(page.urlPath)).status, 200);
      t.mock.timers.tick(2_000);
      assert.equal((await get(page.urlPath)).status, 410);
    });

    it("gives a copy in the cache a new name with every release and every takedown", async () => {
      const used: string[] = [];
      const env = { ...edge.env, EDGE_CACHE: { match: async (req: Request) => void used.push(req.url), put: async () => {} } };
      await get(page.urlPath, { country: "DE" }, env);
      edge.removedPaths.push("/news/other");
      clearReleaseCache();
      await get(page.urlPath, { country: "DE" }, env);
      assert.equal(new Set(used).size, 2);
      assert.ok(used[1]!.startsWith(`https://latestbreaking.com${page.urlPath}?version=${RELEASE_ID}-`));
    });

    it("sends the old address of a brief to its own one", async () => {
      const res = await get("/news/release-01-cpi-monthly-update?x=1");
      assert.deepEqual([res.status, res.headers.get("Location")], [301, "https://latestbreaking.com/news/cpi-november-2026"]);
      edge.tombstones.add({ tombstones: { "/news/release-01-cpi-monthly-update": { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) } } });
      assert.equal((await get("/news/release-01-cpi-monthly-update")).status, 410);
    });

    for (const [name, remove] of [
      ["the release pointer", () => void edge.removedPaths.push(page.urlPath)],
      ["the signed list", () => void edge.tombstones.add({ tombstones: { [page.urlPath]: { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) } } })],
    ] as const) {
      it(`takes a page out of lists, the feed and the sitemap too, when ${name} removes it`, async () => {
        for (const key of ["news/index.html", "_news-first/news/index.html"]) edge.html.objects.set(key, `<head></head>${list}`);
        edge.files.objects.set("/feeds/news.atom", feed);
        edge.files.objects.set("/sitemap.xml", sitemap);
        const before = await get("/sitemap.xml");
        assert.ok((await before.text()).includes(page.urlPath));
        remove();
        clearReleaseCache();
        assert.equal((await get(page.urlPath)).status, 410);
        for (const target of ["/news/", "/feeds/news.atom", "/sitemap.xml"]) {
          const res = await get(target, { headers: { "If-None-Match": before.headers.get("ETag") ?? "" } });
          const text = await res.text();
          assert.equal(res.status, 200, target);
          assert.ok(!text.includes(page.urlPath) && !text.includes("A lead"), `${target}: ${text}`);
          assert.ok(text.includes("/news/other"), target);
        }
      });
    }

    it("serves no feed at all while takedowns are unknown", async () => {
      edge.files.objects.set("/feeds/news.atom", feed);
      edge.tombstones.add({ tombstones: {} });
      assert.equal((await get("/feeds/news.atom", {}, { ...edge.env, OWNER_ROOT_PUBLIC_KEY_PEM: "" })).status, 503);
    });
  });

  describe("pageview log (CRIT-07 / R3.13)", () => {
    it("excludes HEAD, prefetch, prerender, empty user agents and listed bots from the denominator", async () => {
      const cases: ReadonlyArray<[string, RequestInit, boolean]> = [
        ["a reader", {}, true],
        ["HEAD", { method: "HEAD" }, false],
        ["prefetch", { headers: { "Sec-Purpose": "prefetch" } }, false],
        ["prerender", { headers: { "Sec-Purpose": "prefetch;prerender" } }, false],
        ["empty user agent", { headers: { "User-Agent": "" } }, false],
        ["Googlebot", { headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } }, false],
        ["curl", { headers: { "User-Agent": "curl/8.7.1" } }, false],
        ["our own monitor", { headers: { "User-Agent": "LatestBreaking-T53-Monitor/1.0 (synthetic)" } }, false],
      ];
      for (const [name, init, eligible] of cases) {
        edge.logs.length = 0;
        await get(page.urlPath, init);
        assert.equal(pageviews().length, 1, name);
        assert.equal(pageviews()[0]!.us_pv_eligible, eligible, name);
      }
    });

    it("counts readers everywhere in the pageview dataset, and nothing else", async () => {
      const points: { readonly indexes: readonly string[]; readonly blobs: readonly string[] }[] = [];
      const env = { ...edge.env, PAGEVIEWS: { writeDataPoint: (p: (typeof points)[number]) => void points.push(p) } };
      const bot = { headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } };
      for (const init of [{}, { country: "DE" }, { method: "HEAD" }, bot, { headers: { "Sec-Purpose": "prefetch" } }]) await get(page.urlPath, init, env);
      for (const target of ["/missing", FRAME_PATH]) await get(target, {}, env);
      assert.deepEqual(points, [
        { indexes: [page.urlPath], blobs: [page.urlPath, "utility", "US", "none_direct"] },
        { indexes: [page.urlPath], blobs: [page.urlPath, "utility", "NON_US", "none_direct"] },
      ]);
    });

    it("stores no personal data: no address, user agent, cookie, query or outside referrer", async () => {
      await get(`${page.urlPath}?email=a@b.example`, {
        headers: {
          "User-Agent": HUMAN_UA,
          Cookie: "session=secret",
          "CF-Connecting-IP": "203.0.113.9",
          Referer: "https://news.ycombinator.com/item?id=12345",
        },
      });
      const line = edge.logs.join("");
      for (const secret of ["a@b.example", "secret", "203.0.113.9", "Mozilla", "ycombinator", "12345"]) assert.ok(!line.includes(secret), secret);
      assert.equal(pageviews()[0]!.entry_source, "hacker_news");
      assert.equal(pageviews()[0]!.path, page.urlPath);
    });
  });

  describe("Stage 2 edge hardening regressions", () => {
    it("fails closed without throwing when monetized HTML contains malformed or unclosed ad markers", async () => {
      const broken = compiled.html.replace("<!--ad:end-->", "");
      const stamped = stampMonetizedAdMarkers(broken, {
        publisherId: PUBLISHER_ID,
        cspNonce: "AAAAAAAAAAAAAAAAAAAAAA==",
        restrictDataProcessing: false,
        slotIdMap: SLOT_MAP,
        channel: "step0_tools",
        boot: TEST_AD_BOOT,
      });
      assert.equal(stamped.kind, "refused");

      edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), broken);
      edge.manifests.add(manifest({ htmlSha256: computeRawSha256Hex(broken) }), 60);
      const res = await get(page.urlPath);
      assert.equal(res.status, 503);
      assert.ok(!(await res.text()).includes("adsbygoogle"));
      assert.deepEqual(securityEvents().map((e) => e.kind), ["ads_refused", "malformed_ad_markers"]);
    });

    it("excludes prefetches even when Sec-Purpose is present alongside Purpose: prefetch", async () => {
      edge.logs.length = 0;
      await get(page.urlPath, { headers: { "Sec-Purpose": "navigate", Purpose: "prefetch" } });
      assert.equal(pageviews()[0]!.us_pv_eligible, false);
      edge.logs.length = 0;
      await get(page.urlPath, { headers: { "Sec-Purpose": "", Purpose: "prefetch" } });
      assert.equal(pageviews()[0]!.us_pv_eligible, false);
    });

    it("rejects empty ETags and empty If-None-Match tokens in matchesEtag", () => {
      assert.equal(matchesEtag("", ""), false);
      assert.equal(matchesEtag("*", ""), false);
      assert.equal(matchesEtag('W/""', ""), false);
      assert.equal(matchesEtag(", ,", '"abc"'), false);
    });

    it("attaches base security headers to www and http 301 canonical redirects", async () => {
      for (const origin of ["https://www.latestbreaking.com", "http://latestbreaking.com"]) {
        const res = await get(`${page.urlPath}?utm=1`, { origin });
        assert.equal(res.status, 301);
        assert.equal(res.headers.get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains; preload");
        assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
        assert.equal(res.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
      }
    });

    it("enforces takedowns and fails closed on calculator frames when tombstones are active or unavailable", async () => {
      edge.tombstones.add({ tombstones: { [page.urlPath]: { removedAtUtc: "2026-12-21T10:00:00Z", reason: "legal", journalEntrySha256: "a".repeat(64) } } });
      assert.equal((await get(FRAME_PATH)).status, 410);
      assert.equal((await get(FRAME_PATH, {}, { ...edge.env, OWNER_ROOT_PUBLIC_KEY_PEM: "" })).status, 410, "last good tombstones still block removed frame");
      clearEdgeControlCache();
      assert.equal((await get(FRAME_PATH, {}, { ...edge.env, OWNER_ROOT_PUBLIC_KEY_PEM: "" })).status, 503, "unreadable tombstones fail closed on calculator frame");
    });

    it("strips removed entries from sitemaps and feeds across staging, hyphenated, numeric, and port origins", () => {
      const sitemap = `<urlset>\n  <url><loc>https://staging-1.latestbreaking.com${page.urlPath}</loc></url>\n  <url><loc>http://127.0.0.1:8787${page.urlPath}</loc></url>\n  <url><loc>https://staging-1.latestbreaking.com/news/keep</loc></url>\n</urlset>`;
      const feed = `<feed>\n  <entry><id>https://staging-1.latestbreaking.com${page.urlPath}</id></entry>\n  <entry><id>http://127.0.0.1:8787${page.urlPath}</id></entry>\n  <entry><id>https://staging-1.latestbreaking.com/news/keep</id></entry>\n</feed>`;
      const cleanedSitemap = withoutRemovedPages(sitemap, [page.urlPath]);
      const cleanedFeed = withoutRemovedPages(feed, [page.urlPath]);
      assert.ok(!cleanedSitemap.includes(page.urlPath) && cleanedSitemap.includes("/news/keep"));
      assert.ok(!cleanedFeed.includes(page.urlPath) && cleanedFeed.includes("/news/keep"));
    });
  });
});
