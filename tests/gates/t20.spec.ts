import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { stampMonetizedAdMarkers } from "../../edge/worker/src/markerTransform.ts";
import { buildSite, compilePage, getAllStep0Pages, INLINE_CRITICAL_CSS, WAVE1_UTILITY_PAGES, type BuildSiteResult } from "../../packages/compiler/src/index.ts";
import { parseUtcTimestamp, type UtcTimestamp } from "../../packages/contracts/src/types.ts";
import { computeRawSha256Hex } from "../../packages/signing/canonical.ts";
import { PUBLISHER_ID, SLOT_MAP } from "../helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext, TEST_AD_BOOT } from "../helpers/signingFixture.ts";

const LIMIT = 12 * 1024;
const brotli = (content: string | Buffer): number => zlib.brotliCompressSync(content).byteLength;
const filesIn = (dir: string): readonly string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();

describe("Gate T-20 — first response at most 12 KB Brotli, critical CSS under 4 KB, no framework runtime, the same bytes from every build", () => {
  let dir: string;
  let site: BuildSiteResult;
  const build = (name: string, nowUtc: UtcTimestamp): Promise<BuildSiteResult> => buildSite({ repoRoot: process.cwd(), outDir: path.join(dir, name), nowUtc });
  const NOW = parseUtcTimestamp("2026-12-25T10:00:00Z");
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t20-"));
    site = await build("first", NOW);
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("keeps every HTML file of the build, the critical CSS and ad-boot within budget", () => {
    assert.deepEqual(site.compiledPages.map((p) => p.urlPath), getAllStep0Pages().map((p) => p.urlPath), "every page of the catalog is measured");
    assert.ok(Buffer.byteLength(INLINE_CRITICAL_CSS) < 4096);
    assert.ok(site.adBoot.rawBytes <= 2048, `ad-boot is ${site.adBoot.rawBytes} bytes`);
    // The files themselves, so the second order of a neutral page and the calculator frames count too.
    const files = filesIn(site.htmlDir);
    const neutral = site.manifest.pages.filter((p) => p.newsFirst).length;
    assert.equal(files.length, site.manifest.pages.length + neutral + Object.keys(site.manifest.calculatorFrames).length);
    for (const name of files) {
      const html = fs.readFileSync(path.join(site.htmlDir, name));
      assert.ok(brotli(html) <= LIMIT, `${name} is ${brotli(html)} bytes`);
      assert.ok(!/\/_next\/|__NEXT_DATA__/.test(html.toString("utf8")), name);
    }
  });

  it("keeps every page within budget with its ads too, as the edge sends it", () => {
    const ctx = createEphemeralSigningContext();
    const monetizable = getAllStep0Pages().filter((p) => p.cohort !== "neutral" && p.plane !== "fact_sheet");
    assert.ok(monetizable.length > 30);
    for (const page of monetizable) {
      const { compiled } = compileAndSignPage(ctx, page);
      assert.equal(compiled.adSlotsEmitted, 2, page.urlPath);
      const stamped = stampMonetizedAdMarkers(compiled.html, {
        publisherId: PUBLISHER_ID,
        cspNonce: Buffer.alloc(16, 9).toString("base64"),
        restrictDataProcessing: true,
        slotIdMap: SLOT_MAP,
        channel: page.cohort === "news" ? "step0_news" : "step0_tools",
        boot: TEST_AD_BOOT,
      });
      assert.ok(stamped.kind === "stamped", page.urlPath);
      assert.ok(brotli(stamped.html) <= LIMIT, `${page.urlPath} is ${brotli(stamped.html)} bytes`);
    }
  });

  it("refuses to compile a page over the limit", () => {
    const page = WAVE1_UTILITY_PAGES[0]!;
    // Hashes hardly compress, so this is about 16 KB.
    const text = Array.from({ length: 480 }, (_, i) => computeRawSha256Hex(String(i))).join(" ");
    assert.throws(() => compilePage({ page: { ...page, blocks: [{ kind: "paragraph", text }] }, sameOriginAssets: [], nowUtc: NOW }), /T-20 violation/);
  });

  it("builds the same bytes twice, and a later build changes nothing but the time in the manifest", async () => {
    const again = await build("again", NOW);
    assert.deepEqual(filesIn(again.outDir), filesIn(site.outDir));
    for (const name of filesIn(site.outDir)) {
      assert.ok(fs.readFileSync(path.join(site.outDir, name)).equals(fs.readFileSync(path.join(again.outDir, name))), `${name} differs between two builds`);
    }
    const later = await build("later", parseUtcTimestamp("2027-02-01T10:00:00Z"));
    const timed = new Set(["build-manifest.json", "build-manifest.sha256"]);
    for (const name of filesIn(site.outDir).filter((f) => !timed.has(f))) {
      assert.ok(fs.readFileSync(path.join(site.outDir, name)).equals(fs.readFileSync(path.join(later.outDir, name))), `${name} depends on the time of the build`);
    }
    assert.deepEqual({ ...later.manifest, builtAtUtc: NOW }, site.manifest);
  });
});
