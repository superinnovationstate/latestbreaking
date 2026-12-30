#!/usr/bin/env node
/**
 * Gives a new "updated" date to every page whose content has changed, and to no other page.
 *
 *   node scripts/update-page-dates.ts          write content/page-dates.json
 *   node scripts/update-page-dates.ts --check  only name the pages that need a new date
 */
import fs from "node:fs";
import { getAllStep0Pages } from "../packages/compiler/src/content/wave1Catalog.ts";
import { contentHash, PAGE_DATES_FILE, readPageDates, type PageDates } from "../packages/compiler/src/pageDates.ts";
import type { PageSourceDocument } from "../packages/contracts/src/types.ts";
import { runCli } from "./lib/cli.ts";

export function nextPageDates(
  pages: readonly PageSourceDocument[],
  recorded: Readonly<Record<string, PageDates>>,
  nowUtc: string,
): { readonly dates: Readonly<Record<string, PageDates>>; readonly changed: readonly string[] } {
  // A brief carries its own dates in its file.
  const entries = pages.filter((p) => p.plane !== "editorial_dispatch").map((page) => {
    const contentSha256 = contentHash(page);
    const before = recorded[page.urlPath];
    const same = before?.contentSha256 === contentSha256;
    return [page.urlPath, same ? before : { contentSha256, publishedUtc: before?.publishedUtc ?? nowUtc, updatedUtc: nowUtc }, same] as const;
  });
  return {
    dates: Object.fromEntries(entries.map(([urlPath, dates]) => [urlPath, dates])),
    changed: entries.filter(([, , same]) => !same).map(([urlPath]) => urlPath),
  };
}

if (import.meta.main) {
  await runCli("Usage: node scripts/update-page-dates.ts [--check]", () => {
    const nowUtc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const recorded = fs.existsSync(PAGE_DATES_FILE) ? readPageDates() : {};
    const { dates, changed } = nextPageDates(getAllStep0Pages(), recorded, nowUtc);
    if (process.argv.includes("--check")) {
      if (changed.length > 0) throw new Error(`Changed since their recorded date:\n  ${changed.join("\n  ")}\nRun node scripts/update-page-dates.ts`);
      console.log("Every page still matches its recorded date.");
      return;
    }
    fs.writeFileSync(PAGE_DATES_FILE, `${JSON.stringify(dates, null, 2)}\n`);
    console.log(changed.length === 0 ? "No page changed." : `Dated ${nowUtc}:\n  ${changed.join("\n  ")}`);
  });
}
