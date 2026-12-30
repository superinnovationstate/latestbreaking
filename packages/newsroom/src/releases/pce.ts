/** Personal Income and Outlays. Figures come from the table, and the text beside it has to agree. */
import { change, computed, definition, label, level, quoted, type Claim, type Confirmation } from "../claims.ts";
import { monthName, parseLongDate, parseMonth, shiftMonth } from "../facts.ts";
import { addNext, clock, has, heading, nextRelease, openRelease, paragraph, proseChange, sentence, type LaneATemplate, type ParsedRelease } from "./common.ts";
import { STANDING } from "./standing.ts";

const VERB = "(increased|decreased|was unchanged)";
const AMOUNT = "(less than )?(\\d+\\.\\d) percent";
/** "increased less than 0.1 percent" prints as 0.0 in the table. */
const moved = (verb: string, lessThan: string | undefined, amount: string | undefined): string => (lessThan ? "0.0" : proseChange(verb, amount));

const FIGURES = [
  { id: "income.month", name: "Personal income", basis: "current dollars, seasonally adjusted", row: /^Current-dollar personal income$/ },
  { id: "spending.month", name: "Consumer spending (PCE)", basis: "current dollars, seasonally adjusted", row: /^Current-dollar (?:personal consumption expenditures \(PCE\)|PCE)$/ },
  { id: "real_spending.month", name: "Consumer spending after inflation", basis: "chained dollars, seasonally adjusted", row: /^Real PCE$/ },
  { id: "prices.month", name: "PCE price index", basis: "seasonally adjusted", row: /^PCE price index$/ },
  { id: "core.month", name: "PCE price index without food and energy", basis: "seasonally adjusted", row: /^PCE price index,? excluding food and energy$/ },
] as const;

function parse(html: string, url: string): ParsedRelease {
  const reader = openRelease(html, url, /EMBARGOED UNTIL RELEASE AT .{0,80}?[A-Z][a-z]+ \d{1,2}, \d{4}/);
  // The first mention is the page's own title. A report on two months at once has another title, and is refused.
  const title = reader.match(/Personal Income and Outlays, (.{0,30})/, "which month it covers")[1]!;
  const period = (/^[A-Z][a-z]+ \d{4}\b/.test(title) ? parseMonth(title) : null) ?? reader.fail(`'${title}' is not one month`);
  const month = monthName(period);
  reader.add({ id: "period", value: period, unit: "month", basis: "as announced", period, locator: "title" });

  const { rows } = reader.table(/^Personal Income and Related Measures/);
  const heads = rows.find((r) => r.length > 1 && r[0] === "")?.slice(1);
  if (heads !== undefined && heads.at(-1) !== month) reader.fail(`the last column of the table is ${heads.at(-1)}, not ${month}`);
  for (const f of FIGURES) {
    const [found, ...others] = rows.filter((r) => f.row.test(r[0] ?? ""));
    const value = others.length === 0 ? found?.at(-1) : undefined;
    reader.add({ id: f.id, value: value ?? reader.fail(`the table has no single row for ${f.name}`), unit: "percent", basis: f.basis, period, locator: `table, ${f.name}` });
  }

  const confirmations: Confirmation[] = [];
  const confirm = (id: string, value: string): void => {
    if (Number(value) !== Number(reader.valueOf(id))) reader.fail(`the table and the text disagree about ${id}`);
    confirmations.push({ fact: id, value, surface: "the text of the news release" });
  };
  const monthly = reader.match(
    new RegExp(`From the preceding month, the PCE price index for ${month} ${VERB}(?: ${AMOUNT})? ?\\. Excluding food and energy, the PCE price index (?:also )?${VERB}(?: ${AMOUNT})?`),
    "how prices moved over the month",
  );
  confirm("prices.month", moved(monthly[1]!, monthly[2], monthly[3]));
  confirm("core.month", moved(monthly[4]!, monthly[5], monthly[6]));
  const income = reader.match(new RegExp(`Personal income ${VERB}(?: (?:less than )?\\$[\\d.,]+ (?:billion|trillion) \\(${AMOUNT})?`), "how income moved");
  confirm("income.month", moved(income[1]!, income[2], income[3]));

  const yearly = reader.match(
    new RegExp(`From the same month one year ago, the PCE price index for ${month} ${VERB}(?: ${AMOUNT})? ?\\. Excluding food and energy, the PCE price index (?:also )?${VERB}(?: ${AMOUNT})? from one year ago`),
    "how prices moved over the year",
  );
  const year = { unit: "percent" as const, basis: "change from one year ago", period, locator: "text, change from one year ago" };
  reader.add({ id: "prices.year", value: moved(yearly[1]!, yearly[2], yearly[3]), ...year });
  reader.add({ id: "core.year", value: moved(yearly[4]!, yearly[5], yearly[6]), ...year });
  const saving = reader.match(/personal saving rate ?—[^—]*—was (\d+\.\d) percent/, "the saving rate");
  reader.add({ id: "saving.rate", value: saving[1]!, unit: "percent", basis: "share of disposable income", period, locator: "text on personal saving" });

  const next = /Next release: ([A-Z][a-z]+ \d{1,2}, \d{4}),? at (\d{1,2}:\d{2} [ap]\.m\.)/.exec(reader.text);
  return {
    releasedOn: reader.releasedOn,
    period,
    periodLabel: `${month} ${period.slice(0, 4)}`,
    next: addNext(reader, next ? parseLongDate(next[1]!) : null, next ? clock(next[2]!) : "08:30"),
    facts: reader.facts,
    passages: [STANDING.pce_scope],
    confirmations,
  };
}

function render(release: ParsedRelease): ReturnType<LaneATemplate["render"]> {
  const { period } = release;
  const month = monthName(period);
  const before = monthName(shiftMonth(period, -1));
  const cell = (id: string): Claim => (has(release, id) ? computed(level(id)) : label("Not in this table"));
  return {
    slug: `pce-prices-income-${month.toLowerCase()}-${period.slice(0, 4)}`,
    sourceTitle: `Personal Income and Outlays news release, ${release.periodLabel}`,
    calculators: ["cpi-u-purchasing-power"],
    title: computed("PCE Prices in ", level("period"), ": ", { ...change("prices.month", "adverb"), capital: true }, " Over the Month"),
    description: computed("PCE prices ", change("prices.year", "past"), " over the year to ", level("period"), ", with personal income, consumer spending, and the saving rate."),
    lead: [
      sentence("The PCE price index ", change("prices.month", "past"), " in ", level("period"), "."),
      sentence("Over the year it ", change("prices.year", "past"), ", and without food and energy it ", change("core.year", "past"), "."),
    ],
    blocks: [
      heading("main-figures", "The Main Figures"),
      paragraph(
        sentence("Personal income ", change("income.month", "past"), ` from ${before} to ${month}.`),
        sentence("Consumer spending ", change("spending.month", "past"), ", and after inflation it ", change("real_spending.month", "past"), "."),
        sentence("People saved ", level("saving.rate"), " of their income after taxes."),
      ),
      {
        kind: "table",
        caption: computed("Personal income and outlays, ", level("period")),
        headers: [label("Measure"), label(`From ${before}`), label("From a year earlier")],
        rows: FIGURES.map((f) => [label(f.name), cell(f.id), cell(f.id.replace(".month", ".year"))]),
        footnote: [definition("Monthly changes are seasonally adjusted.")],
      },
      heading("pce-and-cpi", "How This Differs From the CPI"),
      paragraph(
        quoted(["pce_scope"], "The PCE measures spending by and on behalf of households and the nonprofit institutions that serve them, and the CPI measures what households spend out of pocket."),
      ),
      ...nextRelease(release, "The next Personal Income and Outlays release"),
    ],
    watch: [],
  };
}

export const PCE: LaneATemplate = { id: "bea-pce", version: 1, eventPrefix: "bea:pio", agency: "BEA", parse, render };
