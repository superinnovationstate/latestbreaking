/** The Employment Situation. Figures come from Summary tables A and B, and the opening prose has to agree. */
import { computed, definition, label, level, change, quoted, size, type Claim } from "../claims.ts";
import { monthName, parseLongDate, parseMonth, shiftMonth } from "../facts.ts";
import { addNext, clock, has, hasPassage, heading, nextRelease, openRelease, paragraph, proseChange, sentence, type LaneATemplate, type OpenRelease, type ParsedRelease } from "./common.ts";

const isMissing = (cell: string): boolean => /^[-–—]$/.test(cell);
const signed = (printed: string): string => printed.replaceAll(",", "").replace(/^\+/, "").replace(/^[–—]/, "-");

/** The month columns of a summary table: the year before, two months before, the month before, and the month. */
function monthColumns(reader: OpenRelease, row: readonly string[], period: string): readonly string[] {
  const months = row.slice(1, 5).map((cell) => parseMonth(cell.replace(/\(p\)$/, "")));
  const expected = [shiftMonth(period, -12), shiftMonth(period, -2), shiftMonth(period, -1), period];
  if (row[0] !== "Category" || months.some((m, i) => m !== expected[i])) reader.fail(`a summary table does not end with ${period}`);
  return expected;
}

function parse(html: string, url: string): ParsedRelease {
  const reader = openRelease(html, url, /embargoed until.{0,160}?[A-Z][a-z]+ \d{1,2}, \d{4}/);
  const title = reader.match(/THE EMPLOYMENT SITUATION\s*[-–—]+\s*([A-Za-z]+ \d{4})/, "which month it covers")[1]!;
  const period = parseMonth(title.charAt(0) + title.slice(1).toLowerCase()) ?? reader.fail(`'${title}' is not a month`);
  reader.add({ id: "period", value: period, unit: "month", basis: "as announced", period, locator: "title" });

  const household = reader.table(/Summary table A\. Household data, seasonally adjusted/).rows;
  const payrolls = reader.table(/Summary table B\. Establishment data, seasonally adjusted/).rows;
  const names = ["year_ago", "two_months_ago", "month_ago", "now"] as const;
  /** The first row with this name after the section heading, one fact for each month that BLS published. */
  const addRow = (rows: typeof household, section: RegExp, name: string, id: string, unit: "percent" | "jobs" | "usd", where: string, read: (cell: string) => string): void => {
    const months = monthColumns(reader, rows[0]!, period);
    const from = rows.findIndex((r) => section.test(r[0] ?? ""));
    const row = from < 0 ? undefined : rows.slice(from).find((r) => r[0] === name && r.length >= 5);
    if (!row) return void reader.fail(`${where} has no row '${name}'`);
    names.forEach((n, i) => {
      if (!isMissing(row[i + 1]!)) reader.add({ id: `${id}.${n}`, value: read(row[i + 1]!), unit, basis: "seasonally adjusted", period: months[i]!, locator: `${where}, ${name}` });
    });
  };
  addRow(household, /^Employment status$/, "Unemployment rate", "unemployment", "percent", "Summary table A", (c) => c);
  addRow(household, /^Employment status$/, "Participation rate", "participation", "percent", "Summary table A", (c) => c);
  addRow(payrolls, /^EMPLOYMENT BY SELECTED INDUSTRY \(Over-the-month change, in thousands\)$/, "Total nonfarm", "payrolls", "jobs", "Summary table B", (c) => String(Number(signed(c)) * 1_000));
  addRow(payrolls, /^HOURS AND EARNINGS ALL EMPLOYEES$/, "Average hourly earnings", "earnings", "usd", "Summary table B", (c) => c.replace("$", ""));

  const now = Number(reader.valueOf("payrolls.now"));
  const opening = reader.match(/Total nonfarm payroll employment ([^.]{0,90}?)(?:\(([+–—-]\d[\d,]*)\)|by (\d[\d,]*))/, "how many jobs were added");
  const said = opening[2] !== undefined ? Number(signed(opening[2])) : Number(signed(opening[3]!)) * (/\b(?:down|declin|decreas|fell|drop)/.test(opening[1]!) ? -1 : 1);
  if (said !== now) reader.fail(`Summary table B gives ${now} jobs and the text gives ${said}`);
  const rate = reader.match(/unemployment rate,?[^.]{0,60}?(\d+\.\d) percent/, "the unemployment rate")[1]!;
  if (Number(rate) !== Number(reader.valueOf("unemployment.now"))) reader.fail("Summary table A and the text disagree about the unemployment rate");

  // BLS works these percentages out from the rounded dollar figures, and so do we.
  const pay = { unit: "percent" as const, basis: "seasonally adjusted", period };
  if (reader.has("earnings.month_ago")) reader.derive({ id: "earnings.month", ...pay, locator: "from the two monthly figures" }, "percent_change", ["earnings.now", "earnings.month_ago"]);
  reader.derive({ id: "earnings.year", ...pay, locator: "from the figures a year apart" }, "percent_change", ["earnings.now", "earnings.year_ago"]);
  const said12 = /(?:Over the (?:past|last) 12 months|Over the year), average hourly earnings have ([a-z]+) by (\d+\.\d) percent/.exec(reader.text);
  if (said12 && Number(proseChange(said12[1]!, said12[2])) !== Number(reader.valueOf("earnings.year"))) reader.fail("Summary table B and the text disagree about hourly earnings");

  // Two earlier months are revised in each report. Skipping one would leave an old figure standing as current.
  const revisedSentences = (reader.text.match(/The change in total nonfarm payroll employment for [^.]*\./) ?? [""])[0]!;
  const revised = [...revisedSentences.matchAll(/for ([A-Z][a-z]+) was revised (up|down) by ([\d,]+), from ([+–—-]?[\d,]+) to ([+–—-]?[\d,]+)/g)];
  if (/was revised/.test(reader.text) && revised.length === 0) reader.fail("the text reports a revision in words this parser does not know");
  revised.forEach(([, monthWord, way, by, from, to]) => {
    const month = [-1, -2, -3].map((n) => shiftMonth(period, n)).find((m) => monthName(m) === monthWord) ?? reader.fail(`${monthWord} is not a recent month`);
    const [before, after] = [Number(signed(from!)), Number(signed(to!))];
    if (after - before !== Number(signed(by!)) * (way === "up" ? 1 : -1)) reader.fail(`the revision for ${monthWord} does not add up`);
    const inTable = reader.facts.find((f) => f.id.startsWith("payrolls.") && f.period === month);
    if (inTable && Number(inTable.value) !== after) reader.fail(`Summary table B still has the old figure for ${monthWord}`);
    const at = { unit: "jobs" as const, basis: "seasonally adjusted", period: month, locator: "text on revisions" };
    const id = month === shiftMonth(period, -1) ? "revised.month_ago" : "revised.earlier";
    if (reader.has(`${id}.now`)) return;
    reader.add({ id: `${id}.was`, value: String(before), ...at });
    reader.add({ id: `${id}.now`, value: String(after), ...at });
    reader.add({ id: `${id}.by`, value: String(after - before), ...at });
  });

  if (reader.has("unemployment.month_ago")) {
    reader.derive({ id: "unemployment.change", unit: "percentage_points", basis: "seasonally adjusted", period, locator: "difference of the two rates" }, "difference", ["unemployment.now", "unemployment.month_ago"]);
  }
  reader.quote("household", /^The household survey measures labor force status/);
  reader.quote("establishment", /^The establishment survey measures nonfarm employment, hours/);
  reader.quote("significant", /^An over-the-month employment change of about [\d,]+ is statistically significant/);
  reader.quote("why_revised", /^\(?Monthly revisions result from additional reports/);

  const next = /The Employment Situation for [A-Z][a-z]+(?: \d{4})? is scheduled to be (?:released|published) on [A-Z][a-z]+, ([A-Z][a-z]+ \d{1,2}, \d{4}),? at (\d{1,2}:\d{2} [ap]\.m\.)/.exec(reader.text);
  return {
    releasedOn: reader.releasedOn,
    period,
    periodLabel: `${monthName(period)} ${period.slice(0, 4)}`,
    next: addNext(reader, next ? parseLongDate(next[1]!) : null, next ? clock(next[2]!) : "08:30"),
    facts: reader.facts,
    passages: reader.passages,
    confirmations: [{ fact: "unemployment.now", value: rate, surface: "the text of the news release" }],
  };
}

function render(release: ParsedRelease): ReturnType<LaneATemplate["render"]> {
  const { period } = release;
  const month = monthName(period);
  const before = monthName(shiftMonth(period, -1));
  const known = (id: string): boolean => has(release, id);
  const cell = (id: string): Claim => (known(id) ? computed(level(id)) : label("Not published"));
  const measures = [
    ["Change in payroll jobs", "payrolls"],
    ["Unemployment rate", "unemployment"],
    ["Labor force participation rate", "participation"],
    ["Average hourly earnings, private sector", "earnings"],
  ] as const;
  const revision = (id: string, name: string): readonly Claim[] =>
    known(`${id}.now`)
      ? [sentence(`BLS `, change(`${id}.by`, "revision"), ` its figure for ${name} by `, size(`${id}.by`), ", from ", change(`${id}.was`, "noun"), " to ", change(`${id}.now`, "noun"), ".")]
      : [];
  const earlier = release.facts.find((f) => f.id === "revised.earlier.now")?.period;
  const revisions = [...revision("revised.month_ago", before), ...(earlier ? revision("revised.earlier", monthName(earlier)) : [])];

  return {
    slug: `jobs-${month.toLowerCase()}-${period.slice(0, 4)}`,
    sourceTitle: `The Employment Situation news release, ${release.periodLabel}`,
    calculators: [],
    title: computed("Jobs Report for ", level("period"), ": Unemployment Rate at ", level("unemployment.now")),
    description: computed("The unemployment rate was ", level("unemployment.now"), " in ", level("period"), ", and employers had ", change("payrolls.now", "count"), " payroll jobs than the month before."),
    lead: [
      known("unemployment.change")
        ? sentence("The unemployment rate was ", level("unemployment.now"), " in ", level("period"), ", ", change("unemployment.change", "direction"), " from ", level("unemployment.month_ago"), ` in ${before}.`)
        : sentence("The unemployment rate was ", level("unemployment.now"), " in ", level("period"), "."),
      sentence("Employers had ", change("payrolls.now", "count"), " payroll jobs than a month earlier."),
    ],
    blocks: [
      heading("main-figures", "The Main Figures"),
      paragraph(
        sentence("Average hourly pay in the private sector was ", level("earnings.now"), "."),
        known("earnings.month")
          ? sentence("It ", change("earnings.month", "past"), " over the month and ", change("earnings.year", "past"), " over the year.")
          : sentence("It ", change("earnings.year", "past"), " over the year."),
        sentence("The share of adults who had a job or were looking for one was ", level("participation.now"), "."),
      ),
      {
        kind: "table",
        caption: label("The Employment Situation, seasonally adjusted"),
        headers: [label("Measure"), label(month), label(before), label("A year earlier")],
        rows: measures.map(([name, id]) => [label(name), cell(`${id}.now`), cell(`${id}.month_ago`), cell(`${id}.year_ago`)]),
        footnote: [definition("BLS marks the two latest months of payroll and earnings figures as preliminary.")],
      },
      ...(hasPassage(release, "significant")
        ? [paragraph(quoted(["significant"], `In the survey of employers, a change of about ${/about ([\d,]+) is/.exec(release.passages.find((p) => p.id === "significant")!.text)![1]!} over one month is statistically significant.`))]
        : []),
      ...(revisions.length > 0
        ? [heading("revisions", "Earlier Months Were Revised"), paragraph(...revisions, ...(hasPassage(release, "why_revised") ? [quoted(["why_revised"], "Such revisions come from additional reports by businesses and government agencies, and from new seasonal factors.")] : []))]
        : []),
      heading("two-surveys", "Two Surveys in One Report"),
      paragraph(
        ...(hasPassage(release, "establishment") ? [quoted(["establishment"], "Payroll jobs, hours, and earnings come from a survey of employers, which BLS calls establishments.")] : []),
        ...(hasPassage(release, "household") ? [quoted(["household"], "Unemployment and the size of the labor force come from a separate survey of households.")] : []),
        definition("The two do not always move together in a single month."),
      ),
      ...nextRelease(release, "The next Employment Situation report"),
    ],
    watch: [
      { fact: "unemployment.now", series: "LNS14000000", measure: "level", period },
      { fact: "participation.now", series: "LNS11300000", measure: "level", period },
      { fact: "earnings.now", series: "CES0500000003", measure: "level", period },
      { fact: "payrolls.now", series: "CES0000000001", measure: "change_thousands", period, from: shiftMonth(period, -1) },
      { fact: "payrolls.month_ago", series: "CES0000000001", measure: "change_thousands", period: shiftMonth(period, -1), from: shiftMonth(period, -2) },
    ],
  };
}

export const JOBS: LaneATemplate = { id: "bls-jobs", version: 1, eventPrefix: "bls:jobs", agency: "BLS", parse, render };
