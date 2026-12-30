/** RSS 2.0 and Atom. */
import type { SourceEntry } from "../registry.ts";
import { adapterResult, cleanTitle, officialUrl, utcOf, type AdapterResult, type FoundItem } from "./found.ts";
import { childText, childrenNamed, parseXml, textOfNode } from "./xml.ts";

export function readFeed(bytes: Uint8Array, source: Pick<SourceEntry, "url" | "allowedHosts">): AdapterResult {
  const root = parseXml(bytes);
  const isAtom = root.name === "feed";
  if (!isAtom && root.name !== "rss") throw new Error(`<${root.name}> is not a feed`);
  const entries = isAtom ? childrenNamed(root, "entry") : childrenNamed(root, "channel").flatMap((c) => childrenNamed(c, "item"));
  const items = entries.flatMap((entry): readonly FoundItem[] => {
    const id = childText(entry, isAtom ? "id" : "guid");
    const link = isAtom ? (childrenNamed(entry, "link")[0]?.attributes["href"] ?? "") : childText(entry, "link");
    // Some feeds print a broken link beside a good permalink. An item with neither cannot be read again, so it is left out.
    const url = [link, id].map((u) => officialUrl(u, source.url, source.allowedHosts)).find((u) => u !== null);
    const title = cleanTitle(textOfNode(childrenNamed(entry, "title")[0]));
    if (!url || title === "") return [];
    // CMS prints "Thu, 12/17/2026 - 16:06".
    const stamp = (isAtom ? childText(entry, "published") || childText(entry, "updated") : childText(entry, "pubDate")).replace(/^\w{3}, (\d\d)\/(\d\d)\/(\d{4}) - (\d\d:\d\d)$/, "$3-$1-$2T$4:00-05:00");
    const claimedUtc = utcOf(stamp);
    return [{ externalId: id || url, title, url, claimedUtc }];
  });
  return adapterResult(items);
}
