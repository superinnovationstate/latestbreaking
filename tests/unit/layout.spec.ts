/** Frame heights against what a real browser measured (scripts/measure-layout.ts). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import {
  FRAME_MARGIN_PX,
  frameHeights,
  MEASURED_LAYOUT,
  MEASURED_WIDTHS,
  measuredHeights,
  MIN_BAND_DROP_PX,
  neededHeight,
} from "../../packages/calculators/src/frameHeights.ts";
import { layoutSignature } from "../../packages/calculators/src/layoutSignature.ts";
import { ALL_UTILITY_PAGES, compilePage, estimateBlockHeightPx } from "../../packages/compiler/src/index.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/index.ts";

/** The height the page's CSS gives the frame at one page width. */
function heightAt(html: string, widthPx: number): number {
  const base = /[^{]\.lb-calc-frame\{height:(\d+)px\}/.exec(html)?.[1];
  assert.ok(base, "no base height");
  let height = Number(base);
  for (const m of html.matchAll(/@media\(min-width:(\d+)px\)\{\.lb-calc-frame\{height:(\d+)px\}\}/g)) {
    if (widthPx >= Number(m[1])) height = Number(m[2]);
  }
  return height;
}

describe("Calculator frame heights", () => {
  it("were measured in a real browser for every calculator as it looks now", () => {
    assert.match(MEASURED_LAYOUT.browser, /Chrome|Edg/);
    assert.deepEqual(Object.keys(MEASURED_LAYOUT.calculators).sort(), Object.keys(CALCULATORS).sort());
    for (const [slug, calculator] of Object.entries(CALCULATORS)) {
      assert.equal(
        MEASURED_LAYOUT.calculators[slug]!.layoutSignature,
        layoutSignature(calculator),
        `${slug} changed since it was measured. Run pnpm run build:site, node scripts/measure-layout.ts, then build again`,
      );
    }
  });

  it("fit the tallest state at every measured width, one wrapped line early or late included", () => {
    const nowUtc = parseUtcTimestamp("2026-12-21T10:00:00Z");
    for (const page of ALL_UTILITY_PAGES) {
      const { html } = compilePage({ page, sameOriginAssets: [], nowUtc });
      const heights = measuredHeights(MEASURED_LAYOUT.calculators[page.slug]!);
      for (const [i, width] of MEASURED_WIDTHS.entries()) {
        const spare = heightAt(html, width) - neededHeight(heights, i);
        const where = `${page.slug} at ${width}px has ${spare}px to spare`;
        assert.ok(spare >= FRAME_MARGIN_PX && spare < FRAME_MARGIN_PX + MIN_BAND_DROP_PX, where);
      }
    }
  });

  it("allow for text that wraps one step earlier or later than it did when measured", () => {
    assert.deepEqual([0, 1, 2, 3].map((i) => neededHeight([300, 260, 200, 240], i)), [300, 300, 260, 240]);
  });

  it("leave no large gap on phones between two measured widths", () => {
    // The old nine fixed bands left up to 200px empty at 359px. A column change still costs one 10px step.
    const phones = MEASURED_WIDTHS.map((width, i) => ({ width, i })).filter(({ width }) => width < 480);
    for (const [slug, calculator] of Object.entries(MEASURED_LAYOUT.calculators)) {
      const heights = measuredHeights(calculator);
      const bands = frameHeights(slug);
      const gaps = phones.map(({ width, i }) => bands.findLast((b) => b.minWidthPx <= width)!.heightPx - heights[i]!);
      const typical = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
      assert.ok(typical <= 72, `${slug}: half of all phone widths have ${typical}px or more to spare`);
    }
  });

  it("come with paragraph sizes that the content-height estimate never exceeds (D34 / T-58)", () => {
    for (const viewport of ["mobile", "desktop"] as const) {
      const paragraphs = MEASURED_LAYOUT.paragraphs[viewport];
      assert.ok(paragraphs.length >= 3, viewport);
      for (const { characters, heightPx } of paragraphs) {
        const estimate = estimateBlockHeightPx({ kind: "paragraph", text: "x".repeat(characters) }, viewport);
        assert.ok(estimate <= heightPx, `${viewport}: estimated ${estimate}px for a ${heightPx}px paragraph of ${characters} characters`);
      }
    }
  });

  it("fall back to one tall frame until a new calculator is measured", () => {
    assert.deepEqual(frameHeights("not-measured"), [{ minWidthPx: 320, heightPx: 1200 }]);
  });
});
