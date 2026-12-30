/**
 * Full Site Static Press Builder (`packages/compiler`)
 *
 * Outputs clean separation mandated by SPEC_AMENDMENT A2:
 *   - `dist/html/`   -> pages and calculator frames, which the Worker serves with its own headers
 *   - `dist/assets/` -> every other file (content-hashed .js/.css, robots.txt, sitemap.xml, ads.txt, Atom feeds, 2027 .ics calendars; ZERO .html files!)
 *   - `dist/build-manifest.json` -> Authoritative R3.0 composite hash & asset dependency manifest
 */
import fs from "node:fs";
import path from "node:path";
import {
  buildAdBootAsset,
  buildCalculatorBundle,
  writeCalculatorArtifacts,
  type BuiltAdBootArtifact,
} from "../../calculators/src/build.ts";
import {
  FEED_PATHS,
  INDEXNOW_KEY_RE,
  NEWS_FIRST_KEY_PREFIX,
  parseUtcTimestamp,
  type AssetHashEntry,
  type PageSignatureEnvelope,
  type PageSourceDocument,
  type UtcTimestamp,
} from "../../contracts/src/index.ts";
import { computeRawSha256Hex } from "../../signing/canonical.ts";
import type { KillSwitchSnapshot, VerifiedKeyRegistry } from "../../signing/src/index.ts";
import { getAllStep0Pages } from "./content/wave1Catalog.ts";
import { generateIcsCalendar, RELEASE_CALENDARS_2027 } from "./releaseCalendar.ts";
import { compilePage, type CompiledPageResult } from "./renderer.ts";
import {
  generateAdsTxtPlaceholder,
  generateAtomFeed,
  generateRobotsTxt,
  generateSitemapXml,
} from "./siteArtifacts.ts";

/** The icons and the picture that shared links show. */
const STATIC_DIR = path.join(import.meta.dirname, "..", "static");

export interface BuildSiteOptions {
  readonly repoRoot: string;
  readonly outDir?: string;
  readonly pages?: readonly PageSourceDocument[];
  readonly signaturesByUrlPath?: ReadonlyMap<string, PageSignatureEnvelope>;
  readonly keyRegistry?: VerifiedKeyRegistry | null;
  readonly killSwitch?: KillSwitchSnapshot;
  readonly nowUtc?: UtcTimestamp;
  /** Public IndexNow verification token. When set, `/{key}.txt` is emitted. */
  readonly indexNowKey?: string;
  readonly removedPaths?: readonly string[];
  /** The commit of main whose code built this. */
  readonly commit?: string;
}

export interface BuildManifestPageEntry {
  readonly urlPath: string;
  readonly htmlObjectKey: string;
  readonly plane: PageSourceDocument["plane"];
  readonly cohort: PageSourceDocument["cohort"];
  readonly compositeHashSha256: string;
  /** SHA-256 of the exact HTML bytes stored in R2. */
  readonly htmlSha256: string;
  readonly verificationStatus: "verified" | "rejected";
  readonly rejectionReason: string | null;
  readonly adSlotsEmitted: number;
  readonly brotliBytes: number;
  readonly sameOriginAssets: readonly AssetHashEntry[];
  /** What the editor must still supply before this page can be signed (R3.13). */
  readonly missingPrerequisites: readonly string[];
  /** Neutral pages also ship a news-first rendering, which the edge serves on alternate days (R3.13). */
  readonly newsFirst: { readonly htmlObjectKey: string; readonly htmlSha256: string; readonly compositeHashSha256: string } | null;
}

export interface BuildManifest {
  readonly schemaVersion: 2;
  readonly builtAtUtc: UtcTimestamp;
  readonly commit: string | null;
  readonly adBootPath: string;
  readonly adBootSha256: string;
  readonly adBootSriSha384: string;
  readonly pages: readonly BuildManifestPageEntry[];
  /** SHA-256 of each calculator frame document, keyed by slug. */
  readonly calculatorFrames: Readonly<Record<string, string>>;
  /** Pages taken down (content/takedowns.json). They answer 410, and nothing in this build mentions them. */
  readonly removedPaths: readonly string[];
  /** Every file under `dist/assets`, with the cohort it belongs to (T-61). */
  readonly files: readonly { readonly path: string; readonly cohort: PageSourceDocument["cohort"]; readonly sha256: string }[];
}

export interface BuildSiteResult {
  readonly outDir: string;
  readonly htmlDir: string;
  readonly assetsDir: string;
  readonly adBoot: BuiltAdBootArtifact;
  readonly compiledPages: readonly CompiledPageResult[];
  readonly manifest: BuildManifest;
}

/** Only cohort pages use calculator files and feeds. Everything else serves the whole site. */
function cohortOfFile(urlPath: string): PageSourceDocument["cohort"] {
  if (urlPath.startsWith("/tools/calc/") || urlPath === "/feeds/tools.atom") return "utility";
  return urlPath === "/feeds/news.atom" ? "news" : "neutral";
}

function listAssets(assetsDir: string): BuildManifest["files"] {
  return fs
    .readdirSync(assetsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      const urlPath = `/${path.relative(assetsDir, file).replaceAll(path.sep, "/")}`;
      return { path: urlPath, cohort: cohortOfFile(urlPath), sha256: computeRawSha256Hex(fs.readFileSync(file)) };
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

export function urlPathToHtmlObjectKey(urlPath: string): string {
  if (urlPath === "/") return "index.html";
  if (urlPath.endsWith("/")) return `${urlPath.slice(1)}index.html`;
  return `${urlPath.slice(1)}.html`;
}

export async function buildSite(options: BuildSiteOptions): Promise<BuildSiteResult> {
  const outDir = options.outDir ?? path.join(options.repoRoot, "dist");
  const htmlDir = path.join(outDir, "html");
  const assetsDir = path.join(outDir, "assets");
  const nowUtc = options.nowUtc ?? parseUtcTimestamp(new Date().toISOString());

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(htmlDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  // 1. Build < 2 KB ad-boot asset (referenced ONLY inside Marker 1 of verified pages)
  const adBoot = await buildAdBootAsset(options.repoRoot);
  const adBootDisk = path.join(assetsDir, adBoot.publicPath.replace(/^\//, ""));
  fs.mkdirSync(path.dirname(adBootDisk), { recursive: true });
  fs.writeFileSync(adBootDisk, adBoot.jsBytes);

  // 2. Build all sandboxed calculators referenced by pages
  const pages = options.pages ?? getAllStep0Pages();
  const calcAssetsBySlug = new Map<string, readonly AssetHashEntry[]>();
  const calculatorFrames: Record<string, string> = {};

  for (const page of pages) {
    if (page.calculator && !calcAssetsBySlug.has(page.calculator.slug)) {
      const builtCalc = await buildCalculatorBundle(
        options.repoRoot,
        page.calculator.slug,
        page.calculator.title,
      );
      writeCalculatorArtifacts(htmlDir, assetsDir, builtCalc);
      calcAssetsBySlug.set(page.calculator.slug, builtCalc.assetHashes);
      calculatorFrames[page.calculator.slug] = computeRawSha256Hex(builtCalc.frameHtml);
    }
  }

  // 3. Compile every page through THE single zero-runtime Static Press
  const compiledPages: CompiledPageResult[] = [];
  const manifestPages: BuildManifestPageEntry[] = [];

  for (const page of pages) {
    const sameOriginAssets: AssetHashEntry[] = page.calculator
      ? [...(calcAssetsBySlug.get(page.calculator.slug) ?? [])]
      : [];

    const compile = (cohortOrder: "utility_first" | "news_first"): CompiledPageResult =>
      compilePage({
        page,
        sameOriginAssets,
        envelope: options.signaturesByUrlPath?.get(page.urlPath) ?? null,
        keyRegistry: options.keyRegistry ?? null,
        nowUtc,
        adBootRef: { publicPath: adBoot.publicPath, sriSha384: adBoot.sriSha384 },
        cohortOrder,
        ...(options.killSwitch !== undefined ? { killSwitch: options.killSwitch } : {}),
      });
    const writeHtml = (objectKey: string, html: string): void => {
      const file = path.join(htmlDir, objectKey);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, html, "utf8");
    };

    const compiled = compile("utility_first");
    const objectKey = urlPathToHtmlObjectKey(page.urlPath);
    writeHtml(objectKey, compiled.html);

    let newsFirst: BuildManifestPageEntry["newsFirst"] = null;
    if (page.cohort === "neutral") {
      const alternate = compile("news_first");
      const alternateKey = `${NEWS_FIRST_KEY_PREFIX}${objectKey}`;
      writeHtml(alternateKey, alternate.html);
      newsFirst = {
        htmlObjectKey: alternateKey,
        htmlSha256: alternate.htmlSha256,
        compositeHashSha256: alternate.compositeHashSha256,
      };
    }

    compiledPages.push(compiled);
    manifestPages.push({
      urlPath: page.urlPath,
      htmlObjectKey: objectKey,
      plane: page.plane,
      cohort: page.cohort,
      compositeHashSha256: compiled.compositeHashSha256,
      htmlSha256: compiled.htmlSha256,
      verificationStatus: compiled.verification.status,
      rejectionReason: compiled.verification.status === "rejected" ? compiled.verification.reason : null,
      adSlotsEmitted: compiled.adSlotsEmitted,
      brotliBytes: compiled.brotliBytes,
      sameOriginAssets,
      missingPrerequisites: compiled.missingPrerequisites,
      newsFirst,
    });
  }

  // 4. Emit static non-HTML assets (robots.txt, sitemap.xml, ads.txt, Atom feeds, 2027 .ics calendars)
  const writeAsset = (relPath: string, content: string): void => {
    const full = path.join(assetsDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };

  writeAsset("robots.txt", generateRobotsTxt());
  writeAsset("sitemap.xml", generateSitemapXml(pages));
  writeAsset("ads.txt", generateAdsTxtPlaceholder());
  for (const [feed, title, plane] of [
    ["news", "LatestBreaking: Federal Releases", "editorial_dispatch"],
    ["tools", "LatestBreaking: Calculators & Tables", "utility_reference"],
  ] as const) {
    const entries = pages.filter((p) => p.plane === plane);
    if (entries.length > 0) writeAsset(FEED_PATHS[feed].slice(1), generateAtomFeed(title, FEED_PATHS[feed], entries));
  }
  fs.cpSync(STATIC_DIR, assetsDir, { recursive: true });

  for (const calendar of RELEASE_CALENDARS_2027) writeAsset(calendar.path, generateIcsCalendar(calendar));

  if (options.indexNowKey !== undefined) {
    if (!INDEXNOW_KEY_RE.test(options.indexNowKey)) throw new Error("IndexNow key must be 8-128 letters, digits or hyphens");
    writeAsset(`${options.indexNowKey}.txt`, options.indexNowKey);
  }

  // 5. Write authoritative build-manifest.json
  const manifest: BuildManifest = {
    schemaVersion: 2,
    builtAtUtc: nowUtc,
    commit: options.commit ?? null,
    adBootPath: adBoot.publicPath,
    adBootSha256: adBoot.sha256,
    adBootSriSha384: adBoot.sriSha384,
    pages: manifestPages,
    calculatorFrames,
    removedPaths: options.removedPaths ?? [],
    files: listAssets(assetsDir),
  };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  fs.writeFileSync(path.join(outDir, "build-manifest.json"), manifestJson, "utf8");
  fs.writeFileSync(path.join(outDir, "build-manifest.sha256"), `${computeRawSha256Hex(manifestJson)}  build-manifest.json\n`, "utf8");

  return {
    outDir,
    htmlDir,
    assetsDir,
    adBoot,
    compiledPages,
    manifest,
  };
}
