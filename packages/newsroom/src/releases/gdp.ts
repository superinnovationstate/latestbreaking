/** The first estimate of quarterly GDP. The second and third revise it, so they update a page and get none. */
import { change, computed, definition, label, level, quoted, type Confirmation } from "../claims.ts";
import { ORDINALS, parseLongDate } from "../facts.ts";
import { addNext, clock, has, heading, openRelease, paragraph, proseChange, sentence, type LaneATemplate, type ParsedRelease } from "./common.ts";
import { STANDING } from "./standing.ts";

const VERB = "(increased|decreased|was unchanged)";

const FIGURES = [
  { id: "gdp.now", name: "Real GDP", row: /^Real GDP$/ },
  { id: "nominal.now", name: "GDP before adjusting for inflation", row: /^Current-dollar GDP$/ },
  { id: "private_sales.now", name: "Consumer spending and private fixed investment", row: /^Real final sales to private domestic purchasers$/ },
  { id: "prices.now", name: "Gross domestic purchases price index", row: /^Gross domestic purchases price index$/ },
  { id: "pce_prices.now", name: "PCE price index", row: /^PCE price index$/ },
  { id: "core_prices.now", name: "PCE price index without food and energy", row: /^PCE price index,? excluding food and energy$/ },
] as const;

const ordinal = (word: string): number => ORDINALS.findIndex((o) => o === word) + 1;

function parse(html: string, url: string): ParsedRelease {
  const reader = openRelease(html, url, /EMBARGOED UNTIL RELEASE AT .{0,80}?[A-Z][a-z]+ \d{1,2}, \d{4}/);
  const opening = reader.match(
    new RegExp(`Real gross domestic product \\(GDP\\) ${VERB}(?: at an annual rate of (\\d+\\.\\d) percent)? in the (first|second|third|fourth) quarter of (\\d{4})[^.]*?, according to the ["“]?(\\w+)["”]? estimate`),
    "how GDP moved",
  );
  if (opening[5] !== "advance" && opening[5] !== "initial") reader.fail(`this is the ${opening[5]} estimate, not the first`);
  const quarter = ordinal(opening[3]!);
  const period = `${opening[4]}-Q${quarter}`;
  const rate = proseChange(opening[1]!, opening[2]);
  const at = { unit: "percent" as const, basis: "seasonally adjusted annual rate", period };
  const named = { basis: "as announced", locator: "opening sentence" };
  reader.add({ id: "period", value: period, unit: "quarter", period, ...named });
  reader.add({ id: "period.title", value: `${opening[3]!.charAt(0).toUpperCase()}${opening[3]!.slice(1)} Quarter ${opening[4]}`, unit: "name", period, ...named });

  const confirmations: Confirmation[] = [];
  const isSummary = (s: string | undefined): boolean => s !== undefined && /^Real GDP and Related Measures/.test(s);
  const table = reader.tables.find((t) => isSummary(t.caption) || isSummary(t.rows[0]?.[0]));
  if (table) {
    for (const f of FIGURES) {
      const [found, ...others] = table.rows.filter((r) => f.row.test(r[0] ?? ""));
      // BEA has left rows out before. Two rows with one name would be a new layout.
      if (found === undefined) continue;
      const value = others.length === 0 && found.length === 2 ? found[1] : undefined;
      reader.add({ id: f.id, value: value ?? reader.fail(`the table has no single row for ${f.name}`), ...at, locator: `table, ${f.name}` });
    }
    if (Number(reader.valueOf("gdp.now")) !== Number(rate)) reader.fail("the table and the opening sentence disagree about GDP");
    confirmations.push({ fact: "gdp.now", value: rate, surface: "the text of the news release" });
  } else {
    // Releases before 2025 print the figure in the text alone. Without a second surface the brief is held.
    reader.add({ id: "gdp.now", value: rate, ...at, locator: "opening sentence" });
  }

  const before = reader.match(new RegExp(`In the (first|second|third|fourth) quarter(?: of (\\d{4}))?, real GDP ${VERB}(?: (\\d+\\.\\d) percent)?`), "how GDP moved in the quarter before");
  const expected = quarter === 1 ? 4 : quarter - 1;
  const previous = `${quarter === 1 ? Number(opening[4]) - 1 : opening[4]}-Q${expected}`;
  if (ordinal(before[1]!) !== expected || (before[2] !== undefined && before[2] !== previous.slice(0, 4))) reader.fail(`it does not compare with ${previous}`);
  reader.add({ id: "gdp.before", value: proseChange(before[3]!, before[4]), ...at, period: previous, locator: "second sentence" });
  reader.add({ id: "period.before", value: previous, unit: "quarter", period: previous, ...named });

  const next = /Next release: ([A-Z][a-z]+ \d{1,2}, \d{4}),? at (\d{1,2}:\d{2} [ap]\.m\.)/.exec(reader.text);
  return {
    releasedOn: reader.releasedOn,
    period,
    periodLabel: `the ${opening[3]} quarter of ${opening[4]}`,
    next: addNext(reader, next ? parseLongDate(next[1]!) : null, next ? clock(next[2]!) : "08:30"),
    facts: reader.facts,
    passages: [STANDING.gdp_advance, STANDING.gdp_later, STANDING.gdp_real, STANDING.gdp_annual],
    confirmations,
  };
}

function render(release: ParsedRelease): ReturnType<LaneATemplate["render"]> {
  const [year, quarter] = release.period.split("-Q");
  return {
    slug: `gdp-${ORDINALS[Number(quarter) - 1]}-quarter-${year}`,
    sourceTitle: `GDP news release (first estimate), ${release.periodLabel}`,
    calculators: [],
    title: computed("GDP, ", level("period.title"), ": ", { ...change("gdp.now", "adverb"), capital: true }, " at an Annual Rate"),
    description: computed("The first estimate of real GDP for the ", level("period"), ": it ", change("gdp.now", "past"), " at an annual rate, with prices and private demand."),
    lead: [
      sentence("Real GDP ", change("gdp.now", "past"), " at an annual rate in the ", level("period"), ", in BEA's first estimate."),
      sentence("In the ", level("period.before"), " it ", change("gdp.before", "past"), "."),
    ],
    blocks: [
      heading("main-figures", "The Main Figures"),
      {
        kind: "table",
        caption: computed("Change at an annual rate, ", level("period")),
        headers: [label("Measure"), label("Change")],
        rows: FIGURES.filter((f) => has(release, f.id)).map((f) => [label(f.name), computed(level(f.id))]),
        footnote: [definition("Seasonally adjusted.")],
      },
      heading("how-to-read-it", "How to Read the Figure"),
      paragraph(
        quoted(["gdp_real"], "Real GDP is adjusted to remove the effects of inflation, so that different periods can be compared."),
        quoted(["gdp_annual"], "Quarterly figures are given at annual rates, unless BEA says otherwise."),
        definition("An annual rate shows what a full year at that pace would bring."),
      ),
      heading("more-estimates", "Later Estimates"),
      paragraph(
        quoted(["gdp_advance"], "The advance estimate comes about a month after the quarter's end and is an early look."),
        quoted(["gdp_later"], "The second and third estimates each use source data that were not available the month before."),
      ),
      ...(release.next === null ? [] : [paragraph(sentence("The next release is scheduled for ", level("next.date"), ", at ", level("next.time"), " Eastern Time."))]),
    ],
    watch: [],
  };
}

export const GDP: LaneATemplate = { id: "bea-gdp", version: 1, eventPrefix: "bea:gdp", agency: "BEA", parse, render };
