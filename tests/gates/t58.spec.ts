import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  articleBlocks,
  assertAdDensityWithinBudget,
  estimateMainHeightPx,
  getAllStep0Pages,
  measureAdDensity,
  WAVE1_UTILITY_PAGES,
} from "../../packages/compiler/src/index.ts";
import { STANDARD_PAGE_AD_SLOTS, type AdSlotSpec } from "../../packages/contracts/src/adMarkup.ts";
import { compileAndSignPage, createEphemeralSigningContext, signablePage } from "../helpers/signingFixture.ts";

const mobileSlot = (heightPx: number): AdSlotSpec => ({ ...STANDARD_PAGE_AD_SLOTS[0]!, heightPx });
const desktopSlot = (heightPx: number): AdSlotSpec => ({ ...STANDARD_PAGE_AD_SLOTS[1]!, heightPx });

describe("Gate T-58 — ad density at most 20% on mobile and 25% on desktop", () => {
  it("counts the label with the ad and holds the exact limits", () => {
    // 176px of ad plus the 24px label is 200px: exactly 20% of 1,000px. 226 + 24 is 25%.
    const at = (slot: AdSlotSpec) => measureAdDensity([slot], 1000, 1000);
    assert.equal(at(mobileSlot(176)).mobileRatio, 0.2);
    assert.equal(at(desktopSlot(226)).desktopRatio, 0.25);
    assert.doesNotThrow(() => assertAdDensityWithinBudget(at(mobileSlot(176)), "/x"));
    assert.doesNotThrow(() => assertAdDensityWithinBudget(at(desktopSlot(226)), "/x"));
    assert.throws(() => assertAdDensityWithinBudget(at(mobileSlot(177)), "/x"), /T-58/);
    assert.throws(() => assertAdDensityWithinBudget(at(desktopSlot(227)), "/x"), /T-58/);
    assert.throws(() => assertAdDensityWithinBudget(measureAdDensity([mobileSlot(10)], 0, 0), "/x"), /T-58/);
  });

  it("measures each page's own content, and every signable page is within budget", () => {
    for (const source of getAllStep0Pages()) {
      const page = signablePage(source);
      if (page.plane !== "utility_reference" && page.plane !== "editorial_dispatch") continue;
      const blocks = articleBlocks(page);
      const density = measureAdDensity(
        STANDARD_PAGE_AD_SLOTS,
        estimateMainHeightPx(page, blocks, "mobile"),
        estimateMainHeightPx(page, blocks, "desktop"),
      );
      assert.doesNotThrow(() => assertAdDensityWithinBudget(density, page.urlPath));
    }
  });

  it("refuses to compile a signed page with an oversized slot", () => {
    const signed = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!);
    assert.throws(() => signed.recompile({ slotPlan: [mobileSlot(4000)] }), /T-58 ad density exceeded/);
    assert.throws(() => signed.recompile({ slotPlan: [desktopSlot(4000)] }), /T-58 ad density exceeded/);
  });
});
