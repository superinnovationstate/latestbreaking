import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { computeR30CompositeHash } from "../../packages/signing/canonical.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

describe("Gate T-41 — the revision hash is the R3.0 hash and can only take ads away (F04)", () => {
  const { page, compiled, recompile } = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!);

  it("equals the R3.0 hash recomputed from the finished page", () => {
    const { compositeHashSha256 } = computeR30CompositeHash({
      urlPath: page.urlPath,
      plane: page.plane,
      cohort: page.cohort,
      renderedHtml: compiled.html,
      sameOriginAssets: [],
    });
    assert.equal(compositeHashSha256, compiled.compositeHashSha256);
    assert.equal(recompile({ expectedRevisionHash: compositeHashSha256 }).adSlotsEmitted, 2);
  });

  it("removes ads when the expected revision differs", () => {
    const stale = recompile({ expectedRevisionHash: "0".repeat(64) });
    assert.equal(stale.verification.status === "rejected" && stale.verification.reason, "hash_mismatch");
    assert.equal(stale.adSlotsEmitted, 0);
    assert.ok(!stale.html.includes("adsbygoogle"));
  });

  it("adds no ads to an unsigned page, even when the revision matches", () => {
    const unsigned = recompile({ envelope: null, expectedRevisionHash: compiled.compositeHashSha256 });
    assert.equal(unsigned.verification.status === "rejected" && unsigned.verification.reason, "missing_signature");
    assert.equal(unsigned.adSlotsEmitted, 0);
    assert.ok(!unsigned.html.includes("adsbygoogle"));
  });
});
