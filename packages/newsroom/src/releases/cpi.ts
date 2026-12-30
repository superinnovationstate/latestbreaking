/** Consumer Price Index. Figures come from Table A of the news release, and its opening prose has to agree. */
import { computed, definition, label, level, change, quoted, type Claim, type Confirmation } from "../claims.ts";
import { monthName, parseLongDate, parseMonth, shiftMonth } from "../facts.ts";
import { addNext, clock, has, hasPassage, heading, nextRelease, openRelease, paragraph, proseChange, sentence, type LaneATemplate, type OpenRelease, type ParsedRelease } from "./common.ts";
import { STANDING } from "./standing.ts";

const GROUPS = [
  { id: "all", row: /^All items$/, name: "All items", adjusted: "CUSR0000SA0", unadjusted: "CUUR0000SA0" },
  { id: "food", row: /^Food$/, name: "Food", adjusted: "CUSR0000SAF1", unadjusted: "CUUR0000SAF1" },
  { id: "energy", row: /^Energy$/, name: "Energy", adjusted: "CUSR0000SA0E", unadjusted: "CUUR0000SA0E" },
  { id: "gasoline", row: /^Gasoline \(all types\)$/, name: "Gasoline, all types", adjusted: "CUSR0000SETB01", unadjusted: "CUUR0000SETB01" },
  { id: "shelter", row: /^Shelter$/, name: "Shelter", adjusted: "CUSR0000SAH1", unadjusted: "CUUR0000SAH1" },
  { id: "core", row: /^All items less food and energy$/, name: "All items less food and energy", adjusted: "CUSR0000SA0L1E", unadjusted: "CUUR0000SA0L1E" },
] as const;

const VERB = "(increased|decreased|declined|rose|fell|was unchanged)";
/** BLS prints a dash for a figure it could not compute. */
const isMissing = (cell: string): boolean => /^[-–—]$/.test(cell);

function readPeriod(reader: OpenRelease): string {
  const title = reader.match(/CONSUMER PRICE INDEX\s*[-–—]+\s*([A-Z]+ \d{4})/, "which month it covers")[1]!;
  return parseMonth(title.charAt(0) + title.slice(1).toLowerCase()) ?? reader.fail(`'${title}' is not a month`);
}

function parse(html: string, url: string): ParsedRelease {
  const reader = openRelease(html, url, /embargoed until.{0,160}?[A-Z][a-z]+ \d{1,2}, \d{4}/);
  const period = readPeriod(reader);
  const { rows } = reader.table(/^Table A\. Percent changes in CPI for All Urban Consumers/);
  const months = (rows[1] ?? []).map(parseMonth);
  const yearHeader = rows[0]?.at(-1) ?? "";
  if (months.length !== 7 || months.at(-1) !== period || !/^Un- ?adjusted 12-mos\. ended/.test(yearHeader) || parseMonth(yearHeader.replace(/^.*ended /, "")) !== period) {
    reader.fail("the columns of Table A are not the seven months up to the release month and the change over the year");
  }

  reader.add({ id: "period", value: period, unit: "month", basis: "as announced", period, locator: "title" });
  for (const g of GROUPS) {
    const matching = rows.filter((r) => g.row.test((r[0] ?? "").replace(/\(\d\)$/, "").trim()));
    const cells = matching[0];
    if (matching.length !== 1 || cells?.length !== months.length + 2) reader.fail(`Table A has no single full row for ${g.name}`);
    const [monthCell, yearCell] = [cells!.at(-2)!, cells!.at(-1)!];
    // A missing month stays missing. It is never filled in from another column.
    if (!isMissing(monthCell)) reader.add({ id: `${g.id}.month`, value: monthCell, unit: "percent", basis: "seasonally adjusted", period, locator: `Table A, ${g.name}, ${monthName(period)}` });
    if (!isMissing(yearCell)) reader.add({ id: `${g.id}.year`, value: yearCell, unit: "percent", basis: "not seasonally adjusted", period, locator: `Table A, ${g.name}, 12 months` });
  }

  // The text of the release has to say the same about the month and the year, where BLS printed them.
  const confirmations: Confirmation[] = [];
  const confirm = (id: string, value: string): void => {
    if (Number(value) !== Number(reader.valueOf(id))) reader.fail(`Table A and the text disagree about ${id}`);
    confirmations.push({ fact: id, value, surface: "the text of the news release" });
  };
  if (reader.has("all.month")) {
    const said = reader.match(new RegExp(`\\(CPI-U\\) ${VERB}(?: (\\d+\\.\\d) percent)?`), "how much the index moved over the month");
    confirm("all.month", proseChange(said[1]!, said[2]));
  }
  if (reader.has("all.year")) {
    const said = reader.match(
      new RegExp(`(?:Over the last 12 months, the all items index ${VERB}(?: (\\d+\\.\\d) percent)?|The all items index ${VERB}(?: (\\d+\\.\\d) percent)? for the 12 months ending)`),
      "how much the index moved over the year",
    );
    confirm("all.year", proseChange((said[1] ?? said[3])!, said[2] ?? said[4]));
  }
  if (confirmations.length === 0) reader.fail("the release gives neither a monthly nor a yearly change for all items");

  reader.quote("gap", /^As a result, BLS cannot publish 12-month percent changes/);
  reader.quote("seasonal", /seasonally adjusted changes are usually preferred since/);
  reader.quote("factors", /^These factors are updated each February/);
  const next = /The Consumer Price Index(?: news release)? for [A-Z][a-z]+(?: \d{4})? is scheduled to be (?:released|published) on [A-Z][a-z]+, ([A-Z][a-z]+ \d{1,2}, \d{4}),? at (\d{1,2}:\d{2} [ap]\.m\.)/.exec(reader.text);
  return {
    releasedOn: reader.releasedOn,
    period,
    periodLabel: `${monthName(period)} ${period.slice(0, 4)}`,
    next: addNext(reader, next ? parseLongDate(next[1]!) : null, next ? clock(next[2]!) : "08:30"),
    facts: reader.facts,
    passages: [...reader.passages, STANDING.ssa_cola, STANDING.ssa_cpiw, STANDING.ibond_rate],
    confirmations,
  };
}

function render(release: ParsedRelease): ReturnType<LaneATemplate["render"]> {
  const { period } = release;
  const month = monthName(period);
  const before = monthName(shiftMonth(period, -1));
  const known = (id: string): boolean => has(release, id);
  const [monthly, yearly] = [known("all.month"), known("all.year")];
  /** Both changes of a group, or the one BLS published. */
  const moves = (subject: string, id: string): readonly Claim[] => {
    const parts = [...(known(`${id}.month`) ? [[change(`${id}.month`, "past"), " over the month"]] : []), ...(known(`${id}.year`) ? [[change(`${id}.year`, "past"), " over the year"]] : [])];
    return parts.length === 0 ? [] : [sentence(`${subject} `, ...parts.flatMap((p, i) => (i === 0 ? p : [" and ", ...p])), ".")];
  };
  const cell = (id: string): Claim => (known(id) ? computed(level(id)) : label("Not published"));

  return {
    slug: `cpi-${month.toLowerCase()}-${period.slice(0, 4)}`,
    sourceTitle: `Consumer Price Index news release, ${release.periodLabel}`,
    calculators: ["cpi-u-purchasing-power", "social-security-cola-adjustments", "series-i-savings-bond-rates"],
    title: computed("Consumer Prices in ", level("period"), ": ", { ...change(yearly ? "all.year" : "all.month", "adverb"), capital: true }, yearly ? " Over the Year" : " Over the Month"),
    description: computed(
      "Consumer prices ",
      ...(yearly ? [change("all.year", "past"), " over the year to ", level("period")] : [change("all.month", "past"), " in ", level("period")]),
      ...(yearly && monthly ? [" and ", change("all.month", "past"), " over the month"] : []),
      ", with food, energy, gasoline, and shelter.",
    ),
    lead: [
      ...(yearly ? [sentence("Consumer prices were ", change("all.year", "comparative"), " in ", level("period"), " than a year earlier.")] : []),
      monthly
        ? sentence(yearly ? `From ${before} to ${month} they ` : `From ${before} to ${month} consumer prices `, change("all.month", "past"), " after seasonal adjustment.")
        : sentence("BLS published no one-month change for ", level("period"), "."),
      ...(yearly ? [] : [sentence("BLS published no change over the year for ", level("period"), ".")]),
    ],
    blocks: [
      heading("main-figures", "The Main Figures"),
      paragraph(...moves("Energy prices", "energy"), ...moves("Gasoline prices", "gasoline")),
      paragraph(...moves("Food prices", "food"), ...moves("Shelter costs", "shelter"), ...moves("Without food and energy, prices", "core")),
      ...(!yearly && hasPassage(release, "gap") ? [paragraph(quoted(["gap"], "BLS cannot compute a change over 12 months where the figure for October 2025 is missing."))] : []),
      {
        kind: "table",
        caption: computed("Consumer Price Index for All Urban Consumers, ", level("period")),
        headers: [label("Group"), label(`From ${before}`), label("From a year earlier")],
        rows: GROUPS.map((g) => [label(g.name), cell(`${g.id}.month`), cell(`${g.id}.year`)]),
        footnote: [definition("Monthly changes are seasonally adjusted."), definition("Changes over the year are not.")],
      },
      heading("two-measures", "Why There Are Two Kinds of Change"),
      paragraph(
        ...(hasPassage(release, "seasonal") ? [quoted(["seasonal"], "Seasonal adjustment takes out price moves that come at the same time and in about the same size every year, such as those from holidays and sales.")] : []),
        definition("That makes one month comparable with the next."),
        definition("The figure over the year compares the same month in two years, so it needs no adjustment."),
        ...(hasPassage(release, "factors") ? [quoted(["factors"], "Each February, BLS uses new factors to revise the previous 5 years of adjusted figures.")] : []),
      ),
      heading("who-uses-it", "What Uses the Index"),
      paragraph(
        quoted(["ssa_cola", "ssa_cpiw"], "Social Security's cost-of-living increase follows a related index, the CPI-W, from one third quarter to the next."),
        definition("Prices in other months do not enter that comparison."),
        quoted(["ibond_rate"], "The inflation rate on Series I savings bonds is based on the CPI-U for all items, before seasonal adjustment."),
      ),
      ...nextRelease(release, "The next Consumer Price Index release"),
    ],
    watch: GROUPS.flatMap((g) => [
      { fact: `${g.id}.month`, series: g.adjusted, measure: "percent_change" as const, period, from: shiftMonth(period, -1) },
      { fact: `${g.id}.year`, series: g.unadjusted, measure: "percent_change" as const, period, from: shiftMonth(period, -12) },
    ]),
  };
}

export const CPI: LaneATemplate = { id: "bls-cpi", version: 1, eventPrefix: "bls:cpi", agency: "BLS", parse, render };
