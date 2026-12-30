/** The .ics files must agree with the agencies' published 2027 schedules and with RFC 5545. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateIcsCalendar, getAllStep0Pages, RELEASE_CALENDARS_2027, type CalendarEvent } from "../../packages/compiler/src/index.ts";

/** Reads a file back the way a calendar app does: unfold lines, then split properties. */
function parseIcs(ics: string): readonly Readonly<Record<string, string>>[] {
  assert.ok(ics.endsWith("\r\n") && !/[^\r]\n/.test(ics), "every line ends in CRLF");
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `line over 75 octets: ${line}`);
  const lines = ics.replaceAll("\r\n ", "").split("\r\n");
  const events: Record<string, string>[] = [];
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") events.push({});
    else if (events.length > 0 && !line.startsWith("END:")) {
      const colon = line.indexOf(":");
      events.at(-1)![line.slice(0, colon)] = line.slice(colon + 1);
    }
  }
  return events;
}

const parsed = new Map(RELEASE_CALENDARS_2027.map((c) => [c.path, parseIcs(generateIcsCalendar(c))]));
const events = (path: string): readonly Readonly<Record<string, string>>[] => parsed.get(`calendars/${path}`)!;
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const inEastern = (stamp: string): string =>
  eastern.format(new Date(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z")));

describe("2027 release calendars", () => {
  it("lists every CPI and jobs release on OMB's date at 8:30 a.m. Eastern, across both clock changes", () => {
    // OMB schedule for 2027: The Employment Situation; Consumer Price Index.
    const official = {
      jobs: ["1/8", "2/5", "3/5", "4/2", "5/7", "6/4", "7/2", "8/6", "9/3", "10/8", "11/5", "12/3"],
      cpi: ["1/13", "2/11", "3/10", "4/13", "5/12", "6/10", "7/14", "8/11", "9/14", "10/14", "11/10", "12/10"],
    };
    for (const [kind, dates] of Object.entries(official)) {
      const rows = events("bls-cpi-jobs-2027.ics").filter((e) => e["UID"]!.startsWith(`bls-${kind}-`));
      const local = rows.map((e) => inEastern(e["DTSTART"]!));
      assert.deepEqual(local.map((t) => /(\d+\/\d+)/.exec(t)![1]), dates, kind);
      assert.ok(local.every((t) => t.endsWith("08:30") && !/Sat|Sun/.test(t)), local.join("; "));
    }
    const january = events("bls-cpi-jobs-2027.ics").find((e) => e["UID"]!.startsWith("bls-cpi-2027-01"))!;
    assert.equal(january["SUMMARY"], "BLS Consumer Price Index (December 2026)");
  });

  it("lists every GDP estimate and personal income release on the dates of OMB and BEA", () => {
    // BEA's calendar file and OMB's schedule for 2027 agree on these.
    const dates = ["1/28", "2/25", "3/31", "4/29", "5/27", "6/25", "7/29", "8/25", "9/30", "10/28", "11/24", "12/22"];
    const rows = (kind: string) => events("bea-gdp-income-2027.ics").filter((e) => e["UID"]!.startsWith(`bea-${kind}-`));
    for (const kind of ["gdp", "pce"]) {
      const local = rows(kind).map((e) => inEastern(e["DTSTART"]!));
      assert.deepEqual(local.map((t) => /(\d+\/\d+)/.exec(t)![1]), dates, kind);
      assert.ok(local.every((t) => t.endsWith("08:30") && !/Sat|Sun/.test(t)), local.join("; "));
    }
    assert.deepEqual([0, 2, 3, 7, 11].map((i) => rows("gdp")[i]!["SUMMARY"]), [
      "BEA Gross Domestic Product (advance estimate\\, fourth quarter 2026)",
      "BEA Gross Domestic Product (third estimate\\, fourth quarter 2026)",
      "BEA Gross Domestic Product (advance estimate\\, first quarter 2027)",
      "BEA Gross Domestic Product (second estimate\\, second quarter 2027)",
      "BEA Gross Domestic Product (third estimate\\, third quarter 2027)",
    ]);
    assert.equal(rows("pce")[1]!["SUMMARY"], "BEA Personal Income and Outlays (January 2027)");
  });

  it("is a valid RFC 5545 object with the RFC 7986 name, address and refresh interval", () => {
    for (const calendar of RELEASE_CALENDARS_2027) {
      const lines = generateIcsCalendar(calendar).replaceAll("\r\n ", "").split("\r\n");
      assert.deepEqual([lines[0], lines[1], lines.at(-2)], ["BEGIN:VCALENDAR", "VERSION:2.0", "END:VCALENDAR"], calendar.path);
      const head = lines.slice(0, lines.indexOf("BEGIN:VEVENT"));
      for (const line of [`NAME:${calendar.name.replaceAll(",", "\\,")}`, `SOURCE;VALUE=URI:https://latestbreaking.com/${calendar.path}`, "REFRESH-INTERVAL;VALUE=DURATION:P1D"]) assert.ok(head.includes(line), `${calendar.path}: ${line}`);
      assert.equal(head.filter((l) => l.startsWith("PRODID:")).length, 1);
      for (const event of parsed.get(calendar.path)!) {
        for (const name of ["UID", "DTSTAMP", "SUMMARY"]) assert.ok(event[name], `${event["UID"]} has no ${name}`);
        const [start, end] = [event["DTSTART"] ?? event["DTSTART;VALUE=DATE"], event["DTEND"] ?? event["DTEND;VALUE=DATE"]];
        assert.ok(start && end && start.length === end.length && start < end, event["UID"]);
      }
    }
  });

  it("gives FOMC statement times only for policy meetings, and marks them tentative", () => {
    const fomc = events("federal-releases-2027.ics").filter((e) => e["UID"]!.startsWith("fomc-"));
    const statements = fomc.filter((e) => e["SUMMARY"] === "FOMC policy statement");
    assert.deepEqual(
      statements.map((e) => inEastern(e["DTSTART"]!)),
      ["Wed, 1/27, 14:00", "Wed, 3/17, 14:00", "Wed, 4/28, 14:00", "Wed, 6/9, 14:00", "Wed, 7/28, 14:00", "Wed, 9/15, 14:00", "Wed, 11/17, 14:00"],
    );
    assert.ok(statements.every((e) => /Tentative/.test(e["DESCRIPTION"]!)));
    // The October 26-27 meeting is on strategy; the Board lists no statement for it.
    const october = fomc.find((e) => e["UID"]!.includes("2027-10"))!;
    assert.deepEqual([october["DTSTART;VALUE=DATE"], october["DTEND;VALUE=DATE"], october["DTSTART"]], ["20271026", "20271028", undefined]);
  });

  it("shows tax deadlines as whole days that are not weekends", () => {
    const starts = events("irs-tax-2027.ics").map((e) => e["DTSTART;VALUE=DATE"]);
    assert.deepEqual(starts, ["20270115", "20270415", "20270615", "20270915"]);
    for (const s of starts) assert.ok(![0, 6].includes(new Date(s!.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3")).getUTCDay()), s);
  });

  it("escapes text, folds long lines, keeps multi-byte characters whole, and rejects invalid dates, durations, or property injection", () => {
    const text = `A, B; C\\D ${"§".repeat(60)}\nnext`;
    const event: CalendarEvent = { uid: "x", when: { kind: "all_day", date: "2027-12-31", days: 1 }, summary: text, description: "d", url: "https://www.bls.gov/" };
    const ics = generateIcsCalendar({ path: "x.ics", name: "n", events: [event] });
    const [read] = parseIcs(ics);
    assert.equal(read!["SUMMARY"], `A\\, B\\; C\\\\D ${"§".repeat(60)}\\nnext`);
    assert.equal(read!["DTEND;VALUE=DATE"], "20280101");
    assert.ok(!ics.includes("\uFFFD"));
    const bad = (when: CalendarEvent["when"]): string => generateIcsCalendar({ path: "x.ics", name: "n", events: [{ ...event, when }] });
    assert.throws(() => bad({ kind: "timed", date: "2028-01-05", easternTime: "08:30", minutes: 30 }), /2027 only/);
    assert.throws(() => bad({ kind: "timed", date: "2027-02-30", easternTime: "08:30", minutes: 30 }), /Invalid date/);
    assert.throws(() => bad({ kind: "timed", date: "2027-02-30", easternTime: "25:30", minutes: 30 }), /Invalid date/);
    assert.throws(() => bad({ kind: "all_day", date: "2027-02-30", days: 1 }), /Invalid date/);
    assert.throws(() => bad({ kind: "timed", date: "2027-05-01", easternTime: "08:30", minutes: 0 }), /duration/);
    assert.throws(() => bad({ kind: "all_day", date: "2027-05-01", days: 0 }), /duration/);
    assert.throws(() => generateIcsCalendar({ path: "x.ics\r\nBAD:1", name: "n", events: [event] }), /single-line/);
    assert.throws(() => generateIcsCalendar({ path: "x.ics", name: "n", events: [{ ...event, uid: "x\r\nSUMMARY:hack" }] }), /single-line/);
    assert.throws(() => generateIcsCalendar({ path: "x.ics", name: "n", events: [{ ...event, url: "http://www.bls.gov/" }] }), /https:/);
    assert.throws(() => generateIcsCalendar({ path: "x.ics", name: "n", events: [event, event] }), /Duplicate/);
  });

  it("has unique event ids and is linked, file by file, from the calendars page", () => {
    const all = [...parsed.values()].flat().map((e) => e["UID"]);
    assert.equal(new Set(all).size, all.length);
    const page = getAllStep0Pages().find((p) => p.urlPath === "/calendars")!;
    const linked = page.blocks.flatMap((b) => (b.kind === "link_list" ? b.items.map((i) => i.href) : []));
    assert.deepEqual([...linked].sort(), RELEASE_CALENDARS_2027.map((c) => `/${c.path}`).sort());
  });
});
