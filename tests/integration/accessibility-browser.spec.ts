/**
 * Names, structure, contrast, target size, keyboard order, errors and announcements, measured in a real Chrome
 * or Edge on every page and in every calculator (WCAG 2.2 AA). It finds what a script can find. It does not
 * replace a person with a screen reader.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import { buildSite, getAllStep0Pages, STEP0_NEWS_PAGES } from "../../packages/compiler/src/index.ts";
import { findBrowser, launchBrowser, serveDist, type Browser, type Tab } from "../../scripts/lib/browser.ts";

/** Returns a sentence for each problem on the page. */
const FIND_PROBLEMS = `(() => {
  const problems = [];
  const all = (selector) => [...document.querySelectorAll(selector)];
  const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " '" + (e.textContent ?? "").trim().slice(0, 40) + "'";

  // Contrast: 4.5 for text, 3 for large text and for the edge of a form control.
  const rgba = (css) => css.match(/[0-9.]+/g).map(Number);
  const light = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (e) => {
    for (; e; e = e.parentElement) {
      const color = rgba(getComputedStyle(e).backgroundColor);
      if (color.length < 4 || color[3] > 0) return color;
    }
    return [255, 255, 255];
  };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const e of all("body *")) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const style = getComputedStyle(e);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const ratio = contrast(rgba(style.color), behind(e));
    if (ratio < (large ? 3 : 4.5)) problems.push("contrast " + ratio.toFixed(2) + " on " + name(e));
  }
  for (const e of all("input, select")) {
    const ratio = contrast(rgba(getComputedStyle(e).borderTopColor), behind(e.parentElement));
    if (ratio < 3) problems.push("edge contrast " + ratio.toFixed(2) + " on " + name(e));
  }

  // Structure.
  const levels = all("h1, h2, h3, h4").map((h) => Number(h.tagName[1]));
  if (levels.some((level, i) => i > 0 && level - levels[i - 1] > 1)) problems.push("a heading level is skipped");
  const ids = all("[id]").map((e) => e.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push("id " + id + " is used twice");
  if (!document.documentElement.lang) problems.push("no language");
  if (!document.title) problems.push("no title");
  for (const e of all("[aria-labelledby], [aria-describedby]")) {
    for (const id of (e.getAttribute("aria-labelledby") ?? e.getAttribute("aria-describedby")).split(" ")) {
      if (!document.getElementById(id)) problems.push(name(e) + " points to missing #" + id);
    }
  }
  for (const table of all("table")) {
    if (!table.caption?.textContent.trim()) problems.push("a table has no caption");
    if (!table.querySelector("th[scope]")) problems.push("a table has no header cells");
  }

  // Targets of at least 24 by 24 pixels, except links inside a sentence or a list entry.
  for (const e of all("a, button, summary, input, select")) {
    const box = e.getBoundingClientRect();
    if (shown(e) && !e.closest("p, li, .lb-skip") && (box.width < 24 || box.height < 24)) {
      problems.push("target " + Math.round(box.width) + "x" + Math.round(box.height) + " for " + name(e));
    }
  }

  // Anything that scrolls sideways has to be reachable and named.
  for (const e of all("body *")) {
    if (!/auto|scroll/.test(getComputedStyle(e).overflowX) || e.scrollWidth <= e.clientWidth + 1) continue;
    if (e.tabIndex < 0 || !e.getAttribute("aria-label")) problems.push("the keyboard cannot scroll " + name(e));
  }
  return problems;
})()`;

/** What has the keyboard, and whether a sighted keyboard user can tell. */
const FOCUSED = `(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const style = getComputedStyle(e);
  const box = e.getBoundingClientRect();
  const order = [...document.querySelectorAll("*")].indexOf(e);
  return { id: e.id, text: (e.textContent ?? "").trim().slice(0, 60), tag: e.tagName, order, outlined: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2, onScreen: box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight };
})()`;

interface Focused {
  readonly id: string;
  readonly text: string;
  readonly tag: string;
  readonly order: number;
  readonly outlined: boolean;
  readonly onScreen: boolean;
}

interface NamedNode {
  readonly role: string;
  readonly name: string;
  readonly description: string;
  readonly invalid: boolean;
}

const canRun = findBrowser() !== undefined;
describe("Accessibility in a real browser", { skip: !canRun && !process.env["CI"] && "no Chrome or Edge installed" }, () => {
  let dist: string;
  let site: Awaited<ReturnType<typeof serveDist>>;
  let browser: Browser;
  let tab: Tab;

  before(async () => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), "lb-a11y-site-"));
    await buildSite({ repoRoot: process.cwd(), outDir: dist });
    site = await serveDist(dist);
    browser = await launchBrowser();
    tab = await browser.newTab();
    await tab.send("Accessibility.enable");
  });
  after(async () => {
    tab?.close();
    await browser?.close();
    site?.close();
    if (dist) fs.rmSync(dist, { recursive: true, force: true });
  });

  async function press(key: "Tab" | "Enter"): Promise<void> {
    const code = key === "Tab" ? 9 : 13;
    await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code, ...(key === "Enter" ? { text: "\r" } : {}) });
    await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
  }
  const focused = async (): Promise<Focused | null> => (await tab.evaluate(FOCUSED)) as Focused | null;

  /** The browser's own accessibility tree, which is what a screen reader receives. */
  async function accessibilityTree(): Promise<readonly NamedNode[]> {
    type Value = { readonly value?: unknown } | undefined;
    type Node = { readonly ignored: boolean; readonly role: Value; readonly name: Value; readonly description: Value; readonly properties?: readonly { readonly name: string; readonly value: Value }[] };
    const { nodes } = (await tab.send("Accessibility.getFullAXTree")) as { readonly nodes: readonly Node[] };
    return nodes
      .filter((n) => !n.ignored)
      .map((n) => ({
        role: String(n.role?.value ?? ""),
        name: String(n.name?.value ?? ""),
        description: String(n.description?.value ?? ""),
        invalid: n.properties?.find((p) => p.name === "invalid")?.value?.value === "true",
      }));
  }

  it("finds no contrast, structure, target or scrolling problem on any page, on a phone or a desktop", async () => {
    for (const width of [320, 1280]) {
      await tab.setViewport(width, 900);
      for (const page of getAllStep0Pages()) {
        await tab.navigate(`${site.origin}${page.urlPath}`);
        assert.deepEqual(await tab.evaluate(FIND_PROBLEMS), [], `${page.urlPath} at ${width}px`);
      }
    }
  });

  it("gives every link, control, frame and region on every page a name", async () => {
    await tab.setViewport(1280, 900);
    for (const page of getAllStep0Pages()) {
      await tab.navigate(`${site.origin}${page.urlPath}`);
      const nodes = await accessibilityTree();
      const needName = nodes.filter((n) => /^(link|button|textbox|combobox|Iframe|region|navigation|image)$/.test(n.role));
      assert.ok(needName.length > 5, page.urlPath);
      assert.deepEqual(needName.filter((n) => n.name.trim() === ""), [], page.urlPath);
      const landmarks = nodes.map((n) => n.role);
      for (const role of ["banner", "main", "contentinfo"]) assert.equal(landmarks.filter((r) => r === role).length, 1, `${page.urlPath}: ${role}`);
      const navigations = nodes.filter((n) => n.role === "navigation").map((n) => n.name);
      assert.deepEqual(navigations, page.cohort === "neutral" ? ["Primary"] : ["Primary", "Breadcrumb"], page.urlPath);
    }
  });

  it("lets a keyboard user skip the navigation, and shows where the keyboard is at every stop", async () => {
    await tab.setViewport(390, 800);
    for (const urlPath of ["/", "/tools/", "/tools/federal-income-tax-brackets", STEP0_NEWS_PAGES[0]!.urlPath, "/privacy"]) {
      await tab.navigate(`${site.origin}${urlPath}`);
      await press("Tab");
      const first = await focused();
      assert.deepEqual([first?.text, first?.onScreen], ["Skip to main content", true], urlPath);
      await press("Enter");
      assert.equal((await focused())?.id, "main-content", urlPath);

      await tab.navigate(`${site.origin}${urlPath}`);
      let last = -1;
      let stops = 0;
      for (await press("Tab"); ; await press("Tab"), stops++) {
        const stop = await focused();
        // The keyboard leaves the page, or goes on inside the calculator's frame, which the next test covers.
        if (stop === null || stop.order <= last || stop.tag === "IFRAME") break;
        assert.ok(stop.outlined && stop.onScreen, `${urlPath}: nothing shows that '${stop.text}' has the keyboard`);
        last = stop.order;
      }
      assert.ok(stops >= 8, `${urlPath} has only ${stops} stops`);
    }
  });

  it("names every calculator field by its visible label, in the order it is shown", async () => {
    await tab.setViewport(390, 1400);
    for (const [slug, calculator] of Object.entries(CALCULATORS)) {
      await tab.navigate(`${site.origin}/tools/calc/${slug}/frame.html`);
      assert.deepEqual(await tab.evaluate(FIND_PROBLEMS), [], slug);
      const controls = (await accessibilityTree()).filter((n) => /^(textbox|combobox)$/.test(n.role));
      assert.deepEqual(controls.map((n) => [n.role, n.name]), calculator.fields.map((f) => [f.kind === "select" ? "combobox" : "textbox", f.label]), slug);
      for (const field of calculator.fields) {
        await press("Tab");
        const stop = await focused();
        assert.deepEqual([stop?.id, stop?.outlined], [field.id, true], slug);
      }
    }
  });

  it("marks the one wrong field, says how to fix it, and announces that once typing stops", async () => {
    const type = (id: string, value: string): string => `(() => {
      const control = document.getElementById(${JSON.stringify(id)});
      control.value = ${JSON.stringify(value)};
      control.dispatchEvent(new Event("input", { bubbles: true }));
    })()`;
    const announced = `new Promise((done) => {
      const status = document.querySelector("[role=status]");
      const before = status.textContent;
      setTimeout(() => done([before, status.textContent]), 900);
    })`;
    for (const [i, [slug, calculator]] of Object.entries(CALCULATORS).entries()) {
      await tab.navigate(`${site.origin}/tools/calc/${slug}/frame.html`);
      const field = calculator.fields.findLast((f) => f.kind === "number")!;
      await tab.evaluate(type(field.id, "abc"));
      const wrong = (await accessibilityTree()).filter((n) => n.invalid);
      assert.equal(wrong.length, 1, slug);
      assert.equal(wrong[0]!.name, field.label);
      assert.match(wrong[0]!.description, /: enter a/, slug);
      assert.deepEqual(await tab.evaluate(FIND_PROBLEMS), [], `${slug} with an error`);
      // All 30 share the code that speaks, so waiting for three of them is enough.
      if (i >= 3) continue;
      const [atOnce, afterPause] = (await tab.evaluate(announced)) as readonly [string, string];
      assert.equal(atOnce, "", `${slug} speaks over the typing`);
      assert.equal(afterPause, wrong[0]!.description, slug);

      await tab.evaluate(type(field.id, field.defaultValue));
      assert.equal((await accessibilityTree()).filter((n) => n.invalid).length, 0, slug);
      const [, result] = (await tab.evaluate(announced)) as readonly [string, string];
      const main = calculator.compute(Object.fromEntries(calculator.fields.map((f) => [f.id, f.defaultValue]))).filter((r) => r.highlight);
      assert.equal(result, main.map((r) => `${r.label}: ${r.value}`).join(". "), slug);
    }
  });

  it("would notice each kind of problem", async () => {
    const page = `<!DOCTYPE html><html><title></title><body><h1>A</h1><h3 id="x">B</h3><p id="x" style="color:#aaa">pale</p>
      <button style="width:10px;height:10px;padding:0;overflow:hidden;color:#000">b</button><table><tr><td>1</td></tr></table>
      <div style="width:100px;overflow-x:auto"><div style="width:300px">wide</div></div><input style="border:1px solid #ddd" aria-describedby="none">`;
    await tab.navigate(`data:text/html,${encodeURIComponent(page)}`);
    const problems = ((await tab.evaluate(FIND_PROBLEMS)) as readonly string[]).join("\n");
    for (const expected of [/^contrast 2/m, /edge contrast/, /heading level/, /id x is used twice/, /no language/, /missing #none/, /no caption/, /no header cells/, /target 10x10/, /cannot scroll/]) {
      assert.match(problems, expected);
    }
  });
});
