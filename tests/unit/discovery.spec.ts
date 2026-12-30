/** Titles, tags, trails, related links, feeds and dates: what search engines, shared links and readers use to find pages. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { RELATED, TOPICS } from "../../packages/compiler/src/content/topics.ts";
import { ALL_UTILITY_PAGES, buildSite, compilePage, getAllStep0Pages, type BuildSiteResult } from "../../packages/compiler/src/index.ts";
import { contentHash, deskDateOf, readPageDates } from "../../packages/compiler/src/pageDates.ts";
import { generateAtomFeed } from "../../packages/compiler/src/siteArtifacts.ts";
import { cohortForPath } from "../../packages/contracts/src/cohortPath.ts";
import { parseUtcTimestamp, WEBSUB_HUB } from "../../packages/contracts/src/index.ts";
import { nextPageDates } from "../../scripts/update-page-dates.ts";

const PAGES = getAllStep0Pages();
const ORIGIN = "https://latestbreaking.com";
const NOW = parseUtcTimestamp("2026-12-24T10:00:00Z");
const unescape = (html: string): string => html.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");
const meta = (html: string, key: string): string | undefined => {
  const content = new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`).exec(html)?.[1];
  return content === undefined ? undefined : unescape(content);
};
const linksIn = (html: string): readonly string[] => [...html.matchAll(/<a\b[^>]*\bhref="(\/[^"]*)"/g)].map((m) => m[1]!);

describe("Discovery", () => {
  let out: string;
  let site: BuildSiteResult;
  const html = new Map<string, string>();
  before(async () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-discovery-"));
    site = await buildSite({ repoRoot: process.cwd(), outDir: out });
    for (const page of site.compiledPages) html.set(page.urlPath, page.html);
  });
  after(() => fs.rmSync(out, { recursive: true, force: true }));

  it("gives every page its own title and description, short enough to show whole", () => {
    for (const read of [(h: string) => unescape(/<title>([^<]*)<\/title>/.exec(h)![1]!), (h: string) => meta(h, "description")!]) {
      assert.equal(new Set([...html.values()].map(read)).size, PAGES.length);
    }
    for (const page of PAGES) {
      const title = unescape(/<title>([^<]*)<\/title>/.exec(html.get(page.urlPath)!)![1]!);
      assert.ok(title.length <= 60, `${title.length} characters: ${title}`);
      assert.ok(title === page.title || title === `${page.title} | LatestBreaking`, title);
      assert.ok(!/§|U\.S\.C\.|CFR/.test(page.title), `${page.title} cites a law where a reader expects words`);
      assert.ok(page.metaDescription.length <= 160, `${page.metaDescription.length} characters: ${page.metaDescription}`);
    }
  });

  it("describes each page to sites that show a shared link", () => {
    for (const page of PAGES) {
      const h = html.get(page.urlPath)!;
      const canonical = /<link rel="canonical" href="([^"]+)">/.exec(h)![1];
      assert.equal(canonical, `${ORIGIN}${page.urlPath}`);
      assert.deepEqual([meta(h, "og:title"), meta(h, "og:description"), meta(h, "og:url")], [page.title, page.metaDescription, canonical]);
      assert.equal(meta(h, "og:type"), page.cohort === "neutral" ? "website" : "article");
      assert.equal(meta(h, "twitter:card"), "summary_large_image");
      for (const file of [meta(h, "og:image")!.replace(ORIGIN, ""), ...[...h.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]!)]) {
        assert.ok(fs.existsSync(path.join(site.assetsDir, file)), `${page.urlPath} names missing ${file}`);
      }
    }
    // The picture has the size the tags state.
    const png = fs.readFileSync(path.join(site.assetsDir, "share.png"));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  });

  it("offers each cohort its own feed, and neutral pages both", () => {
    const feeds = (urlPath: string) => [...html.get(urlPath)!.matchAll(/<link rel="alternate" type="application\/atom\+xml"[^>]*href="([^"]+)">/g)].map((m) => m[1]);
    for (const page of PAGES) {
      const expected = { utility: ["/feeds/tools.atom"], news: ["/feeds/news.atom"], neutral: ["/feeds/tools.atom", "/feeds/news.atom"] }[page.cohort];
      assert.deepEqual(feeds(page.urlPath), expected, page.urlPath);
    }
    for (const [feed, plane] of [["tools", "utility_reference"], ["news", "editorial_dispatch"]] as const) {
      const xml = fs.readFileSync(path.join(site.assetsDir, "feeds", `${feed}.atom`), "utf8");
      const dates = [...xml.matchAll(/<updated>([^<]+)<\/updated>/g)].map((m) => m[1]!);
      const pages = PAGES.filter((p) => p.plane === plane);
      const newestFirst = pages.map((p) => p.updatedUtc).sort().reverse();
      assert.deepEqual(dates, [newestFirst[0], ...newestFirst], "newest first, and a feed is as new as its newest entry");
      assert.deepEqual([...xml.matchAll(/<link rel="(self|hub)" href="([^"]+)"\/>/g)].map((m) => [m[1], m[2]]), [["self", `${ORIGIN}/feeds/${feed}.atom`], ["hub", WEBSUB_HUB]]);
    }
    const many = Array.from({ length: 50 }, (_, i) => ({ ...PAGES[0]!, urlPath: `/news/${i}`, updatedUtc: parseUtcTimestamp(new Date(Date.UTC(2027, 0, i + 1)).toISOString()) }));
    const long = generateAtomFeed("t", "/feeds/news.atom", many);
    assert.equal(long.split("<entry>").length - 1, 40);
    assert.ok(long.includes("/news/49<") && !long.includes("/news/9<"), "the oldest entries leave first");
  });

  it("lists every page once in the sitemap, and nothing that robots.txt keeps out", () => {
    const sitemap = fs.readFileSync(path.join(site.assetsDir, "sitemap.xml"), "utf8");
    const listed = [...sitemap.matchAll(/<loc>https:\/\/latestbreaking\.com([^<]*)<\/loc>/g)].map((m) => m[1]!);
    assert.deepEqual(listed, PAGES.filter((p) => p.plane !== "fact_sheet").map((p) => p.urlPath));
    assert.equal(new Set(listed).size, listed.length);
    assert.deepEqual(listed.filter((p) => /^\/(?:r\/|search|tools\/calc\/)/.test(p)), []);
  });

  it("lets search and ad crawlers in, and keeps training crawlers out (D-68)", () => {
    const robots = fs.readFileSync(path.join(site.assetsDir, "robots.txt"), "utf8");
    const groups = new Map([...robots.matchAll(/^User-agent: (\S+)\n((?:(?:Allow|Disallow): \S+\n)+)/gm)].map((m) => [m[1]!, m[2]!.trim().split("\n")] as const));
    for (const agent of ["Mediapartners-Google", "Google-Display-Ads-Bot"]) assert.deepEqual(groups.get(agent), ["Allow: /"], agent);
    for (const agent of ["*", "OAI-SearchBot", "PerplexityBot", "Claude-SearchBot"]) assert.deepEqual(groups.get(agent), ["Allow: /", "Disallow: /tools/calc/", "Disallow: /r/"], agent);
    for (const agent of ["GPTBot", "CCBot", "Google-Extended", "ClaudeBot", "Bytespider", "meta-externalagent"]) assert.deepEqual(groups.get(agent), ["Disallow: /"], agent);
    assert.equal(groups.size, 12);
    assert.ok(robots.includes(`\nSitemap: ${ORIGIN}/sitemap.xml\n`));
  });

  it("shows where a page sits, to readers and in JSON-LD", () => {
    for (const page of PAGES) {
      const h = html.get(page.urlPath)!;
      const graph = (JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(h)![1]!) as { readonly "@graph": ReadonlyArray<Record<string, unknown>> })["@graph"];
      const list = graph.find((node) => node["@type"] === "BreadcrumbList");
      const shown = /<nav class="lb-crumb"[^>]*>(.*?)<\/nav>/.exec(h)?.[1];
      if (page.cohort === "neutral") {
        assert.deepEqual([list, shown], [undefined, undefined], page.urlPath);
        continue;
      }
      const section = page.cohort === "utility" ? ["Calculators & Tables", "/tools/"] : ["Federal Releases", "/news/"];
      const trail = [["Home", "/"], section, [page.title, page.urlPath]] as const;
      assert.deepEqual(list!["itemListElement"], trail.map(([name, href], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${ORIGIN}${href}` })), page.urlPath);
      assert.deepEqual([...shown!.matchAll(/<li[^>]*>(?:<a[^>]*>)?([^<]+)/g)].map((m) => unescape(m[1]!)), trail.map(([name]) => name), page.urlPath);
    }
  });

  it("puts each calculator in one topic, and suggests three others from the same cohort", () => {
    const slugs = ALL_UTILITY_PAGES.map((p) => p.slug).sort();
    assert.deepEqual(TOPICS.flatMap((t) => t.slugs).sort(), slugs);
    assert.deepEqual(Object.keys(RELATED).sort(), slugs);
    for (const [slug, related] of Object.entries(RELATED)) {
      assert.equal(new Set([slug, ...related]).size, 4, `${slug} repeats a suggestion or names itself`);
      const h = html.get(`/tools/${slug}`)!;
      assert.deepEqual(linksIn(h.slice(h.indexOf('id="related"'), h.indexOf('class="lb-srcs"'))), related.map((r) => `/tools/${r}`), slug);
    }
    const suggested = new Set(Object.values(RELATED).flat());
    const never = slugs.filter((s) => !suggested.has(s));
    assert.ok(never.length <= 2, `nothing leads to ${never.join(", ")}`);
    for (const page of PAGES.filter((p) => p.cohort === "news")) {
      assert.ok(page.relatedLinks!.length <= 3 && page.relatedLinks!.every((l) => cohortForPath(l.href) === "news"), page.urlPath);
    }
    const headings = [...html.get("/tools/")!.matchAll(/<h2 id="([^"]+)">/g)].map((m) => m[1]);
    assert.deepEqual(headings, TOPICS.map((t) => t.id));
  });

  it("highlights the same number of pages from each cohort on the home page, in the day's order (R3.13)", () => {
    const home = PAGES.find((p) => p.urlPath === "/")!;
    for (const [cohortOrder, first, second] of [["utility_first", "utility", "news"], ["news_first", "news", "utility"]] as const) {
      const h = compilePage({ page: home, sameOriginAssets: [], nowUtc: NOW, cohortOrder }).html;
      const main = linksIn(h.slice(h.indexOf("<main"), h.indexOf("</main>"))).filter((l) => cohortForPath(l) !== "neutral").map(cohortForPath);
      const each = main.length / 2;
      assert.ok(each >= 1 && each <= 3, `${each} highlights of each section`);
      assert.deepEqual(main, [...Array(each).fill(first), ...Array(each).fill(second)], cohortOrder);
    }
    const [tool] = ALL_UTILITY_PAGES;
    const link = { href: tool!.urlPath, label: "x" };
    const build = (highlights: Readonly<Record<"utility" | "news", readonly (typeof link)[]>>) => () =>
      compilePage({ page: { ...home, blocks: [{ kind: "cohort_links", highlights }] }, sameOriginAssets: [], nowUtc: NOW });
    assert.throws(build({ utility: [link], news: [] }), /R3[.]13 violation/);
    assert.throws(build({ utility: [link], news: [link] }), /R3[.]13 violation/);
  });

  it("refuses a suggestion that crosses cohorts (T-61)", () => {
    const page = { ...ALL_UTILITY_PAGES[0]!, relatedLinks: [{ href: "/news/cpi-november-2026", label: "x" }] };
    assert.throws(() => compilePage({ page, sameOriginAssets: [], nowUtc: NOW }), /T-61 violation/);
  });

  it("moves a page's date only when its content changes", () => {
    const recorded = readPageDates();
    // Briefs carry their own dates, and a list of briefs is as new as its newest one.
    const dated = PAGES.filter((p) => p.plane !== "editorial_dispatch");
    const lists = ["/", "/news/", "/corrections"];
    assert.deepEqual(Object.keys(recorded).sort(), dated.map((p) => p.urlPath).sort());
    for (const page of dated) {
      const dates = recorded[page.urlPath]!;
      assert.equal(contentHash(page), dates.contentSha256, `${page.urlPath} changed. Run node scripts/update-page-dates.ts`);
      assert.equal(page.publishedUtc, dates.publishedUtc);
      if (lists.includes(page.urlPath)) assert.ok(page.updatedUtc >= dates.updatedUtc, page.urlPath);
      else assert.equal(page.updatedUtc, dates.updatedUtc, page.urlPath);
      assert.ok(dates.publishedUtc <= dates.updatedUtc, page.urlPath);
    }
    const later = "2027-02-01T12:00:00Z";
    assert.deepEqual(nextPageDates(PAGES, recorded, later), { dates: recorded, changed: [] }, "nothing changed, so no date moves");
    const [first, ...rest] = PAGES;
    const edited = { ...first!, leadSummary: "New words." };
    const next = nextPageDates([edited, ...rest], recorded, later);
    assert.deepEqual(next.changed, [first!.urlPath]);
    assert.deepEqual(next.dates[first!.urlPath], { contentSha256: contentHash(edited), publishedUtc: first!.publishedUtc, updatedUtc: later });
    // A change of reviewer, frame height, suggestion or date is not a change of content.
    assert.equal(contentHash({ ...edited, attribution: { kind: "pending" }, relatedLinks: [], updatedUtc: NOW }), contentHash(edited));
    assert.equal(deskDateOf(parseUtcTimestamp("2026-12-24T03:00:00Z")), "2026-12-23", "the desk is in New York");
    const sitemap = fs.readFileSync(path.join(site.assetsDir, "sitemap.xml"), "utf8");
    for (const page of PAGES.filter((p) => p.plane !== "fact_sheet")) assert.ok(sitemap.includes(`<loc>${ORIGIN}${page.urlPath}</loc><lastmod>${page.updatedUtc}</lastmod>`), page.urlPath);
  });
});
