/** What every adapter returns: typed fields only. The words in them came from outside and are still data. */
import { decodeEntities } from "../text.ts";

export interface FoundItem {
  /** The source's own identifier: a feed guid, a document number, or the address. */
  readonly externalId: string;
  readonly title: string;
  readonly url: string;
  /** When the source says it published this. Our own first-seen time decides, because agencies stamp items early. */
  readonly claimedUtc: string | null;
  /** The Federal Register's document type, such as "Rule". */
  readonly documentType?: string;
  /** Calendar day on which a rule takes effect. */
  readonly effectiveOn?: string;
}

export interface CalendarSlot {
  readonly name: string;
  readonly dueUtc: string;
}

export interface AdapterResult {
  readonly items: readonly FoundItem[];
  readonly slots: readonly CalendarSlot[];
  /** The newest date in the document, for the freshness check. Null when it holds none, which counts as stale. */
  readonly newestUtc: string | null;
}

const MAX_ITEMS = 500;
const MAX_TITLE = 400;

/** One line of plain text, bounded. Titles are shown in reports and compared, never rendered as markup. */
export const cleanTitle = (raw: string): string =>
  decodeEntities(raw.replace(/<[^>]*>/g, " "))
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE);

/** An https address on one of the source's hosts, or null. Old feeds still print http. */
export function officialUrl(printed: string, base: string, allowedHosts: readonly string[]): string | null {
  // BEA has left "https://" out of a link, which would otherwise count as a path on the feed's own host.
  const raw = /^www\.[a-z0-9.-]+\.(?:gov|mil)\//.test(printed) ? `https://${printed}` : printed;
  if (!URL.canParse(raw, base)) return null;
  const url = new URL(raw, base);
  if (url.protocol === "http:") url.protocol = "https:";
  url.hash = "";
  // CMS has printed whole tags inside its links.
  if (/%3C|%3E/i.test(url.pathname)) return null;
  return url.protocol === "https:" && url.username === "" && url.password === "" && url.port === "" && allowedHosts.includes(url.hostname) ? url.href : null;
}

const US_ZONES: Readonly<Record<string, string>> = { EST: "-0500", EDT: "-0400" };

export function utcOf(raw: string): string | null {
  const text = raw.trim().replace(/\b(EST|EDT)$/, (zone) => US_ZONES[zone]!);
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
}

export function adapterResult(items: readonly FoundItem[], slots: readonly CalendarSlot[] = []): AdapterResult {
  if (items.length > MAX_ITEMS || slots.length > 5_000) throw new Error(`The source lists ${items.length} items and ${slots.length} dates, more than this reader accepts`);
  const dates = [...items.flatMap((i) => (i.claimedUtc === null ? [] : [i.claimedUtc])), ...slots.map((s) => s.dueUtc)].sort();
  return { items, slots, newestUtc: dates.at(-1) ?? null };
}
