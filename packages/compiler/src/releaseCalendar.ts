/**
 * Permanent 2027 .ics calendars. Dates checked 2026-12-25 against:
 *  - OMB, Schedule of Release Dates for Principal Federal Economic Indicators for 2027 (CPI, jobs, GDP, personal income)
 *    https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf
 *  - BEA's own calendar file (GDP, personal income), linked from https://www.bea.gov/news/schedule
 *  - Federal Reserve Board, FOMC meeting calendars (each date is tentative until the meeting before it)
 *  - IRS Publication 505 (estimated tax due dates; none of the 2027 dates falls on a weekend or holiday)
 */
import { CANONICAL_SITE_ORIGIN } from "../../contracts/src/types.ts";

export type CalendarWhen =
  | { readonly kind: "timed"; readonly date: string; readonly easternTime: string; readonly minutes: number }
  | { readonly kind: "all_day"; readonly date: string; readonly days: number };

export interface CalendarEvent {
  readonly uid: string;
  readonly when: CalendarWhen;
  readonly summary: string;
  readonly description: string;
  readonly url: string;
}

export interface ReleaseCalendar {
  readonly path: string;
  readonly name: string;
  readonly events: readonly CalendarEvent[];
}

/** Daylight time runs from the second Sunday of March to the first Sunday of November (15 U.S.C. § 260a). */
const DAYLIGHT_TIME_2027 = { from: "2027-03-14", until: "2027-11-07" } as const;

const compact = (iso: string): string => iso.replace(/[-:]/g, "").replace(".000", "");

const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EASTERN_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function assertValidCalendarDate(date: string): void {
  if (!CALENDAR_DATE_RE.test(date)) throw new RangeError(`Invalid date: ${date}`);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Invalid date: ${date}`);
  }
}

function assertSingleLine(value: string, field: string): void {
  if (value.trim() === "" || /[\r\n]/.test(value)) {
    throw new RangeError(`Invalid ${field}: must be non-empty single-line text`);
  }
}

function easternToUtc(date: string, easternTime: string): Date {
  if (!date.startsWith("2027-")) throw new RangeError(`The calendar covers 2027 only, got ${date}`);
  assertValidCalendarDate(date);
  if (!EASTERN_TIME_RE.test(easternTime)) throw new RangeError(`Invalid date or time: ${date} ${easternTime}`);
  const daylight = date >= DAYLIGHT_TIME_2027.from && date < DAYLIGHT_TIME_2027.until;
  const utc = new Date(`${date}T${easternTime}:00${daylight ? "-04:00" : "-05:00"}`);
  if (Number.isNaN(utc.getTime())) throw new RangeError(`Invalid date or time: ${date} ${easternTime}`);
  return utc;
}

function whenLines(when: CalendarWhen): readonly string[] {
  if (when.kind === "timed") {
    if (!Number.isFinite(when.minutes) || when.minutes <= 0) {
      throw new RangeError(`Invalid event duration minutes: ${when.minutes}`);
    }
    const start = easternToUtc(when.date, when.easternTime);
    const end = new Date(start.getTime() + when.minutes * 60_000);
    return [`DTSTART:${compact(start.toISOString())}`, `DTEND:${compact(end.toISOString())}`];
  }
  assertValidCalendarDate(when.date);
  if (!Number.isInteger(when.days) || when.days < 1) {
    throw new RangeError(`Invalid all-day duration days: ${when.days}`);
  }
  const end = new Date(`${when.date}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + when.days);
  // DTEND is the first day after the event (RFC 5545 § 3.6.1).
  return [`DTSTART;VALUE=DATE:${compact(when.date)}`, `DTEND;VALUE=DATE:${compact(end.toISOString().slice(0, 10))}`];
}

/** RFC 5545 § 3.3.11: commas, semicolons, backslashes and line breaks are escaped in text values. */
const escapeText = (text: string): string => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

/** RFC 5545 § 3.1: no line is longer than 75 octets; continuation lines start with a space. */
function fold(line: string): string {
  let out = "";
  let octets = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (octets + size > 75) {
      out += "\r\n ";
      octets = 1;
    }
    out += character;
    octets += size;
  }
  return out;
}

export function generateIcsCalendar(calendar: ReleaseCalendar): string {
  assertSingleLine(calendar.path, "calendar.path");
  const seenUids = new Set<string>();
  const eventLines = calendar.events.flatMap((ev) => {
    assertSingleLine(ev.uid, "event.uid");
    assertSingleLine(ev.url, "event.url");
    if (new URL(ev.url).protocol !== "https:") {
      throw new RangeError(`Calendar event URL must use https:, got ${ev.url}`);
    }
    if (seenUids.has(ev.uid)) {
      throw new RangeError(`Duplicate calendar event UID: ${ev.uid}`);
    }
    seenUids.add(ev.uid);
    return [
      "BEGIN:VEVENT",
      `UID:${ev.uid}@latestbreaking.com`,
      "DTSTAMP:20261225T000000Z",
      ...whenLines(ev.when),
      `SUMMARY:${escapeText(ev.summary)}`,
      `DESCRIPTION:${escapeText(ev.description)}`,
      `URL:${ev.url}`,
      "END:VEVENT",
    ];
  });
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LatestBreaking//US Official Release Calendar 2027//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    // RFC 7986 § 5. X-WR-CALNAME says the same to apps that are older than that. Google Calendar ignores the interval.
    `NAME:${escapeText(calendar.name)}`,
    `X-WR-CALNAME:${escapeText(calendar.name)}`,
    `SOURCE;VALUE=URI:${CANONICAL_SITE_ORIGIN}/${calendar.path}`,
    "REFRESH-INTERVAL;VALUE=DURATION:P1D",
    ...eventLines,
    "END:VCALENDAR",
    "",
  ];
  return lines.map(fold).join("\r\n");
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
] as const;

const monthBefore = (i: number): string => (i === 0 ? "December 2026" : `${MONTHS[i - 1]} 2027`);

/** Each quarter gets three estimates, in the three months after it ends. */
const gdpEstimate = (i: number): string => {
  const quarter = Math.floor(i / 3);
  return `${["advance", "second", "third"][i % 3]} estimate, ${quarter === 0 ? "fourth quarter 2026" : `${["first", "second", "third"][quarter - 1]} quarter 2027`}`;
};

/** One release a month at 8:30 a.m. Eastern. `covers` names what the release of month 0 to 11 is about. */
function monthlyRelease(days: readonly number[], uid: string, name: string, description: string, url: string, covers = monthBefore): readonly CalendarEvent[] {
  if (days.length !== 12) throw new Error(`${name} needs one release day for each month`);
  return days.map((day, i) => {
    const month = String(i + 1).padStart(2, "0");
    return {
      uid: `${uid}-2027-${month}`,
      when: { kind: "timed", date: `2027-${month}-${String(day).padStart(2, "0")}`, easternTime: "08:30", minutes: 30 },
      summary: `${name} (${covers(i)})`,
      description,
      url,
    };
  });
}

const allDay = (date: string, days = 1): CalendarWhen => ({ kind: "all_day", date, days });
const ESTIMATED_TAX_URL = "https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes";
/** In 2027 both monthly BEA releases come out together. */
const BEA_RELEASE_DAYS = [28, 25, 31, 29, 27, 25, 29, 25, 30, 28, 24, 22] as const;
const BEA_SCHEDULE_URL = "https://www.bea.gov/news/schedule";
const FOMC_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";

export const RELEASE_CALENDARS_2027: readonly ReleaseCalendar[] = [
  {
    path: "calendars/bls-cpi-jobs-2027.ics",
    name: "BLS CPI and jobs report 2027 (LatestBreaking)",
    events: [
      ...monthlyRelease(
        [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3],
        "bls-jobs",
        "BLS Employment Situation",
        "Bureau of Labor Statistics monthly Employment Situation release, 8:30 a.m. Eastern Time.",
        "https://www.bls.gov/schedule/news_release/empsit.htm",
      ),
      ...monthlyRelease(
        [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10],
        "bls-cpi",
        "BLS Consumer Price Index",
        "Bureau of Labor Statistics monthly CPI-U and CPI-W release, 8:30 a.m. Eastern Time.",
        "https://www.bls.gov/schedule/news_release/cpi.htm",
      ),
    ],
  },
  {
    path: "calendars/bea-gdp-income-2027.ics",
    name: "BEA GDP and personal income 2027 (LatestBreaking)",
    events: [
      ...monthlyRelease(
        BEA_RELEASE_DAYS,
        "bea-gdp",
        "BEA Gross Domestic Product",
        "Bureau of Economic Analysis estimate of gross domestic product, 8:30 a.m. Eastern Time.",
        BEA_SCHEDULE_URL,
        gdpEstimate,
      ),
      ...monthlyRelease(
        BEA_RELEASE_DAYS,
        "bea-pce",
        "BEA Personal Income and Outlays",
        "Bureau of Economic Analysis monthly release with the PCE price index, 8:30 a.m. Eastern Time.",
        BEA_SCHEDULE_URL,
      ),
    ],
  },
  {
    path: "calendars/irs-tax-2027.ics",
    name: "Federal tax deadlines 2027 (LatestBreaking)",
    events: [
      {
        uid: "irs-q4-2026-est-20270115",
        when: allDay("2027-01-15"),
        summary: "Fourth 2026 estimated tax payment due (Form 1040-ES)",
        description: "Last installment of 2026 federal estimated tax (IRC § 6654).",
        url: ESTIMATED_TAX_URL,
      },
      {
        uid: "irs-filing-day-20270415",
        when: allDay("2027-04-15"),
        summary: "2026 federal tax return and first 2027 estimated payment due",
        description: "Form 1040 for tax year 2026, IRA and HSA contributions for 2026, and the first 2027 installment on Form 1040-ES.",
        url: "https://www.irs.gov/filing/individuals/when-to-file",
      },
      {
        uid: "irs-q2-2027-est-20270615",
        when: allDay("2027-06-15"),
        summary: "Second 2027 estimated tax payment due (Form 1040-ES)",
        description: "Second installment of 2027 federal estimated tax (IRC § 6654).",
        url: ESTIMATED_TAX_URL,
      },
      {
        uid: "irs-q3-2027-est-20270915",
        when: allDay("2027-09-15"),
        summary: "Third 2027 estimated tax payment due (Form 1040-ES)",
        description: "Third installment of 2027 federal estimated tax (IRC § 6654).",
        url: ESTIMATED_TAX_URL,
      },
    ],
  },
  {
    path: "calendars/federal-releases-2027.ics",
    name: "Fed, savings bond and Social Security dates 2027 (LatestBreaking)",
    events: [
      ...["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17"].map(
        (date): CalendarEvent => ({
          uid: `fomc-${date.slice(0, 7)}`,
          when: { kind: "timed", date, easternTime: "14:00", minutes: 30 },
          summary: "FOMC policy statement",
          description: "Second day of the Federal Open Market Committee meeting; statement at 2:00 p.m. Eastern Time. Tentative until confirmed at the meeting before it.",
          url: FOMC_URL,
        }),
      ),
      {
        uid: "fomc-strategy-2027-10",
        when: allDay("2027-10-26", 2),
        summary: "FOMC Monetary Policy Strategy Meeting",
        description: "Listed separately on the Federal Reserve Board's calendar. No policy statement time is given for this meeting.",
        url: FOMC_URL,
      },
      ...["2027-05-01", "2027-11-01"].map(
        (date): CalendarEvent => ({
          uid: `treasury-ibond-${date.slice(0, 7)}`,
          when: allDay(date),
          summary: "New Series I savings bond rates take effect",
          description: "Fixed and inflation rates for I bonds issued from this date (31 CFR § 359.13).",
          url: "https://www.treasurydirect.gov/savings-bonds/i-bonds/i-bonds-interest-rates/",
        }),
      ),
      {
        uid: "ssa-cola-2027-10",
        when: { kind: "timed", date: "2027-10-14", easternTime: "08:30", minutes: 60 },
        summary: "Social Security 2028 cost-of-living adjustment expected",
        description: "SSA normally announces the adjustment on the day the September CPI-W is published. SSA has not confirmed a date.",
        url: "https://www.ssa.gov/cola/",
      },
    ],
  },
];
