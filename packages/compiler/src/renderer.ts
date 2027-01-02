/**
 * THE SINGLE ZERO-RUNTIME STATIC PRESS RENDERER (D-19 / SIG-08 / CMS-01 / SEC-01)
 *
 * Renders ALL public routes (Utility pages, News dispatches, Fact Sheets, Neutral pages)
 * from strictly typed plain-text PageSourceDocuments with:
 *   - 100% HTML escaping (zero raw HTML sinks, SEC-01 / T-02)
 *   - Inline critical CSS < 4 KB & first-paint HTML <= 12 KB Brotli (T-20)
 *   - Strict cohort isolation (<meta name="cohort">, zero cross-cohort links, T-61)
 *   - Mandatory above-the-fold non-advice & independence disclaimer (T-25)
 *   - Full no-JS statutory reference-table parity (T-32)
 *   - Compile-then-sign two-pass determinism with branded VerifiedSignature ad emission (R3.0 / STY-01)
 */
import zlib from "node:zlib";
import {
  assertNever,
  CANONICAL_SITE_ORIGIN,
  cohortForPath,
  isOfficialUrl,
  STANDARD_PAGE_AD_SLOTS,
  validateSourceRef,
  type AdBootReference,
  type AdSlotSpec,
  type AssetHashEntry,
  type CohortOrder,
  type ContentBlock,
  type DeskLocalDate,
  type InternalLink,
  type PageAttribution,
  type PageSignatureEnvelope,
  type PageSourceDocument,
  type RevisionClass,
  type UtcTimestamp,
  type VerificationOutcome,
} from "../../contracts/src/index.ts";
import {
  computeR30CompositeHash,
  computeRawSha256Hex,
  verifyPageSignature,
  type KillSwitchSnapshot,
  type VerifiedKeyRegistry,
  type VerifiedSignature,
} from "../../signing/src/index.ts";
import { assertAdDensityWithinBudget, assertClosedAdMarkup, emitClosedAdSlot, measureAdDensity } from "./adEmitter.ts";
import { MIN_PARAGRAPHS_BEFORE_MOBILE_AD, missingSigningPrerequisites } from "./addedValue.ts";
import { estimateBlockHeightPx, estimateMainHeightPx } from "./contentHeight.ts";
import { deskDateOf } from "./pageDates.ts";

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Calm, authoritative editorial critical CSS (< 2.5 KB raw, < 1.1 KB Brotli).
 * High-contrast WCAG AA palette, zero external font latency, zero double scrollbars at 320-1280px & 200% zoom.
 */
export const INLINE_CRITICAL_CSS = [
  ":root{--bg:#faf9f6;--surf:#fff;--ink:#14181f;--mut:#4b5563;--acc:#163a5f;--bd:#d8d5cc;--note:#eef4fa}",
  "*{box-sizing:border-box}",
  "html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);font:16px/1.62 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;overflow-x:clip}",
  "a{color:var(--acc);text-underline-offset:2px}:focus-visible{outline:2px solid var(--acc);outline-offset:2px}main:focus{outline:0}",
  ".lb-skip{position:absolute;left:-999px;background:var(--surf);padding:10px 16px;z-index:9}.lb-skip:focus{left:8px;top:8px}",
  ".lb-crumb{font-size:.875rem;margin:0 0 10px}.lb-crumb ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap}.lb-crumb li+li:before{content:'/';margin:0 8px;color:var(--mut)}",
  ".lb-hdr{background:var(--surf);border-bottom:1px solid var(--bd);padding:12px 16px}",
  ".lb-hdr-in{max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}",
  ".lb-brand{display:inline-block;padding:3px 0;font:700 1.1rem/1.2 Georgia,'Times New Roman',serif;color:var(--ink);text-decoration:none;letter-spacing:-0.01em}",
  ".lb-nav{display:flex;flex-wrap:wrap;gap:16px;font-size:.92rem}.lb-nav a,.lb-ftr a,h2 a,blockquote footer a{display:inline-block;padding:2px 0}",
  ".lb-wrap{max-width:1120px;margin:0 auto;padding:24px 16px 48px;display:grid;grid-template-columns:minmax(0,1fr);gap:32px}",
  "@media(min-width:1024px){.lb-wrap.has-rail{grid-template-columns:minmax(0,740px) 320px;align-items:start}}",
  "h1{font:700 clamp(1.6rem,3vw,2.15rem)/1.2 Georgia,'Times New Roman',serif;margin:0 0 12px;color:var(--ink)}",
  "h2{font:700 1.3rem/1.3 Georgia,'Times New Roman',serif;margin:28px 0 10px;border-bottom:1px solid var(--bd);padding-bottom:6px}",
  "h3{font:700 1.05rem/1.35 system-ui,sans-serif;margin:20px 0 8px}",
  ".lb-meta{font-size:.875rem;color:var(--mut);margin:0 0 14px;display:flex;flex-wrap:wrap;gap:12px}",
  ".lb-disc{background:var(--note);border-left:3px solid var(--acc);padding:10px 14px;margin:0 0 20px;font-size:.88rem;color:var(--ink)}",
  ".lb-lead{font-size:1.06rem;margin:0 0 20px}",
  ".lb-calc-wrap{background:var(--surf);border:1px solid var(--bd);border-radius:6px;padding:12px;margin:20px 0 28px}",
  ".lb-calc-frame{display:block;width:100%;border:0;border-radius:4px;background:var(--bg)}",
  ".lb-tbl-wrap{overflow-x:auto;margin:16px 0 24px}",
  "table{width:100%;border-collapse:collapse;font-size:.92rem;font-variant-numeric:tabular-nums;background:var(--surf)}",
  "caption{text-align:left;font-weight:700;margin:0 0 8px;color:var(--ink)}",
  "th,td{border:1px solid var(--bd);padding:8px 10px;text-align:left}th{background:#f3f2ec;font-weight:600}",
  ".lb-callout{background:var(--surf);border:1px solid var(--bd);border-left:3px solid var(--acc);padding:12px 14px;margin:18px 0}",
  ".lb-formula{background:#f3f2ec;border:1px solid var(--bd);padding:12px 14px;margin:16px 0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92rem;overflow-wrap:anywhere}",
  "@media(max-width:1023px){.lb-mob-guard{min-height:640px}}",
  ".lb-srcs{margin-top:32px;padding-top:16px;border-top:1px solid var(--bd);font-size:.9rem}",
  ".lb-ftr{border-top:1px solid var(--bd);background:var(--surf);padding:20px 16px;font-size:.85rem;color:var(--mut)}",
  ".lb-ftr-in{max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}",
  ".lb-btn{display:inline-block;padding:10px 16px;background:var(--acc);color:#fff;border:0;border-radius:4px;font-weight:600;cursor:pointer;text-decoration:none}",
].join("");

const DESK_ANCHOR = "<!--__LB_ANCHOR_DESK_RAIL__-->";
const MOB_ANCHOR = "<!--__LB_ANCHOR_MOB_BELOW_FOLD__-->";

/** T-20: what a reader downloads before the first paint. The content lane builds with it too, so a long brief cannot pass. */
export const MAX_PAGE_BROTLI_BYTES = 12 * 1024;

/** D34: the first mobile ad sits at least this far below [data-article-body-start]. */
const MOBILE_AD_MIN_OFFSET_PX = 640;

const FORBIDDEN_IMPERSONATION_RE =
  /\b(official\s+(?:(?:u\.?s\.?|united\s+states|government|federal|irs|ssa|treasury|medicare|medicaid|va|social\s+security|internal\s+revenue|agency)\s+)+(?:website|portal|site|service|office|calculator)|an\s+official\s+website\s+of\s+the\s+united\s+states\s+government)\b/i;

/** R3.13: an agency name may describe the subject, never the apparent owner of a tool ("IRS Tax Calculator"). */
const AGENCY_OWNED_TOOL_RE =
  /\b(?:IRS|SSA|CMS|VA|BLS|BEA|OPM|FHFA|HHS|HUD|DoD|DFAS|DTMO|TreasuryDirect|U\.S\. Treasury)\b[^.:;()—–]*\b(?:Calculator|Estimator|Checker|Lookup|Tool)\b/;

const INTERNAL_HREF_RE = /^\/(?:[a-z0-9][a-z0-9._-]*\/?)*$/;

function renderInternalLink(link: InternalLink): string {
  if (!INTERNAL_HREF_RE.test(link.href)) throw new Error(`Internal link must be a root-relative path, got '${link.href}'`);
  const note = link.note ? ` <span class="lb-note">${escapeHtml(link.note)}</span>` : "";
  return `<a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>${note}`;
}

const renderLinkList = (tag: "ol" | "ul", links: readonly InternalLink[]): string =>
  `<${tag}>${links.map((l) => `<li>${renderInternalLink(l)}</li>`).join("")}</${tag}>`;

const TOOLS_LINK: InternalLink = { href: "/tools/", label: "Calculators & Tables" };
const NEWS_LINK: InternalLink = { href: "/news/", label: "Federal Releases" };

/** R3.13: neutral pages show the two cohorts in the same places, and the order alternates by day. */
export function cohortLinks(order: CohortOrder): readonly [InternalLink, InternalLink] {
  return order === "utility_first" ? [TOOLS_LINK, NEWS_LINK] : [NEWS_LINK, TOOLS_LINK];
}

function renderBlock(block: ContentBlock, order: CohortOrder): string {
  switch (block.kind) {
    case "paragraph":
      return `<p>${escapeHtml(block.text)}</p>`;
    case "heading": {
      const tag = block.level === 2 ? "h2" : "h3";
      return `<${tag} id="${escapeHtml(block.id)}">${escapeHtml(block.text)}</${tag}>`;
    }
    case "table": {
      const thead = block.headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("");
      const tbody = block.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
        .join("");
      const fn = block.footnote ? `<p class="lb-meta">${escapeHtml(block.footnote)}</p>` : "";
      // A table that can be wider than a phone scrolls in its box, so the keyboard has to be able to reach it.
      const scroll = block.headers.length > 2 ? ` role="region" aria-label="${escapeHtml(block.caption)}" tabindex="0"` : "";
      return `<div class="lb-tbl-wrap"${scroll}><table><caption>${escapeHtml(block.caption)}</caption><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>${fn}</div>`;
    }
    case "list": {
      const tag = block.ordered ? "ol" : "ul";
      const items = block.items.map((i) => `<li>${escapeHtml(i)}</li>`).join("");
      return `<${tag}>${items}</${tag}>`;
    }
    case "link_list":
      return renderLinkList(block.ordered ? "ol" : "ul", block.items);
    case "cohort_links": {
      const { highlights } = block;
      if (!highlights) return renderLinkList("ul", cohortLinks(order));
      return cohortLinks(order)
        .map((link) => {
          const cohort = link === TOOLS_LINK ? "utility" : "news";
          return `<h2 id="${cohort}">${renderInternalLink(link)}</h2>${renderLinkList("ul", highlights[cohort])}`;
        })
        .join("");
    }
    case "formula":
      return `<div class="lb-formula"><strong>${escapeHtml(block.label)}:</strong> <code>${escapeHtml(block.expression)}</code><div class="lb-meta">${escapeHtml(block.notes)}</div></div>`;
    case "callout":
      return `<div class="lb-callout"><strong>${escapeHtml(block.title)}</strong><p>${escapeHtml(block.body)}</p></div>`;
    case "quote":
      return `<blockquote class="lb-callout"><p>&ldquo;${escapeHtml(block.text)}&rdquo;</p><footer>&mdash; ${escapeHtml(block.speaker)}, ${escapeHtml(block.role)} (<a href="${escapeHtml(block.sourceUrl)}" rel="noopener noreferrer">Official record</a>)</footer></blockquote>`;
    default:
      return assertNever(block, "Unhandled ContentBlock kind");
  }
}

/** The section a page belongs to. Neutral pages hang directly from the home page and show no trail. */
function breadcrumbs(page: PageSourceDocument): readonly InternalLink[] {
  if (page.cohort === "neutral") return [];
  return [{ href: "/", label: "Home" }, page.cohort === "utility" ? TOOLS_LINK : NEWS_LINK, { href: page.urlPath, label: page.title }];
}

function renderBreadcrumbs(trail: readonly InternalLink[]): string {
  if (trail.length === 0) return "";
  const items = trail.map((l, i) => (i < trail.length - 1 ? `<li>${renderInternalLink(l)}</li>` : `<li aria-current="page">${escapeHtml(l.label)}</li>`));
  return `<nav class="lb-crumb" aria-label="Breadcrumb"><ol>${items.join("")}</ol></nav>`;
}

/** Search results cut titles near 60 characters, so the site name goes only where it fits. */
const TITLE_LIMIT = 60;
function documentTitle(title: string): string {
  const full = `${title} | LatestBreaking`;
  return full.length <= TITLE_LIMIT ? full : title;
}

/** Each cohort page names its own feed. Neutral pages name both, in the day's order. */
function feedLinks(cohort: PageSourceDocument["cohort"], order: CohortOrder): string {
  const tools = `<link rel="alternate" type="application/atom+xml" title="Calculators &amp; Tables" href="/feeds/tools.atom">`;
  const news = `<link rel="alternate" type="application/atom+xml" title="Federal Releases" href="/feeds/news.atom">`;
  switch (cohort) {
    case "utility":
      return tools;
    case "news":
      return news;
    case "neutral":
      return order === "utility_first" ? tools + news : news + tools;
    default:
      return assertNever(cohort);
  }
}

function socialTags(page: PageSourceDocument, canonicalUrl: string): string {
  const image = `${CANONICAL_SITE_ORIGIN}/share.png`;
  const open: readonly (readonly [string, string])[] = [
    ["og:type", page.cohort === "neutral" ? "website" : "article"],
    ["og:site_name", "LatestBreaking"],
    ["og:title", page.title],
    ["og:description", page.metaDescription],
    ["og:url", canonicalUrl],
    ["og:image", image],
    ["og:image:width", "1200"],
    ["og:image:height", "630"],
    ["og:image:alt", "LatestBreaking: independent U.S. public data"],
  ];
  // X reads the title, description and image from the Open Graph tags.
  return `${open.map(([property, content]) => `<meta property="${property}" content="${escapeHtml(content)}">`).join("")}<meta name="twitter:card" content="summary_large_image">`;
}

function renderNavigation(cohort: PageSourceDocument["cohort"], order: CohortOrder): string {
  const home: InternalLink = { href: "/", label: "Home" };
  const about: InternalLink = { href: "/about", label: "About" };
  const privacy: InternalLink = { href: "/privacy", label: "Privacy & Opt-Out" };
  const methodology: InternalLink = { href: "/methodology", label: "Methodology" };
  const links = ((): readonly InternalLink[] => {
    switch (cohort) {
      case "utility":
        return [home, TOOLS_LINK, methodology, about, privacy];
      case "news":
        return [home, NEWS_LINK, { href: "/editorial-policy", label: "Editorial Policy" }, about, privacy];
      case "neutral":
        return [...cohortLinks(order), { href: "/calendars", label: "2027 Calendars" }, methodology, about, privacy];
      default:
        return assertNever(cohort);
    }
  })();
  return links.map(renderInternalLink).join("");
}

/** One fixed height per width band. Neighbouring bands with the same height share a rule. */
function frameHeightCss(heights: readonly { readonly minWidthPx: number; readonly heightPx: number }[]): string {
  return heights
    .filter((h, i) => i === 0 || h.heightPx !== heights[i - 1]!.heightPx)
    .map((h, i) => {
      const rule = `.lb-calc-frame{height:${h.heightPx}px}`;
      return i === 0 ? rule : `@media(min-width:${h.minWidthPx}px){${rule}}`;
    })
    .join("");
}

function renderPrivacyRdpControls(): string {
  // D-05 / D47 / T-60: Zero-JS POST form handled by Worker to set/clear first-party lb_rdp=1 cookie
  return [
    `<section class="lb-callout" aria-labelledby="rdp-heading">`,
    `<h2 id="rdp-heading">Your Privacy Choices &amp; Restricted Data Processing (US State Privacy / GPC)</h2>`,
    `<p>The site has no advertising today, so there is nothing to opt out of yet. If that changes, LatestBreaking will honor the browser <strong>Global Privacy Control (<code>Sec-GPC: 1</code>)</strong> signal on every request before any ad code is sent. You can also set your choice now. It is kept in a first-party <code>lb_rdp=1</code> cookie on this device and works with JavaScript disabled.</p>`,
    `<form method="POST" action="/privacy/rdp" style="display:flex;flex-wrap:wrap;gap:12px;margin-top:12px">`,
    `<button type="submit" name="rdp" value="1" class="lb-btn">Enable Restricted Data Processing (Opt Out)</button>`,
    `<button type="submit" name="rdp" value="0" class="lb-btn" style="background:#4b5563">Reset Privacy Preference</button>`,
    `</form>`,
    `</section>`,
  ].join("");
}

/** R3.12 disclosure label. It never claims a review that has not happened. */
function disclosureLabel(page: PageSourceDocument): string {
  if (page.plane === "fact_sheet") {
    return page.release?.kind === "published"
      ? `Official data compiled directly from ${page.agency} (${page.release.referencePeriod}). No AI text.`
      : "";
  }
  switch (page.attribution.kind) {
    case "named":
      return `Drafted with AI assistance from official records; reviewed and approved by ${page.attribution.reviewerName}.`;
    case "pending":
      return "Written with AI from official records and checked against them by automated tests. No person has reviewed this page.";
    case "not_applicable":
      return "";
    default:
      return assertNever(page.attribution);
  }
}

function renderByline(attribution: PageAttribution): string {
  return attribution.kind === "named"
    ? `<span>Written by ${escapeHtml(attribution.authorName)}</span><span>Reviewed by ${escapeHtml(attribution.reviewerName)}, ${escapeHtml(attribution.reviewerCredentials)}</span>`
    : attribution.kind === "pending"
      ? "<span>Not reviewed by a person</span>"
      : "";
}

const LONG_DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** "December 10, 2026" for a calendar date that already belongs to its own time zone. */
function longDate(date: DeskLocalDate): string {
  return LONG_DATE.format(new Date(`${date}T00:00:00Z`));
}

/** Article blocks in reading order: the analysis, then the change from last year, then worked examples. */
export function articleBlocks(page: PageSourceDocument): readonly ContentBlock[] {
  const blocks: ContentBlock[] = [...page.blocks];
  const yoy = page.yearOverYear;
  if (yoy && yoy.kind !== "pending") {
    blocks.push({ kind: "heading", level: 2, id: "change-from-last-year", text: "Change From Last Year" });
    blocks.push(
      yoy.kind === "table"
        ? { kind: "table", caption: yoy.caption, headers: yoy.headers, rows: yoy.rows }
        : { kind: "paragraph", text: yoy.explanation },
    );
  }
  if (page.workedExamples && page.workedExamples.length > 0) {
    blocks.push({ kind: "heading", level: 2, id: "worked-examples", text: "Worked Examples" });
    for (const ex of page.workedExamples) {
      blocks.push({
        kind: "table",
        caption: ex.scenario,
        headers: ["Item", "Value"],
        rows: [...ex.inputs.map(([k, v]) => [`Input: ${k}`, v]), ...ex.outputs.map(([k, v]) => [k, v])],
      });
    }
  }
  if (page.relatedLinks && page.relatedLinks.length > 0) {
    blocks.push({ kind: "heading", level: 2, id: "related", text: page.cohort === "utility" ? "Related Calculators" : "Related Briefs" });
    blocks.push({ kind: "link_list", ordered: false, items: page.relatedLinks });
  }
  return blocks;
}

/**
 * D34: the mobile slot goes after the third paragraph and after enough content to fill 640px, so the
 * guard's min-height is a backstop instead of a visible hole. Null when the page has too few paragraphs.
 */
function mobileAdIndex(blocks: readonly ContentBlock[]): number | null {
  let paragraphs = 0;
  let heightPx = 0;
  for (const [i, block] of blocks.entries()) {
    heightPx += estimateBlockHeightPx(block, "mobile");
    if (block.kind === "paragraph") paragraphs++;
    if (paragraphs >= MIN_PARAGRAPHS_BEFORE_MOBILE_AD && heightPx >= MOBILE_AD_MIN_OFFSET_PX) return i + 1;
  }
  return paragraphs >= MIN_PARAGRAPHS_BEFORE_MOBILE_AD ? blocks.length : null;
}

const REVISION_WORDS: Readonly<Record<RevisionClass, string>> = {
  our_bug: "Our correction",
  agency_correction: "Correction by the agency",
  new_vintage: "Revision by the agency",
  cancelled: "Withdrawn",
};

function renderRevisions(page: PageSourceDocument): string {
  if (!page.revisionNotes || page.revisionNotes.length === 0) return "";
  const items = page.revisionNotes
    .toSorted((a, b) => (a.atUtc < b.atUtc ? 1 : -1))
    .map((r) => `<li><time datetime="${escapeHtml(r.atUtc)}">${escapeHtml(longDate(deskDateOf(r.atUtc)))}</time>, ${escapeHtml(REVISION_WORDS[r.class])}: ${escapeHtml(r.note)}</li>`);
  return `<section class="lb-callout" aria-labelledby="revisions-heading"><h2 id="revisions-heading">Revisions</h2><ul>${items.join("")}</ul></section>`;
}

/** T-61: links into the other cohort, for the time that no page can carry ads. */
function renderCrossLinks(page: PageSourceDocument, separateCohorts: boolean): string {
  const links = page.crossCohortLinks ?? [];
  if (separateCohorts || links.length === 0) return "";
  const title = page.cohort === "news" ? "Calculators for This Topic" : "Briefs on This Topic";
  return `<h2 id="cross-links">${title}</h2>${renderLinkList("ul", links)}`;
}

function assertPagePolicy(page: PageSourceDocument): void {
  const titles = [page.title, page.calculator?.title ?? ""];
  if ([...titles, page.leadSummary, page.metaDescription].some((t) => FORBIDDEN_IMPERSONATION_RE.test(t))) {
    throw new Error(`T-25 violation: federal impersonation phrase detected on ${page.urlPath}`);
  }
  if (titles.some((t) => AGENCY_OWNED_TOOL_RE.test(t))) {
    throw new Error(`T-25 violation: a title presents an agency as the owner of the tool on ${page.urlPath}`);
  }
  if (cohortForPath(page.urlPath) !== page.cohort && page.plane !== "fact_sheet") {
    throw new Error(`T-61 violation: ${page.urlPath} is tagged '${page.cohort}'`);
  }
  if (page.attribution.kind === "named" && page.attribution.authorId === page.attribution.reviewerId) {
    throw new Error(`R3.13 YMYL violation: author and reviewer must be different people on ${page.urlPath}`);
  }
  if (
    page.attribution.kind === "named" &&
    page.attribution.authorId !== page.attribution.reviewerId &&
    (page.attribution.authorId.trim().toLowerCase() === page.attribution.reviewerId.trim().toLowerCase() ||
      page.attribution.authorName.trim().toLowerCase() === page.attribution.reviewerName.trim().toLowerCase())
  ) {
    throw new Error(`R3.13 YMYL violation: author and reviewer must be different people on ${page.urlPath}`);
  }
  for (const src of page.sources) {
    const check = validateSourceRef(src);
    if (!check.ok) throw new Error(`Invalid SourceRef on ${page.urlPath}: ${check.errors.join("; ")}`);
  }
  const otherCohort = page.cohort === "utility" ? "/news/" : page.cohort === "news" ? "/tools/" : null;
  const across = page.cohort === "utility" ? "news" : "utility";
  if (page.crossCohortLinks && (page.cohort === "neutral" || page.crossCohortLinks.some((l) => cohortForPath(l.href) !== across))) {
    throw new Error(`T-61 violation: ${page.urlPath} lists a link under the wrong cohort`);
  }
  for (const block of articleBlocks(page)) {
    if (block.kind === "quote" && !isOfficialUrl(block.sourceUrl)) throw new Error(`Owner Law 2 violation: ${page.urlPath} quotes from ${block.sourceUrl}, which is no official record`);
    if (block.kind === "cohort_links") {
      if (page.cohort !== "neutral") throw new Error(`T-61 violation: only neutral pages link to both cohorts (${page.urlPath})`);
      const { utility, news } = block.highlights ?? { utility: [], news: [] };
      if (utility.length !== news.length) throw new Error(`R3.13 violation: ${page.urlPath} highlights one cohort more than the other`);
      if (![...utility.map((l) => cohortForPath(l.href) === "utility"), ...news.map((l) => cohortForPath(l.href) === "news")].every(Boolean)) {
        throw new Error(`R3.13 violation: ${page.urlPath} lists a page under the wrong cohort`);
      }
    }
    if (block.kind === "link_list" && otherCohort && block.items.some((i) => i.href.startsWith(otherCohort))) {
      throw new Error(`T-61 violation: ${page.urlPath} links to the other cohort`);
    }
  }
}

function renderBaseHtml(page: PageSourceDocument, order: CohortOrder, separateCohorts: boolean): string {
  assertPagePolicy(page);
  const canonicalUrl = `${CANONICAL_SITE_ORIGIN}${page.urlPath}`;
  const isMonetizableLayout = page.plane === "utility_reference" || page.plane === "editorial_dispatch";
  const label = disclosureLabel(page);

  // R3.13 disclaimer: items 3 and 4 in ops/compliance/R3.15-counsel-and-insurance-checklist.md.
  const disclaimerHtml =
    page.plane === "neutral_site"
      ? ""
      : `<div class="lb-disc" role="note"><strong>General information, not advice.</strong> This page is general educational arithmetic based on published federal tables. It is not legal, tax, or financial advice, and it is not a substitute for the advice of an attorney or tax professional. LatestBreaking is an independent private publication and is not affiliated with, endorsed by, or operated by any U.S. government agency.</div>`;

  const calcHtml = page.calculator
    ? [
        `<section class="lb-calc-wrap" aria-label="${escapeHtml(page.calculator.title)}">`,
        `<iframe class="lb-calc-frame" src="/tools/calc/${escapeHtml(page.calculator.slug)}/frame.html" title="${escapeHtml(page.calculator.title)}" height="${page.calculator.frameHeightsPx[0]?.heightPx ?? 0}" sandbox="allow-scripts" loading="lazy" referrerpolicy="no-referrer"></iframe>`,
        `<details open><summary><strong>Static Reference Table (Works Without JavaScript)</strong></summary>`,
        renderBlock(
          {
            kind: "table",
            caption: page.calculator.fallbackTableCaption,
            headers: page.calculator.fallbackHeaders,
            rows: page.calculator.fallbackRows,
          },
          order,
        ),
        `</details>`,
        `</section>`,
      ].join("")
    : "";

  const blocks = articleBlocks(page);
  const adIndex = isMonetizableLayout ? mobileAdIndex(blocks) : null;
  const rendered = blocks.map((b) => renderBlock(b, order));
  const bodyBlocksHtml =
    adIndex === null
      ? `<div data-article-body-start="1">${rendered.join("")}</div>`
      : `<div class="lb-mob-guard" data-article-body-start="1">${rendered.slice(0, adIndex).join("")}</div>${MOB_ANCHOR}${rendered.slice(adIndex).join("")}`;

  const pendingRelease =
    page.plane === "editorial_dispatch" && page.release?.kind !== "published"
      ? `<p class="lb-meta">This page explains how the release works. Figures from a specific release have not been added yet.</p>`
      : page.release?.kind === "published"
        ? `<p class="lb-meta"><span>Release for ${escapeHtml(page.release.referencePeriod)}, published <time datetime="${escapeHtml(page.release.releasedOn)}">${escapeHtml(longDate(page.release.releasedOn))}</time>.</span></p>`
        : "";

  const sourcesHtml =
    page.sources.length > 0
      ? [
          `<section class="lb-srcs" aria-labelledby="sources-heading">`,
          `<h2 id="sources-heading">Primary Official Sources</h2>`,
          `<ul>`,
          ...page.sources.map(
            (s) =>
              `<li><strong>${escapeHtml(s.agency)}</strong>: <a href="${escapeHtml(s.url)}" rel="noopener noreferrer">${escapeHtml(s.documentTitle)}</a>, accessed ${escapeHtml(s.accessedUtc.slice(0, 10))}</li>`,
          ),
          `</ul>`,
          `</section>`,
        ].join("")
      : "";

  const railHtml = isMonetizableLayout
    ? `<aside class="lb-rail" aria-label="Page record">${DESK_ANCHOR}<div class="lb-callout"><strong>How this page was made</strong><p>${escapeHtml(label)}</p></div></aside>`
    : "";

  const trail = breadcrumbs(page);
  const webPage = {
    "@type": page.plane === "editorial_dispatch" ? "NewsArticle" : "WebPage",
    headline: page.title,
    description: page.metaDescription,
    datePublished: page.publishedUtc,
    dateModified: page.updatedUtc,
    ...(page.attribution.kind === "named" ? { author: { "@type": "Person", name: page.attribution.authorName } } : {}),
    publisher: { "@type": "Organization", name: "LatestBreaking", url: CANONICAL_SITE_ORIGIN },
    isAccessibleForFree: true,
    url: canonicalUrl,
  };
  const breadcrumbList = {
    "@type": "BreadcrumbList",
    itemListElement: trail.map((l, i) => ({ "@type": "ListItem", position: i + 1, name: l.label, item: `${CANONICAL_SITE_ORIGIN}${l.href}` })),
  };
  const jsonLd = JSON.stringify({ "@context": "https://schema.org", "@graph": trail.length > 0 ? [webPage, breadcrumbList] : [webPage] });

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(documentTitle(page.title))}</title>`,
    `<meta name="description" content="${escapeHtml(page.metaDescription)}">`,
    `<meta name="cohort" content="${escapeHtml(page.cohort)}">`,
    `<meta name="lb-plane" content="${escapeHtml(page.plane)}">`,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`,
    `<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
    feedLinks(page.cohort, order),
    socialTags(page, canonicalUrl),
    `<style>${INLINE_CRITICAL_CSS}${page.calculator ? frameHeightCss(page.calculator.frameHeightsPx) : ""}</style>`,
    `<script type="application/ld+json">${jsonLd.replaceAll("<", "\\u003c")}</script>`,
    "</head>",
    "<body>",
    `<a class="lb-skip" href="#main-content">Skip to main content</a>`,
    `<header class="lb-hdr"><div class="lb-hdr-in"><a class="lb-brand" href="/">LatestBreaking</a><nav class="lb-nav" aria-label="Primary">${renderNavigation(page.cohort, order)}</nav></div></header>`,
    `<div class="lb-wrap${isMonetizableLayout ? " has-rail" : ""}">`,
    `<main id="main-content" tabindex="-1">`,
    renderBreadcrumbs(trail),
    `<article>`,
    `<h1>${escapeHtml(page.title)}</h1>`,
    `<div class="lb-meta">${page.cohort === "neutral" ? "" : `<span>Subject: ${escapeHtml(page.agency)}</span>`}<span>Updated: <time datetime="${escapeHtml(page.updatedUtc)}">${escapeHtml(longDate(page.deskLocalDate))}</time></span>${renderByline(page.attribution)}</div>`,
    disclaimerHtml,
    page.plane === "fact_sheet" && label ? `<p class="lb-meta">${escapeHtml(label)}</p>` : "",
    `<p class="lb-lead">${escapeHtml(page.leadSummary)}</p>`,
    pendingRelease,
    renderRevisions(page),
    calcHtml,
    bodyBlocksHtml,
    renderCrossLinks(page, separateCohorts),
    page.urlPath === "/privacy" ? renderPrivacyRdpControls() : "",
    sourcesHtml,
    `</article>`,
    `</main>`,
    railHtml,
    `</div>`,
    `<footer class="lb-ftr"><div class="lb-ftr-in"><span>&copy; 2026 LatestBreaking. Independent U.S. public-data publication. Always 100% free to read.</span><span><a href="/about">About</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/corrections">Corrections</a> &middot; <a href="/contact">Contact</a> &middot; <a href="/privacy">Privacy &amp; Opt-Out</a></span></div></footer>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

export interface CompilePageParams {
  readonly page: PageSourceDocument;
  readonly sameOriginAssets: readonly AssetHashEntry[];
  readonly envelope?: PageSignatureEnvelope | null;
  readonly keyRegistry?: VerifiedKeyRegistry | null;
  readonly nowUtc: UtcTimestamp;
  readonly killSwitch?: KillSwitchSnapshot;
  readonly adBootRef?: AdBootReference;
  readonly slotPlan?: readonly AdSlotSpec[];
  readonly expectedRevisionHash?: string;
  /** Neutral pages only (R3.13). Defaults to utility first. */
  readonly cohortOrder?: CohortOrder;
}

export interface CompiledPageResult {
  readonly urlPath: string;
  readonly plane: PageSourceDocument["plane"];
  readonly cohort: PageSourceDocument["cohort"];
  readonly html: string;
  readonly htmlSha256: string;
  readonly compositeHashSha256: string;
  readonly brotliBytes: number;
  readonly criticalCssBytes: number;
  readonly verification: VerificationOutcome<VerifiedSignature>;
  readonly adSlotsEmitted: number;
  /** What still blocks a signature (R3.13). Empty for pages that may be signed and for ad-free planes. */
  readonly missingPrerequisites: readonly string[];
}

function insertAds(
  template: string,
  page: PageSourceDocument,
  verified: VerifiedSignature,
  slots: readonly AdSlotSpec[],
  boot: AdBootReference,
): string {
  const blocks = articleBlocks(page);
  assertAdDensityWithinBudget(
    measureAdDensity(slots, estimateMainHeightPx(page, blocks, "mobile"), estimateMainHeightPx(page, blocks, "desktop")),
    page.urlPath,
  );
  const regions = new Map(slots.map((s, i) => [s.breakpoint, emitClosedAdSlot(verified, s, i === 0 ? boot : null)]));
  if (regions.size !== slots.length) throw new Error("The slot plan may hold one slot per breakpoint");
  const html = template
    .replace(MOB_ANCHOR, () => regions.get("mobile") ?? "")
    .replace(DESK_ANCHOR, () => regions.get("desktop") ?? "");
  assertClosedAdMarkup(html, verified, slots, boot);
  return html;
}

/**
 * Compiles one page. Pass 1 renders it without ads and computes the R3.0 hash. Only a verified signature
 * over that hash, on a page that meets every prerequisite, unlocks pass 2, which must reproduce the hash.
 */
export function compilePage(params: CompilePageParams): CompiledPageResult {
  const { page, sameOriginAssets } = params;
  // Step 0 compares the two cohorts, so they must not feed each other readers. It cannot run before a key registry
  // exists, and nothing else can turn ads on, so the registry alone decides (T-61).
  const adsPossible = Boolean(params.keyRegistry ?? params.envelope);
  const template = renderBaseHtml(page, params.cohortOrder ?? "utility_first", adsPossible);
  const adFreeHtml = template.replace(DESK_ANCHOR, "").replace(MOB_ANCHOR, "");
  const hashOf = (renderedHtml: string): string =>
    computeR30CompositeHash({ urlPath: page.urlPath, plane: page.plane, cohort: page.cohort, renderedHtml, sameOriginAssets })
      .compositeHashSha256;
  const compositeHashSha256 = hashOf(adFreeHtml);

  const monetizablePlane = page.plane === "utility_reference" || page.plane === "editorial_dispatch";
  const missingPrerequisites = monetizablePlane ? missingSigningPrerequisites(page) : [];

  let verification = verifyPageSignature({
    urlPath: page.urlPath,
    plane: page.plane,
    cohort: page.cohort,
    sensitiveEvent: page.sensitiveEvent,
    attribution: page.attribution,
    renderedHtml: adFreeHtml,
    sameOriginAssets,
    envelope: params.envelope,
    keyRegistry: params.keyRegistry,
    nowUtc: params.nowUtc,
    ...(params.killSwitch !== undefined ? { killSwitch: params.killSwitch } : {}),
    ...(params.expectedRevisionHash !== undefined ? { expectedRevisionHash: params.expectedRevisionHash } : {}),
  });
  if (verification.status === "verified" && missingPrerequisites.length > 0) {
    verification = {
      status: "rejected",
      reason: "added_value_incomplete",
      detail: `The page still needs ${missingPrerequisites.join("; ")}`,
    };
  }

  let html = adFreeHtml;
  let adSlotsEmitted = 0;
  if (verification.status === "verified") {
    if (!params.adBootRef) throw new Error(`Signed page ${page.urlPath} was compiled without an ad-boot reference`);
    const slots = params.slotPlan ?? STANDARD_PAGE_AD_SLOTS;
    html = insertAds(template, page, verification.artifact, slots, params.adBootRef);
    adSlotsEmitted = slots.length;
    if (hashOf(html) !== compositeHashSha256) {
      throw new Error(`FATAL R3.0 INVARIANT VIOLATION: ad emission altered bytes outside closed markers on ${page.urlPath}`);
    }
  }

  if (/ca-pub-/i.test(html)) {
    throw new Error(`T-35 FATAL: ca-pub- leaked into compiled HTML for ${page.urlPath}`);
  }

  const brotliBytes = zlib.brotliCompressSync(Buffer.from(html, "utf8")).byteLength;
  if (brotliBytes > MAX_PAGE_BROTLI_BYTES) {
    throw new Error(`T-20 violation: ${page.urlPath} is ${brotliBytes} bytes in Brotli, over ${MAX_PAGE_BROTLI_BYTES}`);
  }

  return {
    urlPath: page.urlPath,
    plane: page.plane,
    cohort: page.cohort,
    html,
    htmlSha256: computeRawSha256Hex(html),
    compositeHashSha256,
    brotliBytes,
    criticalCssBytes: Buffer.byteLength(INLINE_CRITICAL_CSS, "utf8"),
    verification,
    adSlotsEmitted,
    missingPrerequisites,
  };
}
