/**
 * Static Site Ancillary Artifacts Generator
 * Emits:
 *  - robots.txt (SPEC_AMENDMENT §3 / D-68 AI & Ad Crawler Policy Matrix)
 *  - sitemap.xml (indexable cohort + neutral pages)
 *  - ads.txt (placeholder until owner configures production pub ID)
 *  - Atom feeds (/feeds/news.atom, /feeds/tools.atom), which name the WebSub hub that each release notifies
 */
import { WEBSUB_HUB, type PageSourceDocument } from "../../contracts/src/types.ts";
import { escapeHtml } from "./renderer.ts";

export function generateRobotsTxt(): string {
  return [
    "# LatestBreaking Crawler Policy (SPEC_AMENDMENT_2026-12-20 §3 / D-68)",
    "",
    "User-agent: Mediapartners-Google",
    "Allow: /",
    "",
    "User-agent: Google-Display-Ads-Bot",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "Disallow: /tools/calc/",
    "Disallow: /r/",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "Disallow: /tools/calc/",
    "Disallow: /r/",
    "",
    "User-agent: Claude-SearchBot",
    "Allow: /",
    "Disallow: /tools/calc/",
    "Disallow: /r/",
    "",
    "User-agent: GPTBot",
    "Disallow: /",
    "",
    "User-agent: CCBot",
    "Disallow: /",
    "",
    "User-agent: Google-Extended",
    "Disallow: /",
    "",
    "User-agent: ClaudeBot",
    "Disallow: /",
    "",
    "User-agent: Bytespider",
    "Disallow: /",
    "",
    "User-agent: meta-externalagent",
    "Disallow: /",
    "",
    "User-agent: *",
    "Allow: /",
    "Disallow: /tools/calc/",
    "Disallow: /r/",
    "",
    "Sitemap: https://latestbreaking.com/sitemap.xml",
    "",
  ].join("\n");
}

export function generateSitemapXml(pages: readonly PageSourceDocument[]): string {
  const entries = pages
    .filter((p) => p.plane !== "fact_sheet" && !p.urlPath.startsWith("/r/"))
    .map(
      (p) =>
        `  <url><loc>https://latestbreaking.com${escapeHtml(p.urlPath)}</loc><lastmod>${escapeHtml(p.updatedUtc)}</lastmod></url>`,
    )
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    "</urlset>",
    "",
  ].join("\n");
}

export function generateAdsTxtPlaceholder(): string {
  // T-35: Zero production ca-pub- strings committed or emitted in build artifacts.
  return [
    "# LatestBreaking ads.txt — populated at production deploy from owner-managed edge secret (T-35 / D-24)",
    "# Format: google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0",
    "",
  ].join("\n");
}

/** Readers of a feed want what is new. Older pages stay in the sitemap and on the section page. */
const FEED_ENTRIES = 40;

export function generateAtomFeed(
  feedTitle: string,
  feedPath: string,
  allPages: readonly PageSourceDocument[],
): string {
  const pages = allPages.toSorted((a, b) => (a.updatedUtc < b.updatedUtc ? 1 : a.updatedUtc > b.updatedUtc ? -1 : 0)).slice(0, FEED_ENTRIES);
  const updated = pages[0]?.updatedUtc;
  if (updated === undefined) throw new Error(`${feedPath} has no pages`);
  const entries = pages
    .map(
      (p) =>
        [
          "  <entry>",
          `    <title>${escapeHtml(p.title)}</title>`,
          `    <id>https://latestbreaking.com${escapeHtml(p.urlPath)}</id>`,
          `    <link href="https://latestbreaking.com${escapeHtml(p.urlPath)}"/>`,
          `    <updated>${escapeHtml(p.updatedUtc)}</updated>`,
          `    <summary>${escapeHtml(p.leadSummary)}</summary>`,
          "  </entry>",
        ].join("\n"),
    )
    .join("\n");

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${escapeHtml(feedTitle)}</title>`,
    `  <id>https://latestbreaking.com${escapeHtml(feedPath)}</id>`,
    `  <link rel="self" href="https://latestbreaking.com${escapeHtml(feedPath)}"/>`,
    `  <link rel="hub" href="${WEBSUB_HUB}"/>`,
    `  <updated>${escapeHtml(updated)}</updated>`,
    entries,
    "</feed>",
    "",
  ].join("\n");
}
