/**
 * LatestBreaking Cloudflare Worker (Stage 2).
 *
 *   - Every file comes from R2, from the one release that current.json names (NEWSROOM D4). There are no Static Assets,
 *     so none can hold HTML (A2). Query strings never reach an R2 key (EDGE-05).
 *   - Ads are stamped only when every one of these holds: US visitor, valid publisher ID, the path is not
 *     killed, and the signed manifest lists the page as `signed_ads` with the SHA-256 of these exact bytes.
 *   - Everyone else gets ad-free HTML with `script-src 'none'`, normal ETag/304 handling and no
 *     `no-transform`, so Cloudflare can compress it. Pages with ads and calculator frames keep `no-transform`.
 *   - Monetized HTML carries a per-request nonce, so it is always 200 with no validator (CRIT-01).
 *   - Takedowns return 410. If the takedown list cannot be trusted, HTML returns 503 instead (DATA-05).
 */
import type { EdgeManifestPage, EdgeManifestPayload } from "../../../packages/contracts/src/controlPlane.ts";
import {
  cohortForPath,
  cohortOrderForDay,
  dayInAdsenseTzOf,
  NEWS_FIRST_KEY_PREFIX,
} from "../../../packages/contracts/src/cohortPath.ts";
import {
  applyBaseSecurityHeaders,
  buildAdFreeCsp,
  buildCalculatorFrameHeaders,
  buildMonetizedUsCsp,
  generateCspNonce,
  VALID_PUBLISHER_ID_RE,
} from "./headers.ts";
import { loadEdgeManifest, loadKillSheet, loadTombstones } from "./killSwitch.ts";
import { buildPvLogRecord, pageviewDataPoint } from "./logpush.ts";
import { injectPassiveVerificationMarker, stampMonetizedAdMarkers, stripAllAdMarkers } from "./markerTransform.ts";
import { handlePrivacyRdpPost, isRdpRequested } from "./privacy.ts";
import { contentTypeOf, isImmutableFile, MOVED_PATHS, type ReleasePointer } from "../../../packages/contracts/src/releasePointer.ts";
import { getFile, getHtml, headHtml, loadPointer } from "./release.ts";
import { mentionsAny, withoutRemovedPages } from "./removed.ts";
import type { CacheLike, ExecutionContextLike, WorkerEnv, WorkerRequest } from "./types.ts";

const CALC_FRAME_RE = /^\/tools\/calc\/([a-z0-9]+(?:-[a-z0-9]+)*)\/frame\.html$/;
const FILE_RE = /\.(?:js|css|ics|xml|atom|txt|svg|png|ico)$/;
/** Object names that exist in R2 but are not public URLs. */
const NON_PUBLIC_PATH_RE = /^\/_|(?:^|\/)index$|^\/tools\/calc\//;

export function urlPathToR2HtmlKey(pathname: string): string {
  if (pathname === "/") return "index.html";
  if (pathname.endsWith("/")) return `${pathname.slice(1)}index.html`;
  return `${pathname.slice(1)}.html`;
}

/** EDGE-05: the reader's query string and fragment never take part in the cache key. Used for ad-free HTML only. */
export function buildCanonicalCacheKey(requestUrl: string, canonicalOrigin: string, version: string, newsFirst = false): Request {
  const { pathname } = new URL(requestUrl);
  return new Request(`${canonicalOrigin.replace(/\/$/, "")}${pathname}?version=${version}${newsFirst ? "&order=news_first" : ""}`, { method: "GET" });
}

/**
 * Other spellings of an address that has no page: /tools for /tools/, /about/ or /About.html for /about.
 * The caller redirects only to a spelling that has a page, so a redirect always ends after one step.
 */
export function otherSpellings(pathname: string): readonly string[] {
  const plain = pathname
    .toLowerCase()
    .replace(/\/{2,}/g, "/")
    .replace(/\/(?:index\.html)?$|\.html$/, "");
  return [plain, `${plain}/`].filter((p) => p !== "" && p !== pathname && !NON_PUBLIC_PATH_RE.test(p));
}

/** RFC 9110 weak comparison. Cloudflare marks the tag as weak when it compresses the page. */
export function matchesEtag(ifNoneMatch: string | null, etag: string): boolean {
  const opaque = (tag: string): string => tag.trim().replace(/^W\//, "");
  const expected = opaque(etag);
  if (ifNoneMatch === null || expected === "") return false;
  return ifNoneMatch.split(",").some((tag) => {
    const trimmed = tag.trim();
    return trimmed !== "" && (trimmed === "*" || opaque(tag) === expected);
  });
}

async function sha256Hex(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseSlotMap(raw: string | undefined): Readonly<Record<string, string>> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

function normalizeCountry(cfCountry: string | undefined): string {
  const upper = (cfCountry ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(upper) ? upper : "XX";
}

/** Structured log line for a refused monetization or an integrity failure (SIG-06 / OPS-03). */
function logSecurityEvent(env: WorkerEnv, event: { readonly kind: string; readonly path: string; readonly reason: string }): void {
  const line = JSON.stringify({ event: "lb_security", ts_utc: new Date().toISOString(), ...event });
  if (env.LOG_SINK) env.LOG_SINK(line);
  else console.warn(line);
}

function buildAdsTxtResponse(publisherId: string | undefined): Response {
  const headers = new Headers();
  headers.set("Content-Type", "text/plain; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=3600");
  applyBaseSecurityHeaders(headers);
  const body =
    publisherId && VALID_PUBLISHER_ID_RE.test(publisherId)
      ? `google.com, ${publisherId.replace(/^ca-/, "")}, DIRECT, f08c47fec0942fa0\n`
      : "# LatestBreaking ads.txt (staging / pre-AdSense placeholder — publisher ID intentionally absent per T-35)\n";
  return new Response(body, { status: 200, headers });
}

const MESSAGE_CSS =
  "body{margin:0;background:#faf9f6;color:#14181f;font:16px/1.62 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}" +
  "main{max-width:640px;margin:0 auto;padding:32px 16px}h1{font:700 1.9rem/1.2 Georgia,'Times New Roman',serif}" +
  "a{display:inline-block;padding:4px 0;color:#163a5f}";

function buildMessagePage(status: 404 | 410 | 503, title: string, message: string, cacheControl: string): Response {
  const headers = new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", buildAdFreeCsp());
  headers.set("Cache-Control", cacheControl);
  if (status === 503) headers.set("Retry-After", "60");
  applyBaseSecurityHeaders(headers);
  return new Response(
    [
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`,
      `<title>${title} | LatestBreaking</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><style>${MESSAGE_CSS}</style></head>`,
      `<body><main><p><a href="/">LatestBreaking</a></p><h1>${title}</h1><p>${message}</p><p><a href="/">Go to the home page</a></p></main></body></html>`,
    ].join(""),
    { status, headers },
  );
}

const notFound = (): Response =>
  buildMessagePage(404, "Page Not Found", "The requested page does not exist on LatestBreaking.", "public, max-age=60");

/** HEAD gets the same status and headers with no body. */
function withoutBodyForHead(request: Request, response: Response): Response {
  return request.method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
}

async function serveCalculatorFrame(env: WorkerEnv, pointer: ReleasePointer, slug: string, origin: string, nowMs: number): Promise<Response> {
  const removed = await removedPages(env, pointer, nowMs);
  if (isUnknown(removed)) {
    logSecurityEvent(env, { kind: "tombstones_unavailable", path: `/tools/calc/${slug}/frame.html`, reason: removed.unknown });
    return unavailable("Please try again in a minute.");
  }
  if (removed.includes(`/tools/${slug}`) || removed.includes(`/tools/calc/${slug}/frame.html`)) {
    return buildMessagePage(410, "Page Removed", "This page has been permanently removed.", "public, max-age=300");
  }
  const object = await getHtml(env, pointer, `tools/calc/${slug}/frame.html`);
  if (!object) return notFound();
  const bytes = await object.arrayBuffer();
  // The frame is part of the page's signed hash (R3.0). Any recent signed manifest may list it, because a
  // new manifest can wait out its 10-minute delay while its frames are already uploaded.
  const manifest = await loadEdgeManifest(env, nowMs);
  const signed = manifest.kind === "in_force" ? manifest.signedPayloads : [];
  const hash = await sha256Hex(bytes);
  if (signed.length > 0 && !signed.some((m) => m.calculatorFrames[slug] === hash)) {
    logSecurityEvent(env, { kind: "calculator_frame_hash_mismatch", path: `/tools/calc/${slug}/frame.html`, reason: "bytes differ from the signed manifest" });
    return buildMessagePage(503, "Temporarily Unavailable", "This calculator is being updated. Please try again in a minute.", "no-store");
  }
  return new Response(bytes, { status: 200, headers: buildCalculatorFrameHeaders(slug, origin) });
}

/** The visitor, the page's section and the account allow ads. The kill-switch and the manifest can still refuse them. */
function mayCarryAds(env: WorkerEnv, pathname: string, country: string): boolean {
  return country === "US" && VALID_PUBLISHER_ID_RE.test(env.ADSENSE_PUBLISHER_ID ?? "") && cohortForPath(pathname) !== "neutral";
}

type MonetizationDecision =
  | { readonly kind: "monetize"; readonly publisherId: string; readonly page: EdgeManifestPage; readonly manifest: EdgeManifestPayload }
  | { readonly kind: "ad_free" }
  | { readonly kind: "refused"; readonly reason: string };

/** R3.0 at the edge. Anything short of a full match is ad-free. */
async function decideMonetization(
  env: WorkerEnv,
  pathname: string,
  country: string,
  htmlBytes: ArrayBuffer,
  nowMs: number,
): Promise<MonetizationDecision> {
  const publisherId = env.ADSENSE_PUBLISHER_ID;
  if (!publisherId || !mayCarryAds(env, pathname, country)) return { kind: "ad_free" };

  const [kill, manifest] = await Promise.all([loadKillSheet(env, nowMs), loadEdgeManifest(env, nowMs)]);
  if (kill.globalKilled || kill.killedPaths.includes(pathname)) return { kind: "ad_free" };
  if (manifest.kind === "unavailable") return { kind: "refused", reason: `edge manifest unavailable: ${manifest.reason}` };
  const page = Object.hasOwn(manifest.payload.pages, pathname) ? manifest.payload.pages[pathname] : undefined;
  if (!page || page.monetization !== "signed_ads") return { kind: "ad_free" };
  if (page.htmlSha256 !== (await sha256Hex(htmlBytes))) {
    return { kind: "refused", reason: "HTML bytes differ from the signed manifest" };
  }
  return { kind: "monetize", publisherId, page, manifest: manifest.payload };
}

export async function handleWorkerFetch(request: WorkerRequest, env: WorkerEnv, ctx?: ExecutionContextLike): Promise<Response> {
  const response = await respond(request, env, ctx);
  if (env.ENVIRONMENT !== "staging") return response;
  // Staging is a full copy of the site, and search engines must not list it.
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: response.status, headers });
}

async function respond(request: WorkerRequest, env: WorkerEnv, ctx: ExecutionContextLike | undefined): Promise<Response> {
  const url = new URL(request.url);
  const canonicalOrigin = (env.CANONICAL_ORIGIN ?? "https://latestbreaking.com").replace(/\/$/, "");
  const canonicalHost = new URL(canonicalOrigin).hostname;

  if (url.hostname === `www.${canonicalHost}` || (url.protocol === "http:" && url.hostname === canonicalHost)) {
    const headers = new Headers({ Location: `${canonicalOrigin}${url.pathname}`, "Cache-Control": "public, max-age=86400" });
    applyBaseSecurityHeaders(headers);
    return new Response(null, { status: 301, headers });
  }

  if (url.pathname === "/privacy/rdp") return handlePrivacyRdpPost(request, canonicalOrigin);

  if (request.method !== "GET" && request.method !== "HEAD") {
    const headers = new Headers({ Allow: "GET, HEAD" });
    applyBaseSecurityHeaders(headers);
    return new Response("Method Not Allowed", { status: 405, headers });
  }

  if (url.pathname === "/ads.txt") return withoutBodyForHead(request, buildAdsTxtResponse(env.ADSENSE_PUBLISHER_ID));

  const nowMs = Date.now();
  const pointer = await loadPointer(env, nowMs);
  if (pointer === null) {
    logSecurityEvent(env, { kind: "release_unavailable", path: url.pathname, reason: "no release pointer could be read" });
    return withoutBodyForHead(request, unavailable("Please try again in a minute."));
  }
  const calcMatch = CALC_FRAME_RE.exec(url.pathname);
  if (calcMatch) {
    return withoutBodyForHead(request, await serveCalculatorFrame(env, pointer, calcMatch[1]!, canonicalOrigin, nowMs));
  }

  if (FILE_RE.test(url.pathname)) return withoutBodyForHead(request, await serveFile(request, env, pointer, url.pathname, nowMs));

  return servePage(request, env, ctx, { pathname: url.pathname, canonicalOrigin, canonicalHost, nowMs, pointer });
}

const unavailable = (message: string): Response => buildMessagePage(503, "Temporarily Unavailable", message, "no-store");

/** Every page that may not be shown: the signed takedowns and the ones the release pointer carries. Null when unknown. */
async function removedPages(env: WorkerEnv, pointer: ReleasePointer, nowMs: number): Promise<readonly string[] | { readonly unknown: string }> {
  const takedowns = await loadTombstones(env, nowMs);
  return takedowns.kind === "unavailable" ? { unknown: takedowns.reason } : [...new Set([...Object.keys(takedowns.payload.tombstones), ...pointer.removedPaths])];
}
const isUnknown = (removed: readonly string[] | { readonly unknown: string }): removed is { readonly unknown: string } => "unknown" in removed;

/** Scripts, styles, icons, calendars, feeds and the sitemap. */
async function serveFile(request: WorkerRequest, env: WorkerEnv, pointer: ReleasePointer, pathname: string, nowMs: number): Promise<Response> {
  const type = contentTypeOf(pathname);
  const object = type === null ? null : await getFile(env, pointer, pathname);
  if (type === null || !object) return notFound();
  const headers = new Headers({ "Content-Type": type });
  applyBaseSecurityHeaders(headers);
  const bytes = await object.arrayBuffer();
  if (isImmutableFile(pathname)) {
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return new Response(bytes, { status: 200, headers });
  }
  let body: ArrayBuffer | string = bytes;
  if (/\.(?:xml|atom)$/.test(pathname)) {
    const removed = await removedPages(env, pointer, nowMs);
    // A feed that might still hold a removed page is worse than no feed for a minute (DATA-05).
    if (isUnknown(removed)) return unavailable("Please try again in a minute.");
    const text = new TextDecoder().decode(bytes);
    if (mentionsAny(text, removed)) body = withoutRemovedPages(text, removed);
  }
  headers.set("Cache-Control", "public, max-age=300");
  headers.set("ETag", `"${(await sha256Hex(typeof body === "string" ? new TextEncoder().encode(body) : body)).slice(0, 32)}"`);
  if (matchesEtag(request.headers.get("If-None-Match"), headers.get("ETag") ?? "")) return new Response(null, { status: 304, headers });
  return new Response(body, { status: 200, headers });
}

async function servePage(
  request: WorkerRequest,
  env: WorkerEnv,
  ctx: ExecutionContextLike | undefined,
  route: { readonly pathname: string; readonly canonicalOrigin: string; readonly canonicalHost: string; readonly nowMs: number; readonly pointer: ReleasePointer },
): Promise<Response> {
  const { pathname, canonicalOrigin, canonicalHost, nowMs, pointer } = route;
  const country = normalizeCountry(request.cf?.country);
  const now = new Date(nowMs);
  const logPageview = (status: number, adsServed = false, rdpApplied = false): void => {
    const pageview = { request, canonicalHost, pathname, country, status, adsServed, rdpApplied, now };
    const record = buildPvLogRecord(pageview);
    const point = pageviewDataPoint(pageview, record);
    if (point) env.PAGEVIEWS?.writeDataPoint(point);
    const line = JSON.stringify(record);
    if (env.LOG_SINK) env.LOG_SINK(line);
    else console.log(line);
  };

  if (NON_PUBLIC_PATH_RE.test(pathname)) return withoutBodyForHead(request, notFound());

  const removed = await removedPages(env, pointer, nowMs);
  if (isUnknown(removed)) {
    logSecurityEvent(env, { kind: "tombstones_unavailable", path: pathname, reason: removed.unknown });
    logPageview(503);
    return withoutBodyForHead(request, unavailable("Please try again in a minute."));
  }
  if (removed.includes(pathname)) {
    logPageview(410);
    return withoutBodyForHead(
      request,
      buildMessagePage(410, "Page Removed", "This page has been permanently removed.", "public, max-age=300"),
    );
  }

  const redirectTo = (target: string): Response => {
    const headers = new Headers({ Location: `${canonicalOrigin}${target}`, "Cache-Control": "public, max-age=3600" });
    applyBaseSecurityHeaders(headers);
    return new Response(null, { status: 301, headers });
  };
  const moved = Object.hasOwn(MOVED_PATHS, pathname) ? MOVED_PATHS[pathname] : undefined;
  if (moved !== undefined) return redirectTo(moved);

  // R3.13: neutral pages alternate the cohort order by AdSense-time-zone day.
  const newsFirst = cohortForPath(pathname) === "neutral" && cohortOrderForDay(dayInAdsenseTzOf(now)) === "news_first";
  // A copy belongs to one release and one list of removed pages. After a switch, a rollback or a takedown it has
  // another name, so an old copy cannot come back.
  const version = removed.length === 0 ? pointer.releaseId : `${pointer.releaseId}-${(await sha256Hex(new TextEncoder().encode(removed.toSorted().join("\n")))).slice(0, 16)}`;
  const cacheKey = buildCanonicalCacheKey(request.url, canonicalOrigin, version, newsFirst);
  /** Ad-free HTML, from the edge cache or fresh. Each visitor gets their own status, country and log line. */
  const sendAdFree = (page: Response): Response => {
    const headers = new Headers(page.headers);
    headers.set("Server-Timing", `geo;desc="${country}"`);
    const status = matchesEtag(request.headers.get("If-None-Match"), headers.get("ETag") ?? "") ? 304 : 200;
    logPageview(status);
    return new Response(status === 304 || request.method === "HEAD" ? null : page.body, { status, headers });
  };
  // A visitor who may see ads needs the stored bytes, because the manifest vouches for their hash.
  const cached = mayCarryAds(env, pathname, country) ? undefined : await env.EDGE_CACHE?.match(cacheKey);
  if (cached) return sendAdFree(cached);

  const key = urlPathToR2HtmlKey(pathname);
  const object = await getHtml(env, pointer, newsFirst ? `${NEWS_FIRST_KEY_PREFIX}${key}` : key);
  if (!object) {
    for (const other of otherSpellings(pathname)) {
      if (!removed.includes(other) && !(await headHtml(env, pointer, urlPathToR2HtmlKey(other)))) continue;
      return redirectTo(other);
    }
    return withoutBodyForHead(request, notFound());
  }
  const bytes = await object.arrayBuffer();
  const storedHtml = new TextDecoder().decode(bytes);

  // Signed bytes are never edited. A page that lists a removed one is cut and served without ads.
  const listsRemoved = mentionsAny(storedHtml, removed);
  const decision: MonetizationDecision = listsRemoved ? { kind: "ad_free" } : await decideMonetization(env, pathname, country, bytes, nowMs);
  if (decision.kind === "refused") {
    logSecurityEvent(env, { kind: "ads_refused", path: pathname, reason: decision.reason });
  }
  if (decision.kind === "monetize") {
    const nonce = generateCspNonce();
    const rdpApplied = isRdpRequested(request);
    const stamped = stampMonetizedAdMarkers(storedHtml, {
      publisherId: decision.publisherId,
      cspNonce: nonce,
      restrictDataProcessing: rdpApplied,
      slotIdMap: parseSlotMap(env.AD_SLOT_MAP_JSON),
      channel: decision.page.cohort === "news" ? "step0_news" : "step0_tools",
      boot: { publicPath: decision.manifest.adBootPath, sriSha384: decision.manifest.adBootSriSha384 },
    });
    if (stamped.kind === "stamped") {
      // CRIT-01: no validators, never 304, so a cached body can never meet a different nonce.
      const headers = new Headers();
      headers.set("Content-Type", "text/html; charset=utf-8");
      headers.set("Content-Security-Policy", buildMonetizedUsCsp(nonce));
      headers.set("Cache-Control", "private, no-cache, no-transform");
      headers.set("Vary", "Sec-GPC, Cookie");
      headers.set("Server-Timing", `geo;desc="US"`);
      applyBaseSecurityHeaders(headers);
      logPageview(200, true, rdpApplied);
      const html = injectPassiveVerificationMarker(stamped.html, decision.publisherId);
      return new Response(request.method === "HEAD" ? null : html, { status: 200, headers });
    }
    logSecurityEvent(env, { kind: "ads_refused", path: pathname, reason: stamped.reason });
  }

  const strippedHtml = stripAllAdMarkers(listsRemoved ? withoutRemovedPages(storedHtml, removed) : storedHtml);
  if (strippedHtml === null) {
    logSecurityEvent(env, { kind: "malformed_ad_markers", path: pathname, reason: "stored HTML cannot be stripped safely" });
    logPageview(503);
    return withoutBodyForHead(
      request,
      unavailable("This page is being updated. Please try again in a minute."),
    );
  }
  const html = injectPassiveVerificationMarker(strippedHtml, env.ADSENSE_PUBLISHER_ID);
  const headers = new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", buildAdFreeCsp());
  headers.set("Cache-Control", "public, max-age=60");
  headers.set("ETag", `"${(await sha256Hex(new TextEncoder().encode(html))).slice(0, 32)}"`);
  applyBaseSecurityHeaders(headers);
  const page = new Response(html, { status: 200, headers });
  if (env.EDGE_CACHE) {
    const stored = env.EDGE_CACHE.put(cacheKey, page.clone());
    if (ctx) ctx.waitUntil(stored);
    else await stored;
  }
  return sendAdFree(page);
}

/** Cloudflare's shared cache for this location. The standard library types do not know it. */
const cloudflareCache = (): CacheLike => (globalThis as unknown as { readonly caches: { readonly default: CacheLike } }).caches.default;

export default {
  fetch: (request: WorkerRequest, env: WorkerEnv, ctx: ExecutionContextLike): Promise<Response> =>
    handleWorkerFetch(request, { ...env, EDGE_CACHE: env.EDGE_CACHE ?? cloudflareCache() }, ctx),
};
