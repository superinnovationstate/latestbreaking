#!/usr/bin/env node
/**
 * Live T-53 check (SPEC_AMENDMENT A3.5 / SIG-09 / EDGE-03 / CRIT-01).
 *
 * Every live page must hash to its signed build, and every byte inside an ad marker must equal the closed
 * template rendered with this response's nonce. Every other file is checked too: scripts, calculator frames, feeds,
 * the sitemap, calendars and icons. A page that was taken down must answer 410, and nothing may still mention it.
 */
import fs from "node:fs";
import path from "node:path";
import type { BuildManifest, BuildManifestPageEntry } from "../packages/compiler/src/buildSite.ts";
import {
  findAdRegionMismatch,
  NUMERIC_AD_SLOT_ID_RE,
  RDP_ATTRIBUTE,
  STANDARD_PAGE_AD_SLOTS,
  type AdBootReference,
} from "../packages/contracts/src/adMarkup.ts";
import { computeR30CompositeHash, computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { passiveVerificationRegion } from "../edge/worker/src/markerTransform.ts";
import { runCli, UsageError } from "./lib/cli.ts";

const CSP_NONCE_RE = /'nonce-([A-Za-z0-9+/=]{22,24})'/;
const FORBIDDEN_CF_TRANSFORMS = [
  "email-decode.min.js",
  "rocket-loader.min.js",
  "static.cloudflareinsights.com/beacon.min.js",
  "data-cf-beacon",
];
/** "synthetic" is on the pre-registered bot list, so these probes never count as pageviews. */
export const MONITOR_USER_AGENT = "LatestBreaking-T53-Monitor/1.0 (synthetic)";
const FETCH_TIMEOUT_MS = 15_000;

export interface LiveT53VerificationInput {
  readonly entry: BuildManifestPageEntry;
  readonly boot: AdBootReference;
  readonly status: number;
  readonly headers: Headers;
  readonly html: string;
  /** The production publisher ID, or null when the environment must not carry one (staging, T-35). */
  readonly publisherId: string | null;
  /** The request sent Sec-GPC: 1. */
  readonly expectRdp: boolean;
}

export interface LiveT53VerificationResult {
  readonly errors: readonly string[];
  /** Safe states worth a look: a signed page that was served without ads. */
  readonly warnings: readonly string[];
  readonly servedWithAds: boolean;
}

export function verifyLiveProductionPage(input: LiveT53VerificationInput): LiveT53VerificationResult {
  const { entry, html, publisherId } = input;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (input.status !== 200) errors.push(`expected HTTP 200, got ${input.status}`);
  for (const forbidden of FORBIDDEN_CF_TRANSFORMS) {
    if (html.includes(forbidden)) errors.push(`EDGE-03: Cloudflare injected '${forbidden}'`);
  }
  if (html.includes("__LB_EDGE_")) errors.push("an unresolved __LB_EDGE_ placeholder was served");

  let computed;
  try {
    computed = computeR30CompositeHash({
      urlPath: entry.urlPath,
      plane: entry.plane,
      cohort: entry.cohort,
      renderedHtml: html,
      sameOriginAssets: entry.sameOriginAssets,
    });
  } catch (err) {
    errors.push(`SIG-04: broken ad marker: ${err instanceof Error ? err.message : String(err)}`);
    return { errors, warnings, servedWithAds: false };
  }
  // Neutral pages have two signed renderings that alternate by day (R3.13).
  const allowedHashes = [entry.compositeHashSha256, ...(entry.newsFirst ? [entry.newsFirst.compositeHashSha256] : [])];
  if (!allowedHashes.includes(computed.compositeHashSha256)) {
    errors.push(`R3.0 hash mismatch: live ${computed.compositeHashSha256}, expected ${allowedHashes.join(" or ")}`);
  }

  const verificationTags = computed.markers.filter((m) => m.slot === "adsense_verify");
  const expectedTags = publisherId ? [passiveVerificationRegion(publisherId)] : [];
  if (JSON.stringify(verificationTags.map((m) => m.regionHtml)) !== JSON.stringify(expectedTags)) {
    errors.push("the AdSense site-verification tag is missing, repeated or altered");
  }

  const regions = computed.markers.filter((m) => m.slot !== "adsense_verify");
  const csp = input.headers.get("Content-Security-Policy") ?? "";
  const maySell = publisherId !== null && entry.verificationStatus === "verified" && entry.adSlotsEmitted > 0;

  if (regions.length === 0) {
    if (!csp.includes("script-src 'none'")) errors.push(`an ad-free page must send script-src 'none', got: ${csp}`);
    if (!csp.includes("object-src 'none'") || !csp.includes("base-uri 'none'")) {
      errors.push(`an ad-free page must send object-src 'none' and base-uri 'none', got: ${csp}`);
    }
    if (/adsbygoogle|ad-boot\./.test(html)) errors.push("ad code outside an ad marker");
    if (maySell) warnings.push("signed page served without ads (kill-switch, manifest delay or a non-US probe)");
    return { errors, warnings, servedWithAds: false };
  }

  if (!maySell) errors.push("ads on a page that is not signed for ads");
  if (input.headers.get("ETag") !== null) errors.push("CRIT-01: ETag on a page with a nonce");
  if (input.headers.get("Last-Modified") !== null) errors.push("CRIT-01: Last-Modified on a page with a nonce");
  if (input.headers.get("Cache-Control") !== "private, no-cache, no-transform") {
    errors.push(`CRIT-01: Cache-Control is '${input.headers.get("Cache-Control") ?? ""}'`);
  }
  const nonce = CSP_NONCE_RE.exec(csp)?.[1];
  if (!nonce) {
    errors.push("the CSP of a page with ads has no nonce");
  } else {
    const requiredScriptSrc = `script-src 'nonce-${nonce}' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:`;
    if (!csp.includes(requiredScriptSrc) || !csp.includes("object-src 'none'") || !csp.includes("base-uri 'none'")) {
      errors.push(`the CSP of a page with ads drifted from strict AdSense policy, got: ${csp}`);
    }
  }
  if (nonce && publisherId && (entry.cohort === "utility" || entry.cohort === "news")) {
    const slotIds = new Map(regions.map((r) => [r.slot, /data-ad-slot="([^"]*)"/.exec(r.innerHtml)?.[1] ?? ""]));
    const mismatch = findAdRegionMismatch({
      regions,
      slotPlan: STANDARD_PAGE_AD_SLOTS,
      channel: entry.cohort === "news" ? "step0_news" : "step0_tools",
      boot: input.boot,
      valuesFor: (spec) => {
        const slotId = slotIds.get(spec.slotId) ?? "";
        if (!NUMERIC_AD_SLOT_ID_RE.test(slotId)) return null;
        return { client: publisherId, nonce, slotId, rdpAttr: input.expectRdp ? RDP_ATTRIBUTE : "" };
      },
    });
    if (mismatch) errors.push(`SIG-04: ${mismatch}`);
  }
  return { errors, warnings, servedWithAds: true };
}

/** Ad-free pages have to arrive compressed. On a page with ads, no-transform protects the exact bytes instead. */
export function compressionProblem(headers: Headers, servedWithAds: boolean): string | null {
  if (servedWithAds) return null;
  if (/\bno-transform\b/.test(headers.get("Cache-Control") ?? "")) return "EDGE-03: an ad-free page says no-transform, so it cannot be compressed";
  const encoding = headers.get("Content-Encoding") ?? "none";
  return /^(?:br|gzip|zstd)$/.test(encoding) ? null : `the page arrived uncompressed (Content-Encoding: ${encoding})`;
}

const CALC_FRAME_PATH_RE = /^\/tools\/calc\/([a-z0-9-]+)\/frame\.html$/;
const CALC_ASSET_PATH_RE = /^\/tools\/calc\/([a-z0-9-]+)\/[^/]+\.(?:js|css)$/;

/** C6 / A5 / F19: live calculator frames and assets must carry the exact sandbox CSP and opaque-origin headers. */
export function verifyLiveCalculatorHeaders(urlPath: string, origin: string, headers: Headers): readonly string[] {
  const cleanOrigin = origin.replace(/\/$/, "");
  const frameMatch = CALC_FRAME_PATH_RE.exec(urlPath);
  if (frameMatch) {
    const slug = frameMatch[1]!;
    const own = `${cleanOrigin}/tools/calc/${slug}/`;
    const expectedCsp = `sandbox allow-scripts; default-src 'none'; script-src ${own}; style-src ${own}; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${cleanOrigin}`;
    const errors: string[] = [];
    const csp = headers.get("Content-Security-Policy") ?? "";
    if (csp !== expectedCsp) errors.push(`CRIT-06: calculator frame CSP drifted: got '${csp}'`);
    if (headers.get("Cross-Origin-Resource-Policy") !== "same-origin") {
      errors.push(`CRIT-06: calculator frame CORP must be same-origin, got '${headers.get("Cross-Origin-Resource-Policy") ?? ""}'`);
    }
    if (headers.get("Referrer-Policy") !== "no-referrer") {
      errors.push(`CRIT-06: calculator frame Referrer-Policy must be no-referrer, got '${headers.get("Referrer-Policy") ?? ""}'`);
    }
    if (headers.get("Integrity-Policy") !== null) {
      errors.push("CRIT-06: calculator frame must omit Integrity-Policy");
    }
    if (!/\bno-transform\b/.test(headers.get("Cache-Control") ?? "")) {
      errors.push(`EDGE-03: calculator frame Cache-Control must include no-transform, got '${headers.get("Cache-Control") ?? ""}'`);
    }
    return errors;
  }

  if (CALC_ASSET_PATH_RE.test(urlPath)) {
    const errors: string[] = [];
    if (headers.get("Access-Control-Allow-Origin") !== "*") {
      errors.push(`CRIT-06: calculator asset ACAO must be '*', got '${headers.get("Access-Control-Allow-Origin") ?? ""}'`);
    }
    if (headers.get("Cross-Origin-Resource-Policy") !== "cross-origin") {
      errors.push(`CRIT-06: calculator asset CORP must be cross-origin, got '${headers.get("Cross-Origin-Resource-Policy") ?? ""}'`);
    }
    if (headers.get("Integrity-Policy") !== null) {
      errors.push("CRIT-06: calculator asset must omit Integrity-Policy");
    }
    if (headers.get("X-Content-Type-Options") !== "nosniff") {
      errors.push(`CRIT-06: calculator asset X-Content-Type-Options must be nosniff, got '${headers.get("X-Content-Type-Options") ?? ""}'`);
    }
    return errors;
  }

  return [];
}

/** The Worker writes ads.txt itself, from the publisher ID. */
const WORKER_FILES: ReadonlySet<string> = new Set(["/ads.txt"]);

/** Every file of a release that has fixed bytes, by address. */
export function liveFiles(manifest: Pick<BuildManifest, "files" | "calculatorFrames">): ReadonlyMap<string, string> {
  return new Map([
    ...manifest.files.filter((f) => !WORKER_FILES.has(f.path)).map((f) => [f.path, f.sha256] as const),
    ...Object.entries(manifest.calculatorFrames).map(([slug, sha256]) => [`/tools/calc/${slug}/frame.html`, sha256] as const),
  ]);
}

/**
 * After a takedown without a new build, or after a rollback past one, the Worker cuts the page out of lists, feeds and
 * the sitemap. Their bytes then differ from the build on purpose.
 */
export const isCutByTakedown = (manifest: Pick<BuildManifest, "pages" | "removedPaths">, urlPath: string): boolean =>
  manifest.pages.some((p) => manifest.removedPaths.includes(p.urlPath)) &&
  (/^\/(?:sitemap\.xml|feeds\/)/.test(urlPath) || manifest.pages.some((p) => p.urlPath === urlPath && p.cohort === "neutral"));

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const mentionsRemoved = (body: string, removedPaths: readonly string[]): readonly string[] =>
  removedPaths.filter((p) => new RegExp(`${escapeRe(p)}(?![a-z0-9-])`).test(body)).map((p) => `it still mentions ${p}, which was taken down`);

const USAGE = `Usage: LIVE_ORIGIN=https://latestbreaking.com ADSENSE_PUBLISHER_ID=<id> node scripts/verify-t53-live.ts

BUILD_MANIFEST_PATH must point at the manifest of the deployed release (default dist/build-manifest.json).`;

if (import.meta.main) {
  await runCli(USAGE, async () => {
    const origin = (process.env["LIVE_ORIGIN"] ?? "").replace(/\/$/, "");
    if (!origin) throw new UsageError("LIVE_ORIGIN is not set");
    const publisherId = process.env["ADSENSE_PUBLISHER_ID"] || null;
    const manifestPath = process.env["BUILD_MANIFEST_PATH"] ?? path.join("dist", "build-manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BuildManifest;
    const get = (urlPath: string, headers: Record<string, string> = {}): Promise<Response> =>
      fetch(`${origin}${urlPath}`, {
        headers: { "User-Agent": MONITOR_USER_AGENT, ...headers },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

    let failed = 0;
    const report = (name: string, errors: readonly string[], warnings: readonly string[] = []): void => {
      if (errors.length > 0) failed++;
      console.log(`[${errors.length > 0 ? "FAIL" : warnings.length > 0 ? "WARN" : "PASS"}] ${name}`);
      for (const line of [...errors, ...warnings]) console.log(`  - ${line}`);
    };
    const attempt = async (name: string, run: () => Promise<void>): Promise<void> => {
      try {
        await run();
      } catch (err) {
        report(name, [err instanceof Error ? err.message : String(err)]);
      }
    };

    for (const urlPath of manifest.removedPaths) {
      await attempt(urlPath, async () => {
        const { status } = await get(urlPath);
        report(`${urlPath} (taken down)`, status === 410 ? [] : [`expected HTTP 410, got ${status}`]);
      });
    }

    const pages = manifest.pages.filter((p) => !manifest.removedPaths.includes(p.urlPath));
    for (const entry of pages) {
      await attempt(entry.urlPath, async () => {
        const res = await get(entry.urlPath, {
          "If-None-Match": '"t53-zero-304-probe"',
          "If-Modified-Since": "Wed, 21 Oct 2099 07:28:00 GMT",
          "Sec-GPC": "1",
          "Accept-Encoding": "br, gzip",
        });
        const html = await res.text();
        const result = verifyLiveProductionPage({
          entry,
          boot: { publicPath: manifest.adBootPath, sriSha384: manifest.adBootSriSha384 },
          status: res.status,
          headers: res.headers,
          html,
          publisherId,
          expectRdp: true,
        });
        const uncompressed = compressionProblem(res.headers, result.servedWithAds);
        const isCut = (error: string): boolean => error.startsWith("R3.0 hash mismatch") && isCutByTakedown(manifest, entry.urlPath);
        report(
          entry.urlPath,
          [...result.errors.filter((e) => !isCut(e)), ...(uncompressed === null ? [] : [uncompressed]), ...mentionsRemoved(html, manifest.removedPaths)],
          [...result.warnings, ...result.errors.filter(isCut)],
        );
      });
    }

    const files = liveFiles(manifest);
    for (const [urlPath, sha256] of files) {
      await attempt(urlPath, async () => {
        const frameMatch = CALC_FRAME_PATH_RE.exec(urlPath);
        if (frameMatch && (manifest.removedPaths.includes(`/tools/${frameMatch[1]!}`) || manifest.removedPaths.includes(urlPath))) {
          const { status } = await get(urlPath);
          report(`${urlPath} (taken down)`, status === 410 ? [] : [`expected HTTP 410, got ${status}`]);
          return;
        }
        const res = await get(urlPath);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const live = computeRawSha256Hex(bytes);
        const differs = res.status === 200 && live === sha256 ? [] : [`HTTP ${res.status}, SHA-256 ${live}, expected ${sha256}`];
        const headerErrors = res.status === 200 ? verifyLiveCalculatorHeaders(urlPath, origin, res.headers) : [];
        const isCut = res.status === 200 && isCutByTakedown(manifest, urlPath);
        report(
          urlPath,
          [
            ...(isCut ? [] : differs),
            ...headerErrors,
            ...(/\.(?:xml|atom)$/.test(urlPath) ? mentionsRemoved(new TextDecoder().decode(bytes), manifest.removedPaths) : []),
          ],
          isCut ? differs : [],
        );
      });
    }

    if (failed > 0) throw new Error(`T-53 live check failed on ${failed} of ${manifest.pages.length + files.size} addresses`);
    console.log(`T-53 live check passed on ${pages.length} pages, ${files.size} files and ${manifest.removedPaths.length} takedowns`);
  });
}
