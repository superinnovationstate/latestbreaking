import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { handleWorkerFetch } from "../../edge/worker/src/index.ts";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import { ALL_UTILITY_PAGES, buildSite, compilePage, getAllStep0Pages, sitePages, type BuildSiteResult } from "../../packages/compiler/src/index.ts";
import { cohortForPath, cohortOrderForDay } from "../../packages/contracts/src/cohortPath.ts";
import { parseUtcTimestamp, type PageSourceDocument } from "../../packages/contracts/src/types.ts";
import { computeRawSha256Hex, computeSriSha384 } from "../../packages/signing/canonical.ts";
import type { VerifiedKeyRegistry } from "../../packages/signing/src/index.ts";
import { FIXTURE_BRIEFS } from "../helpers/briefFixtures.ts";
import { createEdge, edgeRequest } from "../helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

const ROOT = process.cwd();

/** Every same-site path a page points to, in any attribute T-61 names, and in its JSON-LD. */
function sameSiteLinks(html: string): string[] {
  const attributes = [...html.matchAll(/\b(?:href|src|action)="([^"]+)"/g)].map((m) => m[1]!);
  const jsonLd = [...html.matchAll(/"(?:url|@id|item)":"([^"]+)"/g)].map((m) => m[1]!);
  return [...attributes, ...jsonLd]
    .map((u) => new URL(u, "https://latestbreaking.com"))
    .filter((u) => u.origin === "https://latestbreaking.com")
    .map((u) => u.pathname);
}

describe("Gate T-61 — cohort isolation, crawlable directories and sandboxed calculators (R3.13 / SEC-05)", () => {
  let out: string;
  let site: BuildSiteResult;
  before(async () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t61-"));
    site = await buildSite({ repoRoot: ROOT, outDir: out });
  });
  after(() => fs.rmSync(out, { recursive: true, force: true }));

  it("tags every page once, and with a key registry no cohort page points at the other cohort", async () => {
    const ctx = createEphemeralSigningContext();
    const withRegistry = await buildSite({ repoRoot: ROOT, outDir: path.join(out, "registry"), keyRegistry: ctx.keyRegistry, nowUtc: ctx.nowUtc });
    for (const page of withRegistry.compiledPages) {
      assert.deepEqual([...page.html.matchAll(/<meta name="cohort" content="([a-z]+)">/g)].map((m) => m[1]), [page.cohort]);
      assert.ok(!/speculationrules/i.test(page.html), page.urlPath);
      if (page.cohort === "neutral") continue;
      const other = page.cohort === "utility" ? "/news/" : "/tools/";
      const leaks = sameSiteLinks(page.html).filter((p) => p.startsWith(other));
      assert.deepEqual(leaks, [], page.urlPath);
    }
  });

  it("lets a brief link to its calculators only while no key registry exists, so Step 0 always starts with separate cohorts", () => {
    const ctx = createEphemeralSigningContext();
    const pages = sitePages(FIXTURE_BRIEFS);
    const cpi = pages.find((p) => p.urlPath === "/news/cpi-november-2026")!;
    const compile = (page: PageSourceDocument, keyRegistry: VerifiedKeyRegistry | null) => compilePage({ page, sameOriginAssets: [], nowUtc: ctx.nowUtc, keyRegistry }).html;
    assert.deepEqual(sameSiteLinks(compile(cpi, null)).filter((p) => p.startsWith("/tools/") && p !== "/tools/"), ["/tools/cpi-u-purchasing-power", "/tools/social-security-cola-adjustments", "/tools/series-i-savings-bond-rates"]);
    for (const page of pages.filter((p) => p.cohort !== "neutral")) {
      const other = page.cohort === "utility" ? "/news/" : "/tools/";
      assert.deepEqual(sameSiteLinks(compile(page, ctx.keyRegistry)).filter((p) => p.startsWith(other)), [], `${page.urlPath} crosses cohorts with ads possible`);
    }
    // A signature alone means the same.
    const { fields: _fields, envelope } = compileAndSignPage(ctx, ALL_UTILITY_PAGES[0]!);
    const html = compilePage({ page: cpi, sameOriginAssets: [], nowUtc: ctx.nowUtc, envelope }).html;
    assert.ok(!html.includes("cross-links"));
    // The exception is one typed field. Everywhere else the ban holds in both states, and the field takes no other link.
    for (const href of ["/news/jobs-november-2026", "/about", "/tools/"]) assert.throws(() => compile({ ...cpi, crossCohortLinks: [{ href, label: "x" }] }, null), /T-61 violation/, href);
    assert.throws(() => compile({ ...cpi, relatedLinks: [{ href: "/tools/cpi-u-purchasing-power", label: "x" }] }, null), /T-61 violation/);
  });

  it("tags every file that is not a page in the build manifest, with the hash of what was built", () => {
    const { files } = site.manifest;
    const onDisk = fs.readdirSync(site.assetsDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    assert.equal(files.length, onDisk.length);
    for (const f of files) assert.equal(f.sha256, computeRawSha256Hex(fs.readFileSync(path.join(site.assetsDir, f.path))), f.path);
    const cohortOf = (file: string) => files.find((f) => f.path === file)?.cohort;
    assert.deepEqual(["/ads.txt", "/robots.txt", "/sitemap.xml", "/calendars/irs-tax-2027.ics"].map(cohortOf), Array(4).fill("neutral"));
    assert.deepEqual([cohortOf("/feeds/news.atom"), cohortOf("/feeds/tools.atom")], ["news", "utility"]);
    assert.ok(files.filter((f) => f.path.startsWith("/tools/calc/")).every((f) => f.cohort === "utility"));
  });

  it("refuses a page that links to the other cohort or carries the wrong tag", () => {
    const nowUtc = parseUtcTimestamp("2026-12-21T10:00:00Z");
    const utility = getAllStep0Pages().find((p) => p.cohort === "utility")!;
    const compile = (page: typeof utility) => () => compilePage({ page, sameOriginAssets: [], nowUtc });
    const link = { kind: "link_list", ordered: false, items: [{ href: "/news/cpi-november-2026", label: "x" }] } as const;
    assert.throws(compile({ ...utility, blocks: [link] }), /T-61 violation/);
    assert.throws(compile({ ...utility, blocks: [{ kind: "cohort_links" }] }), /T-61 violation/);
    assert.throws(compile({ ...utility, cohort: "news" }), /T-61 violation/);
  });

  it("reaches every page from the home page through plain links", () => {
    const byPath = new Map(site.compiledPages.map((p) => [p.urlPath, p.html]));
    const seen = new Set<string>();
    const queue = ["/"];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const html = byPath.get(next);
      if (html === undefined || seen.has(next)) continue;
      seen.add(next);
      queue.push(...[...html.matchAll(/<a\b[^>]*\bhref="(\/[^"]*)"/g)].map((m) => m[1]!));
    }
    assert.deepEqual([...byPath.keys()].filter((p) => !seen.has(p)), []);
    assert.equal(seen.size, getAllStep0Pages().length);
    // Every internal link leads to a page or to a built file.
    for (const [from, html] of byPath) {
      for (const target of [...html.matchAll(/<a\b[^>]*\bhref="(\/[^"]*)"/g)].map((m) => m[1]!)) {
        assert.ok(byPath.has(target) || fs.existsSync(path.join(site.assetsDir, target)), `${from} links to missing ${target}`);
      }
    }
  });

  it("ships neutral pages in both cohort orders, which alternate by day", () => {
    const neutral = site.manifest.pages.filter((p) => p.cohort === "neutral");
    assert.equal(neutral.length, 10);
    for (const entry of neutral) {
      assert.ok(entry.newsFirst, entry.urlPath);
      const standard = fs.readFileSync(path.join(site.htmlDir, entry.htmlObjectKey), "utf8");
      const newsFirst = fs.readFileSync(path.join(site.htmlDir, entry.newsFirst.htmlObjectKey), "utf8");
      const order = (html: string): boolean => html.indexOf('href="/tools/"') < html.indexOf('href="/news/"');
      assert.equal(order(standard), true, entry.urlPath);
      assert.equal(order(newsFirst), false, entry.urlPath);
      assert.equal(computeRawSha256Hex(newsFirst), entry.newsFirst.htmlSha256);
    }
    assert.ok(site.manifest.pages.every((p) => p.cohort === "neutral" || p.newsFirst === null));
    const days = ["2027-01-01", "2027-01-02", "2027-01-03", "2027-03-14", "2027-03-15"].map(cohortOrderForDay);
    assert.equal(new Set(days.slice(0, 2)).size, 2);
    assert.equal(days[0], days[2]);
    assert.notEqual(days[3], days[4], "daylight saving changes do not break the pattern");
  });

  it("classifies paths the same way everywhere", () => {
    for (const page of site.compiledPages) {
      if (page.plane !== "fact_sheet") assert.equal(cohortForPath(page.urlPath), page.cohort, page.urlPath);
    }
    for (const p of ["/tools/", "/news/", "/tools/calc/x/frame.html", "/tools/a/b", "/toolsx/a"]) assert.equal(cohortForPath(p), "neutral", p);
  });

  it("keeps HTML out of Static Assets (A2)", () => {
    assert.deepEqual(fs.readdirSync(site.assetsDir, { recursive: true }).filter((f) => String(f).endsWith(".html")), []);
  });

  it("sends every built calculator with its own exact sandbox policy, and its files for the opaque origin", async () => {
    const edge = createEdge(createEphemeralSigningContext());
    const slugs = Object.keys(site.manifest.calculatorFrames);
    assert.equal(slugs.length, 30);
    for (const slug of slugs) {
      const own = `/tools/calc/${slug}/`;
      edge.html.objects.set(`${own.slice(1)}frame.html`, fs.readFileSync(path.join(site.htmlDir, own, "frame.html"), "utf8"));
      const frame = await handleWorkerFetch(
        edgeRequest(`${own}frame.html`, { headers: { "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate" } }),
        edge.env,
      );
      assert.equal(frame.status, 200, slug);
      const only = `https://latestbreaking.com${own}`;
      assert.deepEqual(
        ["Content-Security-Policy", "Cross-Origin-Resource-Policy", "Referrer-Policy", "Integrity-Policy", "Access-Control-Allow-Origin"].map((h) => frame.headers.get(h)),
        [`sandbox allow-scripts; default-src 'none'; script-src ${only}; style-src ${only}; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https://latestbreaking.com`, "same-origin", "no-referrer", null, null],
        slug,
      );
      for (const name of fs.readdirSync(path.join(site.assetsDir, own))) {
        edge.files.objects.set(`${own}${name}`, fs.readFileSync(path.join(site.assetsDir, own, name), "utf8"));
        const file = await handleWorkerFetch(edgeRequest(`${own}${name}`), edge.env);
        assert.deepEqual(["Access-Control-Allow-Origin", "Cross-Origin-Resource-Policy", "Integrity-Policy"].map((h) => file.headers.get(h)), ["*", "cross-origin", null], name);
        assert.match(file.headers.get("Content-Type") ?? "", name.endsWith(".js") ? /^application\/javascript/ : /^text\/css/);
      }
    }
    for (const bad of ["/tools/calc/nonexistent/frame.html", "/tools/calc/..%2Findex/frame.html", "/tools/calc/FEDERAL/frame.html"]) {
      assert.equal((await handleWorkerFetch(edgeRequest(bad), edge.env)).status, 404, bad);
    }
  });

  it("has no search and no M1 /r/ contamination in Step 0 (F13 / EDGE-01 / CRIT-09)", async () => {
    const edge = createEdge(createEphemeralSigningContext());
    for (const urlPath of ["/search", "/search/", "/search?q=tax", "/search.html", "/api/search", "/r/cpi-november-2026"]) {
      for (const country of ["US", "DE"]) assert.equal((await handleWorkerFetch(edgeRequest(urlPath, { country }), edge.env)).status, 404, urlPath);
    }
    assert.deepEqual(site.manifest.pages.filter((p) => /search|^\/r\//.test(p.urlPath)), []);
    const sitemap = fs.readFileSync(path.join(site.assetsDir, "sitemap.xml"), "utf8");
    assert.ok(!/latestbreaking\.com\/r\//.test(sitemap), "sitemap must exclude M1 /r/* routes in Step 0");
    for (const page of site.compiledPages) {
      assert.deepEqual(sameSiteLinks(page.html).filter((p) => p.startsWith("/search") || p.startsWith("/r/")), [], page.urlPath);
      assert.ok(!/type="search"|role="search"|SearchAction/i.test(page.html), page.urlPath);
    }
  });

  it("sandboxes one isolated calculator per pre-registered slug", () => {
    const prereg = JSON.parse(fs.readFileSync(path.join(ROOT, "step0", "PREREGISTRATION.json"), "utf8")) as {
      readonly cohorts: { readonly utility: { readonly pages: ReadonlyArray<{ readonly slug: string }> } };
    };
    const slugs = prereg.cohorts.utility.pages.map((p) => p.slug).sort();
    assert.deepEqual(fs.readdirSync(path.join(site.htmlDir, "tools", "calc")).sort(), slugs);
    assert.deepEqual(Object.keys(CALCULATORS).sort(), slugs);
    const directory = site.compiledPages.find((p) => p.urlPath === "/tools/")!.html;
    assert.deepEqual(slugs.filter((slug) => !directory.includes(`<a href="/tools/${slug}"`)), [], "the directory leaves these out");
    for (const slug of slugs) {
      const frame = fs.readFileSync(path.join(site.htmlDir, "tools", "calc", slug, "frame.html"), "utf8");
      const page = site.compiledPages.find((p) => p.urlPath === `/tools/${slug}`)!;
      assert.match(page.html, new RegExp(`<iframe [^>]*src="/tools/calc/${slug}/frame\\.html"[^>]*sandbox="allow-scripts"`));

      // One script and one stylesheet, each held to the bytes that were built, and small enough together.
      const dir = path.join(site.assetsDir, "tools", "calc", slug);
      const loaded = [...frame.matchAll(/ (?:src|href)="\.\/([^"]+)" integrity="([^"]+)" crossorigin="anonymous"/g)].map((m) => [m[1]!, m[2]!] as const);
      assert.deepEqual(loaded.map(([name]) => name).sort(), fs.readdirSync(dir).sort(), slug);
      assert.deepEqual(loaded.map(([name]) => path.extname(name)), [".css", ".js"], slug);
      const contents = loaded.map(([name, integrity]) => {
        const bytes = fs.readFileSync(path.join(dir, name));
        assert.equal(integrity, computeSriSha384(bytes), `${slug}/${name}`);
        assert.ok(name.includes(`.${computeRawSha256Hex(bytes).slice(0, 8)}.`), `${slug}/${name} is not named after its bytes`);
        return bytes;
      });
      const compressed = contents.reduce((sum, bytes) => sum + zlib.brotliCompressSync(bytes).byteLength, 0);
      assert.ok(compressed < 20 * 1024, `${slug} is ${compressed} bytes in Brotli`);
      const js = contents[1]!.toString("utf8");
      assert.ok(!/\bimport\b/.test(js), `${slug} loads another module`);
      assert.ok(!/postMessage|\.parent\b|window\.top|localStorage|sessionStorage|indexedDB|document\.cookie|\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|history\.|location/.test(js), slug);
      // R3.13: a fix to one calculator must not change, or void, any other page.
      assert.ok(js.length < 12_000, `${slug} is ${js.length} bytes`);
      const others = slugs.filter((s) => s !== slug && js.includes(`"${CALCULATORS[s]!.heading}"`));
      assert.deepEqual(others, [], slug);
    }
  });
});
