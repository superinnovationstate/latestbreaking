/**
 * Sandboxed Calculator & Ad-Boot Asset Bundler (esbuild 0.28.2)
 *
 * Enforces:
 *   - SIG-08: Zero framework runtime JS (no React/Next/node_modules runtime)
 *   - EDGE-04: Content-hashed immutable `.js` and `.css` assets
 *   - SEC-05 / SPEC_AMENDMENT A5: Auto sha384 SRI + crossorigin="anonymous" on frame.html;
 *     zero inline scripts, zero postMessage, < 20 KB Brotli per calculator bundle.
 *   - R3.13: each bundle holds one calculator, so a fix to one never voids another page's signature.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { build as esbuild } from "esbuild";
import type { AssetHashEntry } from "../../contracts/src/types.ts";
import { computeRawSha256Hex, computeSriSha384 } from "../../signing/canonical.ts";

export interface BuiltCalculatorArtifacts {
  readonly slug: string;
  readonly jsPublicPath: string;
  readonly cssPublicPath: string;
  readonly framePublicPath: string;
  readonly jsBytes: Buffer;
  readonly cssBytes: Buffer;
  readonly frameHtml: string;
  readonly jsBrotliBytes: number;
  readonly cssBrotliBytes: number;
  readonly assetHashes: readonly AssetHashEntry[];
}

export interface BuiltAdBootArtifact {
  readonly publicPath: string;
  readonly jsBytes: Buffer;
  readonly sha256: string;
  readonly sriSha384: string;
  readonly rawBytes: number;
  readonly brotliBytes: number;
}

export async function buildAdBootAsset(repoRoot: string): Promise<BuiltAdBootArtifact> {
  const entry = path.join(repoRoot, "packages", "ad-boot", "src", "ad-boot.ts");
  const result = await esbuild({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    minify: true,
    target: ["es2022"],
    write: false,
  });
  const file = result.outputFiles[0];
  if (!file) throw new Error("esbuild produced no output for ad-boot");
  const jsBytes = Buffer.from(file.contents);
  const sha256 = computeRawSha256Hex(jsBytes);
  const hash8 = sha256.slice(0, 8);
  const brotliBytes = zlib.brotliCompressSync(jsBytes).byteLength;

  if (jsBytes.byteLength > 2048) {
    throw new Error(`ad-boot minified size ${jsBytes.byteLength}B exceeds 2048B ceiling`);
  }

  return {
    publicPath: `/assets/ad-boot.${hash8}.js`,
    jsBytes,
    sha256,
    sriSha384: computeSriSha384(jsBytes),
    rawBytes: jsBytes.byteLength,
    brotliBytes,
  };
}

function escapeHtmlAttr(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const CALC_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Bundles the zero-npm calculator client JS & CSS for one slug and generates
 * its isolated `/tools/calc/{slug}/frame.html` with automatic `sha384-...` SRI.
 */
export async function buildCalculatorBundle(
  repoRoot: string,
  slug: string,
  title: string,
): Promise<BuiltCalculatorArtifacts> {
  if (!CALC_SLUG_RE.test(slug)) throw new Error(`Invalid calculator slug: ${slug}`);
  const sourceDir = path.join(repoRoot, "packages", "calculators", "src");
  if (!fs.existsSync(path.join(sourceDir, "definitions", `${slug}.ts`))) {
    throw new Error(`No calculator definition for slug '${slug}'`);
  }
  const cssPath = path.join(sourceDir, "client", "calc.css");

  const jsResult = await esbuild({
    stdin: {
      contents: `import { mountCalculator } from "./client/dom.ts";
import { calculator } from "./definitions/${slug}.ts";
mountCalculator(calculator);
`,
      resolveDir: sourceDir,
      sourcefile: `${slug}.entry.ts`,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    minify: true,
    target: ["es2022"],
    write: false,
  });
  const jsOut = jsResult.outputFiles[0];
  if (!jsOut) throw new Error(`esbuild produced no JS output for calculator ${slug}`);
  const jsBytes = Buffer.from(jsOut.contents);

  const cssResult = await esbuild({
    entryPoints: [cssPath],
    bundle: false,
    minify: true,
    write: false,
  });
  const cssOut = cssResult.outputFiles[0];
  if (!cssOut) throw new Error(`esbuild produced no CSS output for calculator ${slug}`);
  const cssBytes = Buffer.from(cssOut.contents);

  const jsSha = computeRawSha256Hex(jsBytes);
  const cssSha = computeRawSha256Hex(cssBytes);
  const jsFileName = `calc.${jsSha.slice(0, 8)}.js`;
  const cssFileName = `calc.${cssSha.slice(0, 8)}.css`;

  const jsBrotliBytes = zlib.brotliCompressSync(jsBytes).byteLength;
  const cssBrotliBytes = zlib.brotliCompressSync(cssBytes).byteLength;

  if (jsBrotliBytes > 20 * 1024) {
    throw new Error(`Calculator ${slug} JS Brotli size ${jsBrotliBytes}B exceeds 20 KB budget`);
  }

  const jsSri = computeSriSha384(jsBytes);
  const cssSri = computeSriSha384(cssBytes);

  const frameHtml = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${escapeHtmlAttr(title)} — LatestBreaking Calculator</title>`,
    `<link rel="stylesheet" href="./${cssFileName}" integrity="${cssSri}" crossorigin="anonymous">`,
    "</head>",
    "<body>",
    '<main id="calc-root"><noscript>Enable JavaScript to use this interactive calculator, or use the reference table on this page.</noscript></main>',
    `<script type="module" src="./${jsFileName}" integrity="${jsSri}" crossorigin="anonymous"></script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");

  const frameSha = computeRawSha256Hex(frameHtml);
  const jsPublicPath = `/tools/calc/${slug}/${jsFileName}`;
  const cssPublicPath = `/tools/calc/${slug}/${cssFileName}`;
  const framePublicPath = `/tools/calc/${slug}/frame.html`;

  return {
    slug,
    jsPublicPath,
    cssPublicPath,
    framePublicPath,
    jsBytes,
    cssBytes,
    frameHtml,
    jsBrotliBytes,
    cssBrotliBytes,
    assetHashes: [
      { path: framePublicPath, sha256: frameSha },
      { path: jsPublicPath, sha256: jsSha },
      { path: cssPublicPath, sha256: cssSha },
    ],
  };
}

export function writeCalculatorArtifacts(
  distHtmlDir: string,
  distAssetsDir: string,
  artifact: BuiltCalculatorArtifacts,
): void {
  // SPEC_AMENDMENT A2 / A5:
  // - frame.html goes to distHtmlDir (R2 -> served by Worker with strict CSP sandbox header)
  // - calc.{hash8}.js & .css go to distAssetsDir (immutable)
  const frameDisk = path.join(distHtmlDir, artifact.framePublicPath.replace(/^\//, ""));
  const jsDisk = path.join(distAssetsDir, artifact.jsPublicPath.replace(/^\//, ""));
  const cssDisk = path.join(distAssetsDir, artifact.cssPublicPath.replace(/^\//, ""));

  fs.mkdirSync(path.dirname(frameDisk), { recursive: true });
  fs.mkdirSync(path.dirname(jsDisk), { recursive: true });
  fs.writeFileSync(frameDisk, artifact.frameHtml, "utf8");
  fs.writeFileSync(jsDisk, artifact.jsBytes);
  fs.writeFileSync(cssDisk, artifact.cssBytes);
}
