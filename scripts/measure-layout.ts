#!/usr/bin/env node
/**
 * Measures the built pages in a real headless Chrome or Edge (T-34 / D34 / T-58), with no npm package.
 *
 * It serves `dist/` with the Worker's own security headers and drives the browser over the DevTools protocol.
 * For every calculator it finds the tallest state a reader can reach: each option of each select, and the
 * error message. The compiler takes the frame heights from the result (packages/calculators/measured-layout.json).
 * Run it after `pnpm run build:site` when tests/unit/layout.spec.ts says the measurements are out of date,
 * then build again.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CALCULATORS } from "../packages/calculators/src/definitions/index.ts";
import { MEASURED_WIDTHS, type MeasuredCalculator, type MeasuredLayout } from "../packages/calculators/src/frameHeights.ts";
import { layoutSignature } from "../packages/calculators/src/layoutSignature.ts";
import { launchBrowser, serveDist } from "./lib/browser.ts";
import { flagValue, runCli } from "./lib/cli.ts";

/** Tallest document height over every select option (from the defaults) and the error message. */
const TALLEST_STATE = `(() => {
  const height = () => Math.ceil(document.documentElement.getBoundingClientRect().height);
  const fire = (control) => control.dispatchEvent(new Event("input", { bubbles: true }));
  if (document.querySelectorAll("dd").length === 0) throw new Error("the calculator shows no result");
  let tallest = height();
  for (const select of document.querySelectorAll("select")) {
    const initial = select.value;
    for (const option of select.options) {
      select.value = option.value;
      fire(select);
      tallest = Math.max(tallest, height());
    }
    select.value = initial;
    fire(select);
  }
  const number = document.querySelector("input");
  const initial = number.value;
  number.value = "";
  fire(number);
  if (document.querySelector(".lb-error").hidden) throw new Error("an empty field shows no error");
  tallest = Math.max(tallest, height());
  number.value = initial;
  fire(number);
  return tallest;
})()`;

const PAGE_GEOMETRY = `(() => ({
  frameWidth: Math.floor(document.querySelector("iframe.lb-calc-frame").getBoundingClientRect().width),
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
}))()`;

/** Article paragraphs with the 16px margin that separates them. */
const PARAGRAPHS = `[...document.querySelectorAll("[data-article-body-start] > p")].map((p) => ({
  characters: p.textContent.length,
  heightPx: Math.floor(p.getBoundingClientRect().height) + 16,
}))`;

const USAGE = `Usage: node scripts/measure-layout.ts [--out packages/calculators/measured-layout.json]

Needs a finished pnpm run build:site and an installed Chrome or Edge (or CHROME_PATH).`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const out = flagValue(args, "--out") ?? "packages/calculators/measured-layout.json";
    const site = await serveDist(path.resolve("dist"));
    const browser = await launchBrowser();
    try {
      const tab = await browser.newTab();
      const slugs = Object.keys(CALCULATORS);
      const pageGeometry = async (): Promise<{ readonly frameWidth: number; readonly overflow: number }> =>
        (await tab.evaluate(PAGE_GEOMETRY)) as { readonly frameWidth: number; readonly overflow: number };

      // Every utility page has the same columns, so one page gives the frame's width at each page width.
      await tab.navigate(`${site.origin}/tools/${slugs[0]!}`);
      const frameWidths = new Map<number, number>();
      for (const width of MEASURED_WIDTHS) {
        await tab.setViewport(width, 900);
        frameWidths.set(width, (await pageGeometry()).frameWidth);
      }

      const calculators: Record<string, MeasuredCalculator> = {};
      for (const slug of slugs) {
        await tab.navigate(`${site.origin}/tools/${slug}`);
        for (const width of MEASURED_WIDTHS) {
          await tab.setViewport(width, 900);
          const { frameWidth, overflow } = await pageGeometry();
          if (overflow > 0) throw new Error(`${slug} scrolls sideways by ${overflow}px at ${width}px`);
          if (frameWidth !== frameWidths.get(width)) throw new Error(`${slug} has a ${frameWidth}px frame at ${width}px`);
        }
        // The frame's origin is opaque, so the parent cannot look inside. Open it alone at the same widths.
        await tab.navigate(`${site.origin}/tools/calc/${slug}/frame.html`);
        const tallestPx: Record<string, number> = {};
        let previous: number | null = null;
        for (const width of MEASURED_WIDTHS) {
          await tab.setViewport(frameWidths.get(width)!, 900);
          const tallest = await tab.evaluate(TALLEST_STATE);
          if (typeof tallest !== "number") throw new Error(`${slug}: no height`);
          if (tallest !== previous) tallestPx[String(width)] = tallest;
          previous = tallest;
        }
        calculators[slug] = { layoutSignature: layoutSignature(CALCULATORS[slug]!), tallestPx };
        console.log(`${slug.padEnd(40)} ${Object.values(tallestPx).join(" ")}`);
      }
      const measureParagraphs = async (width: number): Promise<MeasuredLayout["paragraphs"]["mobile"]> => {
        await tab.setViewport(width, 900);
        await tab.navigate(`${site.origin}/tools/${slugs[0]!}`);
        return (await tab.evaluate(PARAGRAPHS)) as MeasuredLayout["paragraphs"]["mobile"];
      };
      const paragraphs = { mobile: await measureParagraphs(1023), desktop: await measureParagraphs(1160) };
      if (tab.consoleErrors.length > 0) throw new Error(`Browser errors:\n  ${[...new Set(tab.consoleErrors)].join("\n  ")}`);
      tab.close();
      const layout: MeasuredLayout = {
        browser: browser.version,
        platform: `${os.platform()} ${os.release()}`,
        measuredOnUtcDate: new Date().toISOString().slice(0, 10),
        calculators,
        paragraphs,
      };
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, `${JSON.stringify(layout, null, 2)}\n`);
      console.log(`Measured ${Object.keys(calculators).length} calculators in ${layout.browser} -> ${out}`);
    } finally {
      await browser.close();
      site.close();
    }
  });
}
