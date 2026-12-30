import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertClosedAdMarkup,
  buildNeutralPages,
  buildSite,
  emitClosedAdSlot,
  FACT_SHEET_FIXTURE,
  WAVE1_UTILITY_PAGES,
} from "../../packages/compiler/src/index.ts";
import {
  compiledTemplateValues,
  findAdRegionMismatch,
  renderAdMarkerRegion,
  STANDARD_PAGE_AD_SLOTS,
} from "../../packages/contracts/src/adMarkup.ts";
import { AdMarkerGrammarError, computeR30CompositeHash, stripClosedAdMarkers } from "../../packages/signing/canonical.ts";
import { FIXTURE_NEWS_PAGES } from "../helpers/briefFixtures.ts";
import { compileAndSignPage, createEphemeralSigningContext, TEST_AD_BOOT } from "../helpers/signingFixture.ts";

const ctx = createEphemeralSigningContext();
const utility = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);

describe("Gate T-53 — ads only on signed pages, and only the closed template (R3.0 / SIG-01..08)", () => {
  it("case 1: unsigned pages have no ad code, and Fact Sheets and neutral pages have none even when signed", () => {
    const outputs = [
      utility.recompile({ envelope: null }),
      compileAndSignPage(ctx, FACT_SHEET_FIXTURE).compiled,
      compileAndSignPage(ctx, buildNeutralPages()[0]!).compiled,
    ];
    for (const page of outputs) {
      assert.equal(page.verification.status, "rejected", page.urlPath);
      assert.equal(page.adSlotsEmitted, 0);
      assert.ok(!/adsbygoogle|ad-boot|<!--ad:|__LB_/.test(page.html), page.urlPath);
    }
    // The plane alone rules a Fact Sheet out, even with a byline and a valid signature.
    const { attribution } = utility.page;
    const sheet = compileAndSignPage(ctx, { ...FACT_SHEET_FIXTURE, attribution }).compiled;
    assert.equal(sheet.verification.status === "rejected" && sheet.verification.reason, "non_monetizable_plane");
    assert.equal(sheet.adSlotsEmitted, 0);
  });

  it("case 2: a signed page hashes to its signed value outside the markers", () => {
    const assets = [{ path: "/tools/calc/x/calc.12345678.js", sha256: "a".repeat(64) }];
    const { page, envelope, compiled } = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!, assets);
    assert.equal(compiled.adSlotsEmitted, 2);
    const hashed = computeR30CompositeHash({ ...page, renderedHtml: compiled.html, sameOriginAssets: assets });
    assert.equal(hashed.compositeHashSha256, envelope.compositeHashSha256);
    assert.ok(!/adsbygoogle|ad-boot|__LB_/.test(hashed.htmlOutsideMarkers));
  });

  it("case 3: changing any byte outside the markers, or any calculator asset, removes the ads", () => {
    const assets = [{ path: "/tools/calc/x/calc.12345678.js", sha256: "a".repeat(64) }];
    const signed = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!, assets);
    const variants = [
      { sameOriginAssets: [{ ...assets[0]!, sha256: "b".repeat(64) }] },
      { sameOriginAssets: [{ ...assets[0]!, path: "/tools/calc/x/calc.87654321.js" }] },
      { sameOriginAssets: [] },
      { page: { ...signed.page, leadSummary: `${signed.page.leadSummary} ` } },
    ];
    for (const change of variants) {
      const changed = signed.recompile(change);
      assert.equal(changed.verification.status === "rejected" && changed.verification.reason, "hash_mismatch");
      assert.equal(changed.adSlotsEmitted, 0);
      assert.ok(!changed.html.includes("adsbygoogle"));
    }
  });

  it("case 4: the marker grammar rejects unclosed, stray, nested and malformed markers (SIG-04)", () => {
    const begin = "<!--ad:begin slot=a1 unit=b1_u channel=step0_tools-->";
    for (const [html, code] of [
      [`${begin}<ins>`, "UNCLOSED_MARKER"],
      ["<p>hi</p><!--ad:end-->", "STRAY_END_MARKER"],
      [`${begin}${begin}<!--ad:end--><!--ad:end-->`, "NESTED_BEGIN_MARKER"],
      ["<!--ad:begin slot=bad-hyphen unit=b1_u channel=step0_tools--><!--ad:end-->", "MALFORMED_BEGIN_MARKER"],
      ["<!--ad:begin slot=a1 unit=b1_u channel=evil--><!--ad:end-->", "MALFORMED_BEGIN_MARKER"],
      ["<!--ad:begin slot=a1 unit=b1_u channel=step0_tools", "MALFORMED_BEGIN_MARKER"],
    ] as const) {
      assert.throws(() => stripClosedAdMarkers(html), (e: unknown) => e instanceof AdMarkerGrammarError && e.code === code, html);
    }
  });

  it("case 5: the regions are exactly the slot plan, byte for byte", () => {
    const { html, verification } = utility.compiled;
    assert.ok(verification.status === "verified");
    const { artifact } = verification;
    assert.doesNotThrow(() => assertClosedAdMarkup(html, artifact, STANDARD_PAGE_AD_SLOTS, TEST_AD_BOOT));
    const regionOf = (i: number): string => stripClosedAdMarkers(html).markers[i]!.regionHtml;
    const smuggled: ReadonlyArray<[string, string]> = [
      ["text inside a region", html.replace("</aside>", "</aside><p>Buy now</p>")],
      ["an extra attribute", html.replace("<ins ", '<ins onclick="x()" ')],
      ["a changed script host", html.replace("pagead2.googlesyndication.com", "pagead2.evil.example")],
      ["a changed SRI hash", html.replace(TEST_AD_BOOT.sriSha384, "sha384-AAAAAAAAAAAAAAAA")],
      ["one region missing", html.replace(regionOf(1), "")],
      ["one region twice", html.replace(regionOf(0), regionOf(0) + regionOf(0))],
      ["regions swapped", html.replace(regionOf(0), "@@").replace(regionOf(1), regionOf(0)).replace("@@", regionOf(1))],
      ["ad code outside a region", html.replace("</main>", '<ins class="adsbygoogle"></ins></main>')],
    ];
    for (const [name, bad] of smuggled) {
      assert.notEqual(bad, html, `${name}: the fixture did not change`);
      assert.throws(() => assertClosedAdMarkup(bad, artifact, STANDARD_PAGE_AD_SLOTS, TEST_AD_BOOT), /SIG-04/, name);
    }
  });

  it("case 5: the loader appears once per page, and invalid slots or boot files are refused", () => {
    for (const { compiled } of [utility, compileAndSignPage(ctx, FIXTURE_NEWS_PAGES[0]!)]) {
      assert.equal(compiled.html.split("adsbygoogle.js?client=").length, 2);
      assert.equal(compiled.html.split(TEST_AD_BOOT.publicPath).length, 2);
    }
    const slot = STANDARD_PAGE_AD_SLOTS[0]!;
    const values = compiledTemplateValues(slot, "step0_tools");
    assert.throws(() => renderAdMarkerRegion({ ...slot, slotId: "bad-hyphen" }, "step0_tools", values, null), /Invalid ad slotId/);
    assert.throws(
      () => renderAdMarkerRegion(slot, "step0_tools", values, { ...TEST_AD_BOOT, publicPath: "https://evil.example/ad-boot.deadbeef.js" }),
      /Invalid ad-boot/,
    );
    assert.throws(() => utility.recompile({ adBootRef: undefined as never }), /without an ad-boot reference/);
  });

  it("case 5: utility and news pages use separate units and channels", () => {
    const news = compileAndSignPage(ctx, FIXTURE_NEWS_PAGES[0]!).compiled;
    const unitsOf = (html: string) => stripClosedAdMarkers(html).markers.map((m) => [m.channel, m.unit]);
    assert.deepEqual(unitsOf(utility.compiled.html), [["step0_tools", "mob_mid_1_u"], ["step0_tools", "rail_top_u"]]);
    assert.deepEqual(unitsOf(news.html), [["step0_news", "mob_mid_1_n"], ["step0_news", "rail_top_n"]]);
    const crossed = findAdRegionMismatch({
      regions: stripClosedAdMarkers(news.html).markers,
      slotPlan: STANDARD_PAGE_AD_SLOTS,
      channel: "step0_tools",
      boot: TEST_AD_BOOT,
      valuesFor: (spec) => compiledTemplateValues(spec, "step0_tools"),
    });
    assert.match(crossed ?? "", /channel 'step0_news'/);
  });

  it("only an artifact minted by the verifier can emit an ad (STY-01)", () => {
    assert.ok(utility.compiled.verification.status === "verified");
    const { artifact } = utility.compiled.verification;
    assert.doesNotThrow(() => emitClosedAdSlot(artifact, STANDARD_PAGE_AD_SLOTS[0]!, null));
    assert.throws(() => emitClosedAdSlot({ ...artifact }, STANDARD_PAGE_AD_SLOTS[0]!, null), /STY-01/);
  });

  it("case 6: an unsigned site build has no ad or framework text in any page or calculator file", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t53-"));
    try {
      const site = await buildSite({ repoRoot: process.cwd(), outDir: out });
      assert.ok(site.manifest.pages.every((p) => p.adSlotsEmitted === 0));
      const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
      const served = files.filter((f) => /\.(?:html|js|css)$/.test(f.name) && !f.name.startsWith("ad-boot."));
      assert.ok(served.length > 130);
      for (const f of served) {
        const text = fs.readFileSync(path.join(f.parentPath, f.name), "utf8");
        assert.ok(!/adsbygoogle|googlesyndication|ad-boot|\/_next\/|node_modules|__LB_/.test(text), f.name);
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
