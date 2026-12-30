import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { runAdBoot } from "../helpers/adBootSandbox.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

describe("Gate T-36 — ad requests never abandoned, repeated or replaced (SPEC_AMENDMENT A1 / D46 / answer/1354736)", () => {
  it("waits for the largest paint, a scroll, a pointer press or 1,100 ms before it requests ads", () => {
    const opened = {
      paint: (run: ReturnType<typeof runAdBoot>) => {
        run.paint();
        run.frame(16);
      },
      scroll: (run: ReturnType<typeof runAdBoot>) => run.fire("scroll"),
      pointerdown: (run: ReturnType<typeof runAdBoot>) => run.fire("pointerdown"),
      cap: (run: ReturnType<typeof runAdBoot>) => {
        run.frame(1099);
        assert.equal(run.pushes(), 0, "opened before 1,100 ms");
        run.frame(1100);
      },
    };
    for (const [name, open] of Object.entries(opened)) {
      const run = runAdBoot(DESKTOP);
      assert.equal(run.pushes(), 0, `${name}: requested ads before the curtain opened`);
      open(run);
      assert.ok(run.pushes() > 0, `${name}: never requested ads`);
    }
  });

  it("pushes exactly once per <ins>, however many triggers fire or scripts load", () => {
    for (const viewport of [DESKTOP, PHONE]) {
      const run = runAdBoot(viewport);
      run.fire("scroll");
      run.fire("pointerdown");
      run.paint();
      run.frame(2000);
      run.runAgain();
      run.fire("scroll");
      assert.equal(run.pushes(), 2);
    }
  });

  it("makes no request when no unit is visible or the visitor is outside the US", () => {
    const short = runAdBoot({ width: 1280, height: 600 });
    short.fire("scroll");
    assert.equal(short.pushes(), 0);
    const german = runAdBoot({ ...DESKTOP, geo: "DE" });
    german.frame(2000);
    assert.equal(german.pushes(), 0);
    assert.equal(german.rootAttributes.size, 0);
    const american = runAdBoot({ ...DESKTOP, geo: "US" });
    american.frame(2000);
    assert.equal(american.pushes(), 2);
  });

  it("changes nothing on a unit after requesting it", () => {
    const run = runAdBoot(DESKTOP);
    run.fire("scroll");
    for (let t = 0; t < 60_000; t += 1000) run.frame(t);
    assert.equal(run.pushes(), 2);
    for (const unit of run.units) assert.equal(unit.attributes.size, 0);
  });

  it("collapses only the below-the-fold unit when unfilled, with CSS alone", () => {
    const { html } = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!).compiled;
    assert.match(html, /ins\.adsbygoogle\.lb_slot_mob_in_article_1\[data-ad-status="unfilled"\]\{display:none !important;\}/);
    assert.ok(!/desk_rail_top[^{}]*data-ad-status/.test(html), "an unfilled rail keeps its space");
  });

  it("opens cleanly via scroll or the 1,100 ms cap when PerformanceObserver is absent", () => {
    const byCap = runAdBoot({ ...DESKTOP, performanceObserver: false });
    assert.equal(byCap.pushes(), 0);
    byCap.frame(1099);
    assert.equal(byCap.pushes(), 0);
    byCap.frame(1100);
    assert.equal(byCap.pushes(), 2);

    const byScroll = runAdBoot({ ...PHONE, performanceObserver: false });
    assert.equal(byScroll.pushes(), 0);
    byScroll.fire("scroll");
    assert.equal(byScroll.pushes(), 2);
  });
});
