import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INLINE_CRITICAL_CSS, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { STANDARD_PAGE_AD_SLOTS } from "../../packages/contracts/src/adMarkup.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

describe("Gate T-22 — reserved geometry and overflow rules (static tier)", () => {
  it("reserves each ad's exact size and gives the calculator frame a fixed height", () => {
    const { compiled } = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!);
    for (const slot of STANDARD_PAGE_AD_SLOTS) {
      assert.ok(
        compiled.html.includes(`.lb_slot_${slot.slotId}{display:inline-block;width:${slot.widthPx}px;height:${slot.heightPx}px;}`),
        `${slot.slotId} has no fixed size`,
      );
    }
    assert.match(compiled.html, /contain:layout style/);
    assert.match(compiled.html, /<iframe class="lb-calc-frame"[^>]*height="\d+"/);
    assert.match(INLINE_CRITICAL_CSS, /overflow-x:clip/);
  });
});
