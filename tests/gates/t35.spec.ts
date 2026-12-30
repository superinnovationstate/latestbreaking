import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleWorkerFetch, urlPathToR2HtmlKey } from "../../edge/worker/src/index.ts";
import { buildSite, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { buildEdgeWorker } from "../../scripts/build-worker.ts";
import { createEdge, edgeRequest, manifestPayload } from "../helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext, TEST_AD_BOOT } from "../helpers/signingFixture.ts";

describe("Gate T-35 — no ca-pub- string in the build or in staging (D-24 / EDGE-06)", () => {
  const ctx = createEphemeralSigningContext();
  const signed = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);

  it("builds unsigned and signed pages, assets and the Worker without a publisher ID", async () => {
    assert.equal(signed.compiled.adSlotsEmitted, 2);
    assert.ok(!/ca-pub-/i.test(signed.compiled.html));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t35-"));
    try {
      await buildSite({ repoRoot: process.cwd(), outDir: out });
      const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
      assert.ok(files.length > 150);
      for (const f of files) {
        assert.ok(!/ca-pub-/i.test(fs.readFileSync(path.join(f.parentPath, f.name), "utf8")), f.name);
      }
      const worker = await buildEdgeWorker(process.cwd(), path.join(out, "worker"));
      assert.ok(!/ca-pub-\d/.test(fs.readFileSync(worker.outFile, "utf8")));
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it("refuses to compile a page that contains a publisher ID", () => {
    assert.throws(
      () => signed.recompile({ page: { ...signed.page, leadSummary: "ca-pub-1234567890123456" }, envelope: null }),
      /T-35 FATAL/,
    );
  });

  it("serves staging without ads, verification tag or ads.txt record", async () => {
    const edge = createEdge(ctx);
    edge.html.objects.set(urlPathToR2HtmlKey(signed.page.urlPath), signed.compiled.html);
    edge.manifests.add(
      manifestPayload(TEST_AD_BOOT, {
        [signed.page.urlPath]: {
          plane: "utility_reference",
          cohort: "utility",
          compositeHashSha256: signed.compiled.compositeHashSha256,
          htmlSha256: signed.compiled.htmlSha256,
          monetization: "signed_ads",
        },
      }),
      60,
    );
    const { ADSENSE_PUBLISHER_ID: _absent, ...staging } = edge.env;
    for (const urlPath of [signed.page.urlPath, "/ads.txt"]) {
      const res = await handleWorkerFetch(edgeRequest(urlPath), staging);
      assert.equal(res.status, 200);
      assert.ok(!/ca-pub-|pub-\d|adsbygoogle|google-adsense-account/i.test(await res.text()), urlPath);
    }
  });
});
