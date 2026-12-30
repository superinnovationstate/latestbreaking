/**
 * T-61 calculator function and privacy, in a real Chrome or Edge under the Worker's own CSP and SRI.
 * Firefox and WebKit are not measured (SPEC_AMENDMENT_2026-12-23 B5).
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import { ALL_UTILITY_PAGES, buildSite } from "../../packages/compiler/src/index.ts";
import { findBrowser, launchBrowser, serveDist, type Browser, type ProtocolEvent, type Tab } from "../../scripts/lib/browser.ts";

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await read();
    if (value !== undefined) return value;
    await pause(25);
  }
  throw new Error(`Timed out: ${what}`);
}

/** Stands in for an ad script in the page: it listens, and it tries to read the frame. */
const SPY = `(() => {
  window.heard = [];
  addEventListener("message", (e) => window.heard.push(String(e.data)));
  document.querySelector("iframe.lb-calc-frame").scrollIntoView();
})()`;

/** Everything the page can see or store. */
const PAGE_VIEW = `(async () => {
  const frame = document.querySelector("iframe.lb-calc-frame");
  let inside = null;
  try { inside = frame.contentDocument ?? frame.contentWindow.document; } catch (e) { inside = null; }
  return {
    insideFrame: inside === null ? null : "readable",
    heard: window.heard,
    seen: [
      document.documentElement.outerHTML, document.URL, JSON.stringify(history.state), document.cookie, frame.src,
      JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }),
      JSON.stringify(await caches.keys().catch(() => [])),
      JSON.stringify((await indexedDB.databases()).map((d) => d.name)),
      JSON.stringify((await navigator.serviceWorker?.getRegistrations().catch(() => []) ?? []).length),
    ].join("\\n"),
  };
})()`;

const setFields = (values: Readonly<Record<string, string>>): string => `(() => {
  for (const [id, value] of Object.entries(${JSON.stringify(values)})) {
    const control = document.getElementById(id);
    control.value = value;
    control.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const text = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent);
  const labels = text("dt");
  return { rows: text("dd").map((value, i) => [labels[i], value]), error: document.querySelector(".lb-error").textContent };
})()`;

/** Every way a page can send data out, except navigating itself. */
const sendEverywhere = (origin: string): string => `(async () => {
  const to = (route) => ${JSON.stringify(origin)} + route;
  const quiet = async (run) => { try { await run(); } catch {} };
  const add = (tag, attributes) => document.body.append(Object.assign(document.createElement(tag), attributes));
  await quiet(() => fetch(to("/fetch"), { mode: "no-cors" }));
  await quiet(() => navigator.sendBeacon(to("/beacon"), "x"));
  await quiet(() => new WebSocket(to("/socket").replace("http", "ws")));
  await quiet(() => add("img", { src: to("/img") }));
  await quiet(() => add("script", { src: to("/script") }));
  await quiet(() => add("link", { rel: "stylesheet", href: to("/style") }));
  await quiet(() => add("iframe", { src: to("/frame") }));
  await quiet(() => localStorage.setItem("leak", "x"));
  parent.postMessage("leak", "*");
  await new Promise((resolve) => setTimeout(resolve, 150));
})()`;
const navigateTo = (url: string): string => `setTimeout(() => { location.href = ${JSON.stringify(url)}; }, 0)`;

interface FrameState {
  readonly rows: readonly (readonly [string, string])[];
  readonly error: string;
}
interface PageView {
  readonly insideFrame: string | null;
  readonly heard: readonly string[];
  readonly seen: string;
}

const canRun = findBrowser() !== undefined;
// CI has Chrome, so a missing browser there is a failure and not a reason to skip.
describe("Calculators in a real browser (T-61)", { skip: !canRun && !process.env["CI"] && "no Chrome or Edge installed" }, () => {
  let dist: string;
  let site: Awaited<ReturnType<typeof serveDist>>;
  let browser: Browser;
  let tab: Tab;
  const events: ProtocolEvent[] = [];
  const outsideHits: string[] = [];
  let outside: http.Server;
  let outsideOrigin: string;

  before(async () => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), "lb-browser-site-"));
    await buildSite({ repoRoot: process.cwd(), outDir: dist });
    site = await serveDist(dist);
    outside = http.createServer((req, res) => {
      outsideHits.push(req.url ?? "");
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" }).end();
    });
    await new Promise<void>((resolve) => outside.listen(0, "127.0.0.1", resolve));
    const address = outside.address();
    assert.ok(address !== null && typeof address !== "string");
    outsideOrigin = `http://127.0.0.1:${address.port}`;
    browser = await launchBrowser();
    tab = await browser.newTab();
    tab.onEvent = (event) => {
      events.push(event);
      if (event.method !== "Target.attachedToTarget") return;
      const sessionId = event.params["sessionId"];
      if (typeof sessionId !== "string") return;
      for (const domain of ["Network.enable", "Log.enable", "Runtime.enable"]) tab.send(domain, {}, sessionId).catch(() => undefined);
    };
    await tab.send("Network.enable");
    await tab.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await tab.setViewport(412, 900);
  });
  after(async () => {
    tab?.close();
    await browser?.close();
    site?.close();
    outside?.close();
    if (dist) fs.rmSync(dist, { recursive: true, force: true });
  });

  /** Opens a calculator page and returns the session of its sandboxed frame. */
  async function open(slug: string): Promise<string> {
    events.length = 0;
    await tab.navigate(`${site.origin}/tools/${slug}`);
    await tab.evaluate(SPY);
    const session = await until(`${slug}: the frame's process`, () => {
      const attached = events.findLast((e) => {
        const info = e.params["targetInfo"];
        return e.method === "Target.attachedToTarget" && typeof info === "object" && info !== null && "type" in info && info.type === "iframe";
      });
      const id = attached?.params["sessionId"];
      return typeof id === "string" ? id : undefined;
    });
    await until(`${slug}: the first result`, async () => ((await tab.evaluate(`document.querySelectorAll("dd").length`, session)) ? true : undefined));
    return session;
  }

  it("shows the worked examples' exact results, with no CSP, SRI or script error", async () => {
    for (const page of ALL_UTILITY_PAGES) {
      const calculator = CALCULATORS[page.slug]!;
      const session = await open(page.slug);
      const defaults = Object.fromEntries(calculator.fields.map((f) => [f.id, f.defaultValue]));
      // The examples list labels, so the raw inputs are recovered from them.
      const examples = page.workedExamples!.map((example) => ({
        expected: example.outputs,
        inputs: Object.fromEntries(
          calculator.fields.map((f) => {
            const shown = example.inputs.find(([label]) => label === f.label)![1];
            return [f.id, (f.kind === "select" ? f.options.find((o) => o.label === shown)?.value : undefined) ?? shown.replace(/[$,]/g, "")];
          }),
        ),
      }));
      for (const { inputs, expected } of [{ inputs: defaults, expected: calculator.compute(defaults).map((r) => [r.label, r.value] as const) }, ...examples]) {
        const shown = (await tab.evaluate(setFields(inputs), session)) as FrameState;
        assert.deepEqual(shown, { rows: expected, error: "" }, `${page.slug} ${JSON.stringify(inputs)}`);
      }
    }
    assert.deepEqual(tab.consoleErrors, []);
  });

  it("keeps what a reader types out of the page, storage, messages and the network", async () => {
    for (const [slug, calculator] of Object.entries(CALCULATORS)) {
      const session = await open(slug);
      const requestsBefore = events.filter((e) => e.method === "Network.requestWillBeSent").length;
      assert.ok(requestsBefore > 0, "requests are being recorded");
      const canaries = calculator.fields.filter((f) => f.kind === "number").map((f, i) => [f.id, `${7_391_826 + i}.25`] as const);
      assert.ok(canaries.length > 0, slug);
      await tab.evaluate(setFields(Object.fromEntries(canaries)), session);
      assert.equal(await tab.evaluate(`document.getElementById(${JSON.stringify(canaries[0]![0])}).value`, session), canaries[0]![1]);
      await pause(30);
      const view = (await tab.evaluate(PAGE_VIEW)) as PageView;
      assert.equal(view.insideFrame, null, `${slug}: the page can read the frame`);
      assert.deepEqual(view.heard, [], `${slug}: the frame sent a message`);
      const network = events.filter((e) => /^Network\.(requestWillBeSent|webSocketCreated)$/.test(e.method));
      assert.equal(network.length, requestsBefore, `${slug}: typing caused a request`);
      const digits = /7,?391,?8\d\d/;
      assert.ok(!digits.test(view.seen) && !digits.test(JSON.stringify(network)), `${slug}: a typed value left the frame`);
    }
  });

  it("could not send values out even if its code tried, and this test would notice", async () => {
    const session = await open(Object.keys(CALCULATORS)[0]!);
    await tab.evaluate(sendEverywhere(outsideOrigin), session);
    await tab.evaluate(navigateTo(`${outsideOrigin}/navigate`), session).catch(() => undefined);
    await pause(400);
    assert.equal(outsideHits.join(" "), "", "a request left the sandboxed frame");
    assert.deepEqual(((await tab.evaluate(PAGE_VIEW)) as PageView).heard, ["leak"], "the page's listener works");

    // Control: the same code in a page without the Worker's headers does get out, by every route.
    await tab.navigate(`${outsideOrigin}/start`);
    await tab.evaluate(sendEverywhere(outsideOrigin));
    await tab.evaluate(navigateTo(`${outsideOrigin}/navigate`)).catch(() => undefined);
    const routes = ["/beacon", "/fetch", "/frame", "/img", "/navigate", "/script", "/style"];
    await until("the control requests", () => (routes.every((r) => outsideHits.includes(r)) ? true : undefined));
  });

  it("enforces HTTP CSP sandbox opaque origin on direct top-level navigation to frame.html and blocks sibling calculator assets (SEC-05 / T-61)", async () => {
    const slugs = Object.keys(CALCULATORS);
    const firstSlug = slugs[0]!;
    const otherSlug = slugs[1]!;
    const otherDir = path.join(dist, "assets", "tools", "calc", otherSlug);
    const otherFiles = fs.readdirSync(otherDir);
    const otherJs = otherFiles.find((f) => f.endsWith(".js"));
    const otherCss = otherFiles.find((f) => f.endsWith(".css"));
    assert.ok(otherJs && otherCss, `missing sibling assets for ${otherSlug}`);
    const siblingJsUrl = `${site.origin}/tools/calc/${otherSlug}/${otherJs}`;
    const siblingCssUrl = `${site.origin}/tools/calc/${otherSlug}/${otherCss}`;
    const sameOriginImgUrl = `${site.origin}/share.png`;

    // 1. Direct top-level navigation to /tools/calc/{slug}/frame.html (no enclosing <iframe sandbox>)
    const errorsBefore = tab.consoleErrors.length;
    events.length = 0;
    await tab.navigate(`${site.origin}/tools/calc/${firstSlug}/frame.html`);
    await until("direct frame first result", async () => ((await tab.evaluate(`document.querySelectorAll("dd").length`)) ? true : undefined));
    const directState = (await tab.evaluate(`(() => {
      let storageBlocked = false;
      try { void window.localStorage; } catch { storageBlocked = true; }
      return { origin: window.origin, storageBlocked, results: document.querySelectorAll("dd").length };
    })()`)) as { origin: string; storageBlocked: boolean; results: number };
    assert.equal(directState.origin, "null", "HTTP CSP sandbox allow-scripts must force an opaque origin on direct navigation");
    assert.equal(directState.storageBlocked, true, "opaque origin must block localStorage");
    assert.ok(directState.results > 0, "direct frame still computes outputs cleanly");
    assert.equal(tab.consoleErrors.length, errorsBefore, "direct frame navigation produced console errors");

    // 2. Directory-scoped script-src / style-src and img-src 'none' must block sibling calculator assets and same-origin images
    const responsesBefore = events.filter((e) => e.method === "Network.responseReceived").length;
    const violations = (await tab.evaluate(`(async () => {
      const seen = [];
      document.addEventListener("securitypolicyviolation", (e) => seen.push({ directive: e.effectiveDirective, uri: e.blockedURI }));
      const add = (tag, attrs) => document.body.append(Object.assign(document.createElement(tag), attrs));
      add("script", { src: ${JSON.stringify(siblingJsUrl)} });
      add("link", { rel: "stylesheet", href: ${JSON.stringify(siblingCssUrl)} });
      add("img", { src: ${JSON.stringify(sameOriginImgUrl)} });
      await new Promise((r) => setTimeout(r, 250));
      return seen;
    })()`)) as ReadonlyArray<{ readonly directive: string; readonly uri: string }>;
    const receivedUrls = events
      .filter((e) => e.method === "Network.responseReceived")
      .slice(responsesBefore)
      .map((e) => {
        const res = e.params["response"];
        return typeof res === "object" && res !== null && "url" in res ? String(res.url) : "";
      });
    assert.ok(!receivedUrls.includes(siblingJsUrl), `directory-scoped script-src failed to block ${siblingJsUrl}`);
    assert.ok(!receivedUrls.includes(siblingCssUrl), `directory-scoped style-src failed to block ${siblingCssUrl}`);
    assert.ok(!receivedUrls.includes(sameOriginImgUrl), `img-src 'none' failed to block ${sameOriginImgUrl}`);
    assert.ok(violations.some((v) => v.uri === siblingJsUrl && v.directive.startsWith("script-src")), `expected script-src CSP violation for ${siblingJsUrl}, got ${JSON.stringify(violations)}`);
    assert.ok(violations.some((v) => v.uri === siblingCssUrl && v.directive.startsWith("style-src")), `expected style-src CSP violation for ${siblingCssUrl}, got ${JSON.stringify(violations)}`);
    assert.ok(violations.some((v) => v.uri === sameOriginImgUrl && v.directive === "img-src"), `expected img-src CSP violation for ${sameOriginImgUrl}, got ${JSON.stringify(violations)}`);
  });
});
