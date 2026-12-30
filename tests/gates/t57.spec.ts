import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

describe("Gate T-57 — late fills move nothing", () => {
  it("keeps the rail's space whatever the ad status, and lets only the below-the-fold unit collapse", () => {
    const { html } = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!).compiled;
    assert.match(html, /\.lb_slot_desk_rail_top\{display:inline-block;width:300px;height:250px;\}/);
    const statusRules = [...html.matchAll(/([^{}]*data-ad-status[^{}]*)\{([^}]*)\}/g)];
    assert.equal(statusRules.length, 2);
    for (const [, selector, body] of statusRules) {
      assert.match(selector!, /mob_in_article_1/);
      assert.equal(body, "display:none !important;");
    }
  });
});
