import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ALL_UTILITY_PAGES, compilePage, getAllStep0Pages, sitePages } from "../../packages/compiler/src/index.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/index.ts";
import { FIXTURE_BRIEFS } from "../helpers/briefFixtures.ts";

const NOW = parseUtcTimestamp("2026-12-21T10:00:00Z");

describe("Gate T-32 — free to read, and complete without JavaScript (Owner Law #1)", () => {
  it("has no wall, affiliate link, popup or auto-refresh on any page", () => {
    const pages = getAllStep0Pages();
    assert.ok(pages.length > ALL_UTILITY_PAGES.length);
    const forbidden = [
      /http-equiv=["']refresh["']/i,
      /\b(?:paywall|adblock|offerwall|vignette)\b/i,
      /subscribe\s+to\s+read/i,
      /rel=["'][^"']*sponsored/i,
      /affiliate_id=|[?&](?:tag|ref|aff)=/i,
      /<dialog\b/i,
    ];
    for (const page of pages) {
      const { html } = compilePage({ page, sameOriginAssets: [], nowUtc: NOW });
      assert.match(html, /"isAccessibleForFree":true/, page.urlPath);
      for (const re of forbidden) assert.ok(!re.test(html), `${re} on ${page.urlPath}`);
    }
  });

  it("holds only text, tables, its own calculator and links to government records", () => {
    // Whatever is not on these lists is refused, so a wall, an image, a player or a partner link needs no name to be caught.
    const elements = new Set("html head meta title link style script body header nav main article aside footer section div span a p h1 h2 h3 ul ol li strong code time table caption thead tbody tr th td details summary iframe form button blockquote".split(" "));
    const pages = [...getAllStep0Pages(), ...sitePages(FIXTURE_BRIEFS)];
    for (const page of pages) {
      const { html } = compilePage({ page, sameOriginAssets: [], nowUtc: NOW });
      const used = new Set([...html.matchAll(/<([a-z][a-z0-9-]*)/gi)].map((m) => m[1]!.toLowerCase()));
      assert.deepEqual([...used].filter((name) => !elements.has(name)), [], page.urlPath);
      for (const [, tag, url] of html.matchAll(/<([a-z]+)\b[^>]*?\s(?:href|src|action|srcset|poster|data|formaction)="([^"]*)"/g)) {
        const { origin, protocol, hostname, pathname } = new URL(url!, "https://latestbreaking.com");
        if (tag === "form") assert.equal(url, "/privacy/rdp", page.urlPath);
        else if (tag === "iframe") assert.equal(url, `/tools/calc/${page.calculator!.slug}/frame.html`, page.urlPath);
        else if (origin !== "https://latestbreaking.com") assert.ok(tag === "a" && protocol === "https:" && /\.(?:gov|mil)$/.test(hostname), `${page.urlPath} links to ${url}`);
        else assert.ok(!pathname.startsWith("//"), page.urlPath);
      }
    }
  });

  it("shows a full reference table and every worked example as static HTML on all 30 utility pages", () => {
    assert.equal(ALL_UTILITY_PAGES.length, 30);
    for (const page of ALL_UTILITY_PAGES) {
      const { html } = compilePage({ page, sameOriginAssets: [], nowUtc: NOW });
      const rows = page.calculator!.fallbackRows;
      assert.ok(rows.length >= 3, `${page.urlPath} has ${rows.length} reference rows`);
      assert.match(html, /<details open><summary><strong>Static Reference Table \(Works Without JavaScript\)/);
      const tables = [...html.matchAll(/<table>.*?<\/table>/gs)].map((m) => m[0]);
      const reference = tables.find((t) => (t.match(/<tr>/g) ?? []).length === rows.length + 1);
      assert.ok(reference, `${page.urlPath} does not render all ${rows.length} reference rows`);
      assert.ok(page.workedExamples!.length >= 3, page.urlPath);
    }
  });
});
