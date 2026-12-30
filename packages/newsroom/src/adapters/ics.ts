/** Release calendars (RFC 5545), reduced to a name and a time for each event. */
import { easternToUtc } from "../clock.ts";
import { adapterResult, cleanTitle, type AdapterResult, type CalendarSlot } from "./found.ts";

const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;
const MAX_EVENTS = 20_000;

/** Agencies label the zone "US-Eastern" or "America/New_York". Any other zone is refused rather than guessed. */
function startUtc(line: string): string | null {
  const [property, value = ""] = [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()];
  const m = DATE_TIME_RE.exec(value);
  if (!m) return null; // an all-day event has no release time
  const [, y, mo, d, h, mi, sec, zulu] = m;
  if (Number(sec) > 59) throw new Error(`Calendar: invalid time '${value}'`);
  if (zulu) {
    const iso = `${y}-${mo}-${d}T${h}:${mi}:00Z`;
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime()) || `${parsed.toISOString().slice(0, 19)}Z` !== iso) throw new Error(`Calendar: invalid UTC time '${value}'`);
    return iso;
  }
  const zone = /TZID=([^;:]+)/.exec(property)?.[1] ?? "";
  if (!/^(?:US-Eastern|America\/New_York)$/.test(zone)) throw new Error(`Calendar: unknown time zone '${zone}'`);
  return easternToUtc(`${y}-${mo}-${d}`, `${h}:${mi}`);
}

export function readIcs(bytes: Uint8Array): AdapterResult {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\r?\n[ \t]/g, "");
  if (!text.startsWith("BEGIN:VCALENDAR")) throw new Error("Calendar: not an iCalendar file");
  const events = text.split(/\r?\nBEGIN:VEVENT\r?\n/).slice(1);
  if (events.length > MAX_EVENTS) throw new Error("Calendar: too many events");
  const slots = events.flatMap((event): readonly CalendarSlot[] => {
    const lines = event.split(/\r?\nEND:VEVENT/)[0]!.split(/\r?\n/);
    const start = lines.find((l) => /^DTSTART[;:]/.test(l));
    const summary = lines.find((l) => /^SUMMARY[;:]/.test(l));
    const dueUtc = start === undefined ? null : startUtc(start);
    return dueUtc === null || summary === undefined ? [] : [{ name: cleanTitle(summary.slice(summary.indexOf(":") + 1).replace(/\\([,;\\])/g, "$1")), dueUtc }];
  });
  return adapterResult([], slots);
}
