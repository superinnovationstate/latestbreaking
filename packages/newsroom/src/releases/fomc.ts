/**
 * The FOMC's decision on the target range (R3.6 as amended by D1): the range, the change, the vote and the date, and
 * nothing about why or what comes next. The implementation note is the second surface.
 */
import { change, computed, label, level, quoted, size, type Confirmation } from "../claims.ts";
import { combine, longDate, monthName } from "../facts.ts";
import { bodyText } from "../text.ts";
import { UnreadableRelease, heading, openRelease, paragraph, sentence, type LaneATemplate, type OpenRelease, type ParsedRelease } from "./common.ts";
import { STANDING } from "./standing.ts";

/** The Board prints ordinary and non-breaking hyphens, and dashes. */
const HYPHEN = "[-\\u2010\\u2011\\u2013]";
const RATE = `(\\d{1,2}(?:${HYPHEN}[1357]/[248])?|[1357]/[248])`;

/** "4-1/4" as "4.25". */
export function rateValue(printed: string): string {
  const m = /^(?:(\d{1,2})|(?:(\d{1,2})-)?([1357])\/([248]))$/.exec(printed.replace(new RegExp(HYPHEN, "g"), "-"));
  const value = m === null ? Number.NaN : Number(m[1] ?? m[2] ?? 0) + (m[3] === undefined ? 0 : Number(m[3]) / Number(m[4]));
  if (!(value <= 25)) throw new UnreadableRelease(`'${printed}' is not a rate`);
  return value.toFixed(Number.isInteger(value * 100) ? 2 : 3);
}

const countNames = (list: string): number => new Set((list.match(/[A-Z][a-z]+ (?:[A-Z]\. )?[A-Z][a-z]+/g) ?? []).filter((n) => n !== "Vice Chair")).size;

function readVote(reader: OpenRelease): readonly [inFavor: number, against: number] {
  const counted = new RegExp(`for release by an? (\\d{1,2}) ?${HYPHEN} ?(\\d{1,2}) vote`).exec(reader.text);
  if (counted) return [Number(counted[1]), Number(counted[2])];
  const inFavor = reader.match(
    /Voting for the monetary policy action were (.*?)\. (?=[A-Z][a-z]+ (?:[A-Z]\. )?[A-Z][a-z]+ voted|Voting against|Absent|For media|Implementation Note)/,
    "how the committee voted",
  )[1]!;
  const against = /Voting against (?:this|the) (?:monetary policy )?action (?:was|were) (.*?)(?=Absent|For media|Implementation Note)/.exec(reader.text)?.[1];
  return [countNames(inFavor), countNames(against ?? "")];
}

function parse(html: string, url: string): ParsedRelease {
  const reader = openRelease(html, url, /[A-Z][a-z]+ \d{1,2}, \d{4}(?=\s+Federal Reserve issues FOMC statement)/);
  const period = reader.releasedOn;
  const decision = reader.match(
    new RegExp(`the Committee decided to (maintain|raise|lower) the target range for the federal funds rate (?:by ${RATE} percentage points? )?(?:at|to) ${RATE} to ${RATE} percent`, "i"),
    "what was decided about the target range",
  );
  const [verb, by] = [decision[1]!.toLowerCase(), decision[2]];
  const [low, high] = [rateValue(decision[3]!), rateValue(decision[4]!)];
  const width = Number(combine("difference", [high, low]));
  if (width <= 0 || width > 0.5) reader.fail(`${low} to ${high} is not a target range`);
  if ((verb === "maintain") !== (by === undefined)) reader.fail(`it says '${verb}' and gives ${by === undefined ? "no step" : "a step"}`);
  const step = by === undefined ? "0.00" : rateValue(by);
  if (Number(step) > 1) reader.fail(`a step of ${step} points is outside what this template covers`);
  const [inFavor, against] = readVote(reader);
  if (inFavor + against < 7 || inFavor + against > 12 || inFavor <= against) reader.fail(`a vote of ${inFavor} to ${against} is not possible`);

  const at = { basis: "as announced", period };
  reader.add({ id: "decided", value: period, unit: "date", ...at, locator: "date of the statement" });
  reader.add({ id: "range.low", value: low, unit: "percent", ...at, locator: "decision sentence" });
  reader.add({ id: "range.high", value: high, unit: "percent", ...at, locator: "decision sentence" });
  reader.add({ id: "range.change", value: verb === "lower" ? `-${step}` : step, unit: "percentage_points", ...at, locator: "decision sentence" });
  reader.add({ id: "vote.for", value: String(inFavor), unit: "count", ...at, locator: "vote" });
  reader.add({ id: "vote.against", value: String(against), unit: "count", ...at, locator: "vote" });
  return {
    releasedOn: period,
    period,
    periodLabel: longDate(period),
    next: null,
    facts: reader.facts,
    passages: [STANDING.ffr_what, STANDING.ffr_effects, STANDING.fomc_eight],
    confirmations: [],
  };
}

function readNote(html: string, release: ParsedRelease): readonly Confirmation[] {
  const note = bodyText(html).replaceAll("\n", " ");
  if (!note.includes(`statement on ${longDate(release.period)}`)) throw new UnreadableRelease("the implementation note belongs to another meeting");
  const range = new RegExp(`federal funds rate in a target range of ${RATE} to ${RATE} percent`).exec(note);
  if (!range) throw new UnreadableRelease("the implementation note names no target range");
  const surface = "the implementation note";
  // The note has the discount rate move by the same step as the target range. When nothing moves it says "maintain".
  const step = new RegExp(`approve a ${RATE} percentage point (increase|decrease) in the primary credit rate`).exec(note);
  const kept = /voted (?:unanimously )?to maintain the interest rate paid on reserve balances/.test(note);
  if ((step === null) !== kept) throw new UnreadableRelease("the implementation note does not say whether rates moved");
  return [
    { fact: "range.change", value: step === null ? "0.00" : `${step[2] === "decrease" ? "-" : ""}${rateValue(step[1]!)}`, surface },
    { fact: "range.low", value: rateValue(range[1]!), surface },
    { fact: "range.high", value: rateValue(range[2]!), surface },
  ];
}

function render(release: ParsedRelease): ReturnType<LaneATemplate["render"]> {
  const { period } = release;
  const hasStep = release.facts.some((f) => f.id === "range.change" && Number(f.value) !== 0);
  const to = [change("range.change", "policy_to"), " ", level("range.low"), " to ", level("range.high")] as const;
  return {
    slug: `fed-decision-${monthName(period).toLowerCase()}-${Number(period.slice(8))}-${period.slice(0, 4)}`,
    sourceTitle: `FOMC statement, ${release.periodLabel}`,
    calculators: ["treasury-bill-auction-yields", "treasury-par-yield-curve"],
    title: computed("Fed Decision: Rate ", { ...change("range.change", "policy"), capital: true }, " ", ...to),
    description: computed("The Federal Reserve ", change("range.change", "policy"), " its target range for the federal funds rate ", ...to, " on ", level("decided"), "."),
    lead: [
      sentence("On ", level("decided"), ", the Federal Open Market Committee ", change("range.change", "policy"), " its target range for the federal funds rate ", ...to, "."),
      ...(hasStep ? [sentence("The change was ", size("range.change"), ".")] : []),
      sentence("The vote was ", level("vote.for"), " to ", level("vote.against"), "."),
    ],
    blocks: [
      heading("the-decision", "The Decision"),
      {
        kind: "table",
        caption: computed("FOMC decision, ", level("decided")),
        headers: [label("Item"), label("Figure")],
        rows: [
          [label("Target range, bottom"), computed(level("range.low"))],
          [label("Target range, top"), computed(level("range.high"))],
          [label("Change"), computed(level("range.change"))],
          [label("Votes for the decision"), computed(level("vote.for"))],
          [label("Votes against"), computed(level("vote.against"))],
        ],
        footnote: [],
      },
      heading("what-the-rate-is", "What the Rate Is"),
      paragraph(
        quoted(["ffr_what"], "The federal funds rate is the interest rate at which banks and other depository institutions lend balances at the Federal Reserve to each other overnight."),
        quoted(["ffr_effects"], "Changes in it affect other short-term interest rates, long-term interest rates, and the amount of money and credit."),
      ),
      paragraph(quoted(["fomc_eight"], "The committee holds eight regularly scheduled meetings per year.")),
    ],
    watch: [],
  };
}

export const FOMC: LaneATemplate = {
  id: "fed-fomc",
  version: 1,
  eventPrefix: "fed:fomc",
  agency: "Federal Reserve Board",
  parse,
  second: { urlFor: (url) => url.replace(/a\.htm$/, "a1.htm"), read: readNote },
  render,
};
