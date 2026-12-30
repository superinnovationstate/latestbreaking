/**
 * T-22, T-32 and T-34 measured in a real Chrome or Edge, on every page (SPEC_AMENDMENT_2026-12-23 B5).
 * Firefox and WebKit are not measured.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  AD_LABEL_HEIGHT_PX,
  ALL_UTILITY_PAGES,
  articleBlocks,
  buildSite,
  estimateMainHeightPx,
  getAllStep0Pages,
  MAX_DESKTOP_AD_DENSITY,
  MAX_MOBILE_AD_DENSITY,
  STEP0_NEWS_PAGES,
} from "../../packages/compiler/src/index.ts";
import { STANDARD_PAGE_AD_SLOTS } from "../../packages/contracts/src/adMarkup.ts";
import { findBrowser, launchBrowser, serveDist, type Browser, type Tab } from "../../scripts/lib/browser.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";

const PAGES = getAllStep0Pages();
/** Phone, large phone, tablet, desktop, and desktop at 200% zoom, which halves the width in CSS pixels. */
const WIDTHS = [320, 390, 768, 1280, 640] as const;

/** Scrolls through the page, so that lazy frames load, and adds up every layout shift. */
const SCROLL_AND_MEASURE = `(async () => {
  let shift = 0;
  const add = (list) => { for (const entry of list.getEntries()) shift += entry.value; };
  const observer = new PerformanceObserver(add);
  observer.observe({ type: "layout-shift", buffered: true });
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight) {
    scrollTo(0, y);
    await frame();
    await frame();
  }
  await new Promise((resolve) => setTimeout(resolve, 30));
  add({ getEntries: () => observer.takeRecords() });
  // The page clips what sticks out, so its own scroll width says nothing. Tables may scroll inside their box.
  const scrolls = (e) => { for (; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowX)) return true; return false; };
  const cut = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !scrolls(e));
  return { shift, cutOff: cut.map((e) => e.tagName + "." + e.className) };
})()`;

/** What a reader without JavaScript sees: text that takes up space, not only text in the source. */
const VISIBLE_WITHOUT_SCRIPT = `(() => {
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";
  return {
    paragraphs: [...document.querySelectorAll("main p")].filter(shown).map((p) => p.textContent),
    tableRows: [...document.querySelectorAll("main table tbody tr")].filter(shown).length,
    links: [...document.querySelectorAll("nav a, main a")].filter(shown).length,
    scriptRan: window.scriptRan === true,
  };
})()`;

const SLOTS = `(() => {
  const box = (selector) => {
    const e = document.querySelector(selector);
    const r = e.getBoundingClientRect();
    return { top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height };
  };
  const area = document.querySelector(".lb_ad_box_mob_in_article_1");
  const drawn = (step) => {
    let e = area[step];
    while (e && e.getClientRects().length === 0) e = e[step];
    return e?.getBoundingClientRect();
  };
  const [before, after] = [drawn("previousElementSibling"), drawn("nextElementSibling")];
  const ad = document.querySelector(".lb_slot_mob_in_article_1").getBoundingClientRect();
  return {
    main: box("main"),
    start: box("[data-article-body-start]"),
    mobile: box(".lb_slot_mob_in_article_1"),
    rail: box(".lb_slot_desk_rail_top"),
    clearAbovePx: before ? ad.top - before.bottom : 0,
    // The article may end with the ad. Then the sources list follows its container.
    clearBelowPx: after ? after.top - ad.bottom : 1e9,
  };
})()`;

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}
interface Slots {
  readonly main: Box;
  readonly start: Box;
  readonly mobile: Box;
  readonly rail: Box;
  readonly clearAbovePx: number;
  readonly clearBelowPx: number;
}

const canRun = findBrowser() !== undefined;
describe("Layout in a real browser (T-22 / T-32 / T-34)", { skip: !canRun && !process.env["CI"] && "no Chrome or Edge installed" }, () => {
  let dist: string;
  let site: Awaited<ReturnType<typeof serveDist>>;
  let browser: Browser;
  let tab: Tab;
  /** Pages compiled with ads, served without the calculators. */
  const signedHtml = new Map<string, string>();
  let signedServer: http.Server;
  let signedOrigin: string;

  before(async () => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), "lb-layout-site-"));
    await buildSite({ repoRoot: process.cwd(), outDir: dist });
    site = await serveDist(dist);
    signedServer = http.createServer((req, res) => {
      const html = signedHtml.get(req.url ?? "");
      res.writeHead(html === undefined ? 404 : 200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    });
    await new Promise<void>((resolve) => signedServer.listen(0, "127.0.0.1", resolve));
    const address = signedServer.address();
    assert.ok(address !== null && typeof address !== "string");
    signedOrigin = `http://127.0.0.1:${address.port}`;
    browser = await launchBrowser();
    tab = await browser.newTab();
  });
  after(async () => {
    tab?.close();
    await browser?.close();
    site?.close();
    signedServer?.close();
    if (dist) fs.rmSync(dist, { recursive: true, force: true });
  });

  it("moves nothing while loading and scrolling, and cuts nothing off at the side (T-22)", async () => {
    for (const width of WIDTHS) {
      await tab.setViewport(width, 800);
      for (const page of PAGES) {
        await tab.navigate(`${site.origin}${page.urlPath}`);
        const { shift, cutOff } = (await tab.evaluate(SCROLL_AND_MEASURE)) as { shift: number; cutOff: readonly string[] };
        assert.equal(shift, 0, `${page.urlPath} shifts at ${width}px`);
        assert.deepEqual(cutOff, [], `${page.urlPath} is cut off at ${width}px`);
      }
    }
  });

  it("would notice a layout shift", async () => {
    signedHtml.set("/shift", `<!DOCTYPE html><body><p>Text</p><script>window.scriptRan = true; const move = () => document.body.prepend(Object.assign(document.createElement("div"), { style: "height:200px" })); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(move, 100)))</script>`);
    await tab.navigate(`${signedOrigin}/shift`);
    // The text moves after it was first drawn: a move before that is not a shift.
    const { shift } = (await tab.evaluate(`new Promise((r) => setTimeout(r, 400)).then(() => ${SCROLL_AND_MEASURE})`)) as { shift: number };
    assert.ok(shift > 0);
  });

  it("shows all text, tables and links with JavaScript turned off (T-32)", async () => {
    await tab.setViewport(390, 800);
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
    try {
      await tab.navigate(`${signedOrigin}/shift`);
      assert.equal(((await tab.evaluate(VISIBLE_WITHOUT_SCRIPT)) as { scriptRan: boolean }).scriptRan, false, "page scripts are off");
      for (const page of PAGES) {
        await tab.navigate(`${site.origin}${page.urlPath}`);
        const seen = (await tab.evaluate(VISIBLE_WITHOUT_SCRIPT)) as { paragraphs: string[]; tableRows: number; links: number };
        const blocks = articleBlocks(page);
        for (const block of blocks) if (block.kind === "paragraph") assert.ok(seen.paragraphs.includes(block.text), `${page.urlPath} hides "${block.text.slice(0, 50)}"`);
        const rows = blocks.reduce((n, b) => n + (b.kind === "table" ? b.rows.length : 0), page.calculator?.fallbackRows.length ?? 0);
        assert.equal(seen.tableRows, rows, page.urlPath);
        assert.ok(seen.links >= 5, page.urlPath);
      }
    } finally {
      await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    }
  });

  it("places ad units where the slot plan says, on every page that could be signed (T-34)", async () => {
    const ctx = createEphemeralSigningContext();
    const [mobileSlot, railSlot] = STANDARD_PAGE_AD_SLOTS;
    for (const source of [...ALL_UTILITY_PAGES, ...STEP0_NEWS_PAGES]) {
      const { page, compiled } = compileAndSignPage(ctx, source);
      assert.equal(compiled.adSlotsEmitted, 2, source.urlPath);
      signedHtml.set(page.urlPath, compiled.html);
      for (const [width, height] of [[320, 640], [1023, 768], [1024, 768], [1280, 700]] as const) {
        const at = `${page.urlPath} at ${width}x${height}`;
        await tab.setViewport(width, height);
        await tab.navigate(`${signedOrigin}${page.urlPath}`);
        const s = (await tab.evaluate(SLOTS)) as Slots;
        const mobile = width < 1024;
        const estimate = estimateMainHeightPx(page, articleBlocks(page), mobile ? "mobile" : "desktop");
        assert.ok(estimate <= s.main.height, `${at}: the density budget assumes ${estimate}px, but the page is ${s.main.height}px`);
        assert.deepEqual([s.mobile.width, s.mobile.height], mobile ? [mobileSlot!.widthPx, mobileSlot!.heightPx] : [0, 0], at);
        // D18: a desktop viewport under 720px tall shows no unit at all.
        assert.deepEqual([s.rail.width, s.rail.height], !mobile && height >= 720 ? [railSlot!.widthPx, railSlot!.heightPx] : [0, 0], at);
        if (mobile) {
          assert.ok(
            (s.mobile.height + AD_LABEL_HEIGHT_PX) / s.main.height <= MAX_MOBILE_AD_DENSITY,
            `${at}: measured mobile ad density exceeded ${MAX_MOBILE_AD_DENSITY}`,
          );
          assert.ok(s.mobile.top - s.start.top >= 640, `${at}: the ad is ${s.mobile.top - s.start.top}px below the article start`);
          assert.ok(s.mobile.top >= height, `${at}: the ad is above the fold`);
          assert.ok(s.clearAbovePx >= 48 && s.clearBelowPx >= 48, `${at}: ${s.clearAbovePx}px above and ${s.clearBelowPx}px below`);
        } else if (height >= 720) {
          assert.ok(
            (s.rail.height + AD_LABEL_HEIGHT_PX) / s.main.height <= MAX_DESKTOP_AD_DENSITY,
            `${at}: measured desktop ad density exceeded ${MAX_DESKTOP_AD_DENSITY}`,
          );
        }
      }
    }
  });

  it("keeps a filled unit's size after the window is resized, holds CLS=0 in filled and unfilled states, and collapses only an unfilled unit below the fold (D54 / A1)", async () => {
    const { urlPath } = ALL_UTILITY_PAGES[0]!;
    const lock = (state: string): string => `document.documentElement.setAttribute("data-apx-bp", "${state}")`;
    await tab.setViewport(1100, 800);
    await tab.navigate(`${signedOrigin}${urlPath}`);
    await tab.evaluate(lock("desktop"));
    await tab.setViewport(900, 800);
    const resized = (await tab.evaluate(SLOTS)) as Slots;
    assert.deepEqual([resized.rail.width, resized.rail.height, resized.mobile.width], [300, 250, 0]);

    // Mobile unfilled below-the-fold unit collapses cleanly with CLS = 0
    await tab.setViewport(390, 800);
    await tab.navigate(`${signedOrigin}${urlPath}`);
    await tab.evaluate(lock("mobile"));
    await tab.evaluate(`document.querySelector(".lb_slot_mob_in_article_1").setAttribute("data-ad-status", "unfilled")`);
    const mobileUnfilled = (await tab.evaluate(SCROLL_AND_MEASURE)) as { shift: number };
    assert.equal(mobileUnfilled.shift, 0, "the unit collapses before it comes into view");
    assert.equal(await tab.evaluate(`document.querySelector(".lb_ad_box_mob_in_article_1").getClientRects().length`), 0, "the label goes with the unit");

    // Mobile filled ad state: injecting a 300x250 creative inside reserved box causes CLS = 0
    await tab.setViewport(390, 800);
    await tab.navigate(`${signedOrigin}${urlPath}`);
    await tab.evaluate(lock("mobile"));
    await tab.evaluate(`(() => {
      const ins = document.querySelector(".lb_slot_mob_in_article_1");
      ins.setAttribute("data-ad-status", "filled");
      const creative = document.createElement("div");
      creative.style.cssText = "width:300px;height:250px;background:#ddd;";
      ins.appendChild(creative);
    })()`);
    const mobileFilled = (await tab.evaluate(SCROLL_AND_MEASURE)) as { shift: number };
    assert.equal(mobileFilled.shift, 0, "mobile filled ad shifted layout");

    // Desktop filled ad state: injecting a 300x250 creative into ATF rail causes CLS = 0
    await tab.setViewport(1280, 800);
    await tab.navigate(`${signedOrigin}${urlPath}`);
    await tab.evaluate(lock("desktop"));
    await tab.evaluate(`(() => {
      const ins = document.querySelector(".lb_slot_desk_rail_top");
      ins.setAttribute("data-ad-status", "filled");
      const creative = document.createElement("div");
      creative.style.cssText = "width:300px;height:250px;background:#ddd;";
      ins.appendChild(creative);
    })()`);
    const desktopFilled = (await tab.evaluate(SCROLL_AND_MEASURE)) as { shift: number };
    assert.equal(desktopFilled.shift, 0, "desktop filled rail ad shifted layout");

    // Desktop unfilled ATF rail MUST NOT collapse and MUST keep CLS = 0
    await tab.setViewport(1280, 800);
    await tab.navigate(`${signedOrigin}${urlPath}`);
    await tab.evaluate(lock("desktop"));
    await tab.evaluate(`document.querySelector(".lb_slot_desk_rail_top").setAttribute("data-ad-status", "unfilled")`);
    const desktopUnfilled = (await tab.evaluate(SCROLL_AND_MEASURE)) as { shift: number };
    assert.equal(desktopUnfilled.shift, 0, "desktop unfilled ATF rail shifted layout");
    const railAfterUnfilled = (await tab.evaluate(SLOTS)) as Slots;
    assert.deepEqual([railAfterUnfilled.rail.width, railAfterUnfilled.rail.height], [300, 250], "unfilled ATF desktop rail must never collapse");
  });
});
