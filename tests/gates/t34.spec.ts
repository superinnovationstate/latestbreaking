import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { estimateBlockHeightPx, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { STANDARD_PAGE_AD_SLOTS } from "../../packages/contracts/src/adMarkup.ts";
import { stripClosedAdMarkers } from "../../packages/signing/canonical.ts";
import { FIXTURE_NEWS_PAGES } from "../helpers/briefFixtures.ts";
import { runAdBoot } from "../helpers/adBootSandbox.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

const ctx = createEphemeralSigningContext();
/** Matches the breakpoint rule for one slot inside its own marker style. */
const mediaRule = (html: string, slotId: string): string | undefined =>
  new RegExp(`@media ([^{]+)\\{\\.lb_ad_box_${slotId}\\{display:block;\\}\\.lb_slot_${slotId}\\{`).exec(html)?.[1];

describe("Gate T-34 — ad slot plan (D-37 / D34 / D18 / D45 / D54 / answer/9183363)", () => {
  for (const source of [WAVE1_UTILITY_PAGES[0]!, FIXTURE_NEWS_PAGES[0]!]) {
    it(`places the two slots correctly on a ${source.cohort} page`, () => {
      const { page, compiled } = compileAndSignPage(ctx, source);
      assert.equal(compiled.verification.status, "verified");
      const { markers } = stripClosedAdMarkers(compiled.html);
      // The article comes before the rail, so the mobile unit is the first <ins> in the document.
      assert.deepEqual(markers.map((m) => m.slot), ["mob_in_article_1", "desk_rail_top"]);
      for (const m of markers) {
        assert.match(m.innerHtml, />Advertisements<\/div>/);
        assert.ok(!/>Advertisement<\/div>/.test(m.innerHtml), "label must be plural 'Advertisements' (answer/1346295)");
        assert.match(m.innerHtml, /^<style nonce="__LB_EDGE_CSP_NONCE__">/);
        assert.match(m.innerHtml, new RegExp(`\\.lb_ad_box_${m.slot}\\{display:none;margin:48px 0;`), "48px clear space (D-37)");
        assert.match(m.innerHtml, /<ins class="adsbygoogle [A-Za-z][A-Za-z0-9_]*"/, "class has no hyphen (answer/9183363)");
        assert.ok(!/data-ad-format|data-full-width-responsive/i.test(m.innerHtml), "responsive sizing must use CSS media queries, never data-ad-format (C1)");
      }

      // D34: after the third paragraph and at least 640px of content below the article start.
      const start = compiled.html.indexOf('<div class="lb-mob-guard" data-article-body-start="1">');
      const slotAt = markers[0]!.startIndex;
      assert.ok(start > 0 && slotAt > start);
      const before = compiled.html.slice(start, slotAt);
      assert.ok((before.match(/<p>/g) ?? []).length >= 3);
      assert.ok(before.endsWith("</div>"), "the slot follows the closed 640px guard");
      let heightPx = 0;
      for (const block of page.blocks) {
        const text = block.kind === "paragraph" ? block.text : null;
        if (text !== null && !before.includes(text.replaceAll("'", "&#39;").slice(0, 40))) break;
        heightPx += estimateBlockHeightPx(block, "mobile");
      }
      assert.ok(heightPx >= 640, `only ${heightPx}px of content above the mobile ad`);
      assert.match(compiled.html, /@media\(max-width:1023px\)\{\.lb-mob-guard\{min-height:640px\}\}/);

      // D18: no rail unit on a viewport under 720px tall. Units are display:none by default.
      assert.equal(mediaRule(compiled.html, "desk_rail_top"), "(min-width:1024px) and (min-height:720px)");
      assert.equal(mediaRule(compiled.html, "mob_in_article_1"), "(max-width:1023px)");
      for (const slot of STANDARD_PAGE_AD_SLOTS) assert.ok(compiled.html.includes(`}.lb_slot_${slot.slotId}{display:none;}`));
    });
  }

  it("waits for the third paragraph even when the first is followed by a tall table (D34)", () => {
    const source = WAVE1_UTILITY_PAGES[0]!;
    const table = { kind: "table", caption: "Tall", headers: ["A"], rows: Array.from({ length: 40 }, () => ["x"]) } as const;
    const text = (n: number) => ({ kind: "paragraph", text: `Paragraph ${n}.` }) as const;
    const { compiled } = compileAndSignPage(ctx, { ...source, blocks: [text(1), table, text(2), text(3), text(4), text(5)] });
    assert.equal(compiled.adSlotsEmitted, 2);
    const slotAt = compiled.html.indexOf("<!--ad:begin slot=mob_in_article_1");
    assert.ok(slotAt > compiled.html.indexOf("Paragraph 3.") && slotAt < compiled.html.indexOf("Paragraph 4."));
  });

  it("locks the breakpoint once, and the lock overrides the media query (D54)", () => {
    const lockFor = (width: number, height: number) => runAdBoot({ width, height }).rootAttributes.get("data-apx-bp");
    assert.equal(lockFor(1280, 900), "desktop");
    assert.equal(lockFor(1280, 719), "desktop_short");
    assert.equal(lockFor(1024, 720), "desktop");
    assert.equal(lockFor(1023, 900), "mobile");
    const { compiled } = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);
    for (const slot of STANDARD_PAGE_AD_SLOTS) {
      assert.ok(compiled.html.includes(`html[data-apx-bp="${slot.breakpoint}"] .lb_slot_${slot.slotId}{display:inline-block;`));
      assert.ok(compiled.html.includes(`html[data-apx-bp]:not([data-apx-bp="${slot.breakpoint}"]) .lb_slot_${slot.slotId}{display:none;}`));
    }
  });
});
