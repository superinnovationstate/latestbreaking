/** News lists that exist only as a web page: a link that matches the source's pattern, and the date printed near it. */
import { parseLongDate } from "../facts.ts";
import type { SourceEntry } from "../registry.ts";
import { stripTags } from "../text.ts";
import { adapterResult, cleanTitle, officialUrl, utcOf, type AdapterResult, type FoundItem } from "./found.ts";

const SHORT_MONTHS: Readonly<Record<string, string>> = { "Jan.": "January", "Feb.": "February", "Mar.": "March", "Apr.": "April", "Aug.": "August", "Sept.": "September", "Oct.": "October", "Nov.": "November", "Dec.": "December" };

/** How much of the page around a link can hold its date. */
const NEAR = 20_000;

function printedDate(html: string): string | null {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\b(?:Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\./g, (m) => SHORT_MONTHS[m]!);
  const day = parseLongDate(text);
  return day === null ? null : utcOf(day);
}

export function readHtmlList(bytes: Uint8Array, source: Pick<SourceEntry, "url" | "allowedHosts" | "list">): AdapterResult {
  if (!source.list) throw new Error("An html_list source needs a link pattern");
  const html = stripTags(new TextDecoder("utf-8").decode(bytes), ["script", "style"], "");
  const { path, dateIs } = source.list;
  const wanted = new RegExp(path);
  const openLinkRe = /<a\b([^>]*)>/gi;
  const closeLinkRe = /<\/a>/gi;
  const hrefRe = /\bhref="([^"]+)"/i;
  const links: { readonly url: string; readonly title: string; readonly start: number; readonly end: number }[] = [];
  for (;;) {
    const open = openLinkRe.exec(html);
    if (!open) break;
    const href = hrefRe.exec(open[1]!);
    if (!href) continue;
    closeLinkRe.lastIndex = open.index + open[0].length;
    const close = closeLinkRe.exec(html);
    if (!close) break;
    const end = close.index + close[0].length;
    openLinkRe.lastIndex = end;
    const url = officialUrl(href[1]!, source.url, source.allowedHosts);
    const title = cleanTitle(html.slice(open.index + open[0].length, close.index));
    if (url !== null && title !== "" && wanted.test(new URL(url).pathname)) links.push({ url, title, start: open.index, end });
  }
  // A redesigned page that no longer matches must fail loudly, not read as a quiet day.
  if (links.length === 0) throw new Error("No link on the page matches the source's pattern");
  const items = links.map((link, i): FoundItem => {
    const near =
      dateIs === "after"
        ? html.slice(link.end, Math.min(links[i + 1]?.start ?? html.length, link.end + NEAR))
        : html.slice(Math.max(links[i - 1]?.end ?? 0, link.start - NEAR), link.start);
    return { externalId: link.url, title: link.title, url: link.url, claimedUtc: printedDate(near) };
  });
  return adapterResult([...new Map(items.map((i) => [i.externalId, i])).values()]);
}
