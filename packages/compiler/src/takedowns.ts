/**
 * Pages taken down without the owner's key (ops/runbooks/takedown.md). content/takedowns.json names them. Leaving
 * the page out of the build is not enough: its title and lead would live on in lists, feeds and the sitemap. So
 * everything that points to it goes too, and the release tells the Worker to answer 410.
 */
import fs from "node:fs";
import path from "node:path";
import type { ContentBlock, InternalLink, PageSourceDocument } from "../../contracts/src/types.ts";

export const TAKEDOWNS_FILE = path.join(import.meta.dirname, "..", "..", "..", "content", "takedowns.json");

export interface Takedown {
  readonly path: string;
  readonly removedAtUtc: string;
  /** A case number. The file is public, so it never says what was wrong or who asked. */
  readonly case: string;
}

const REMOVABLE_RE = /^\/(?:tools|news)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseTakedowns(input: unknown): readonly Takedown[] {
  const list = typeof input === "object" && input !== null && "takedowns" in input ? input.takedowns : null;
  if (!Array.isArray(list) || list.length > 1_000) throw new Error("content/takedowns.json must hold a list 'takedowns'");
  const takedowns = list.map((item: unknown): Takedown => {
    if (typeof item !== "object" || item === null || Object.keys(item).sort().join() !== "case,path,removedAtUtc") throw new Error("A takedown has exactly path, removedAtUtc and case");
    const { path: urlPath, removedAtUtc, case: caseId } = item as Readonly<Record<string, unknown>>;
    if (typeof urlPath !== "string" || !REMOVABLE_RE.test(urlPath)) throw new Error(`Takedown path '${String(urlPath)}' is not a calculator or news page`);
    if (typeof removedAtUtc !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(removedAtUtc)) throw new Error(`Takedown of ${urlPath} needs a UTC time`);
    if (typeof caseId !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(caseId)) throw new Error(`Takedown of ${urlPath} needs a case number, and no other words`);
    return { path: urlPath, removedAtUtc, case: caseId };
  });
  if (new Set(takedowns.map((t) => t.path)).size !== takedowns.length) throw new Error("A page is listed twice in content/takedowns.json");
  return takedowns;
}

export const loadTakedowns = (file = TAKEDOWNS_FILE): readonly Takedown[] => parseTakedowns(JSON.parse(fs.readFileSync(file, "utf8")));

/** The pages that stay, with every link to a removed page cut. */
export function withoutRemoved(pages: readonly PageSourceDocument[], removed: ReadonlySet<string>): readonly PageSourceDocument[] {
  if (removed.size === 0) return pages;
  const kept = (links: readonly InternalLink[]): readonly InternalLink[] => links.filter((l) => !removed.has(l.href));
  const cut = (block: ContentBlock): ContentBlock => {
    if (block.kind === "link_list") return { ...block, items: kept(block.items) };
    if (block.kind !== "cohort_links" || !block.highlights) return block;
    const [utility, news] = [kept(block.highlights.utility), kept(block.highlights.news)];
    // The home page shows as many pages of one section as of the other (R3.13).
    const count = Math.min(utility.length, news.length);
    return { ...block, highlights: { utility: utility.slice(0, count), news: news.slice(0, count) } };
  };
  return pages
    .filter((p) => !removed.has(p.urlPath))
    .map((p) => ({
      ...p,
      blocks: p.blocks.map(cut),
      ...(p.relatedLinks ? { relatedLinks: kept(p.relatedLinks) } : {}),
      ...(p.crossCohortLinks ? { crossCohortLinks: kept(p.crossCohortLinks) } : {}),
    }));
}
