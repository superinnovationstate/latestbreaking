/**
 * Sentences as phrases. A word that says which way a figure moved is chosen here from the sign of the fact, so
 * the words can never contradict the data.
 */
import { formatLevel, type Fact } from "./facts.ts";

export const CHANGE_FORMS = {
  /** rose 0.4% | fell 0.1% */
  past: ["rose #", "fell #", "changed by less than ~"],
  /** 3.7% higher | 3.7% lower */
  comparative: ["# higher", "# lower", "less than ~ different"],
  /** up 3.7% | down 0.1% */
  adverb: ["up #", "down #", "little changed"],
  /** up | down | unchanged, before "from" */
  direction: ["up", "down", "unchanged"],
  /** 6,000 more | 6,000 fewer */
  count: ["# more", "# fewer", "no more or fewer"],
  /** a gain of 144,000 | a loss of 6,000 */
  noun: ["a gain of #", "a loss of #", "no change"],
  /** what an agency did to a figure it had published */
  revision: ["raised", "lowered", "left unchanged"],
  /** what a committee did to a rate */
  policy: ["raised", "lowered", "kept"],
  /** the word between that and the rate */
  policy_to: ["to", "to", "at"],
} as const satisfies Readonly<Record<string, readonly [up: string, down: string, none: string]>>;
export type ChangeForm = keyof typeof CHANGE_FORMS;

export type Phrase =
  | { readonly text: string }
  | { readonly fact: string; readonly as: "level" | "size"; readonly capital?: true }
  | { readonly fact: string; readonly as: "change"; readonly form: ChangeForm; readonly capital?: true };

export type FactLookup = ReadonlyMap<string, Fact>;

const NUMERIC = new Set(["percent", "percentage_points", "usd", "usd_billions", "jobs", "count"]);
const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** -1, 0 or 1. Zero means that the printed figure rounds to nothing. */
export const signOf = (fact: Pick<Fact, "value">): -1 | 0 | 1 => Math.sign(Number(fact.value)) as -1 | 0 | 1;

function changeWords(fact: Fact, form: ChangeForm): string {
  const [up, down, none] = CHANGE_FORMS[form];
  const sign = signOf(fact);
  const size = formatLevel({ unit: fact.unit, value: fact.value.replace("-", "") });
  const decimals = fact.value.split(".")[1]?.length ?? 0;
  const smallest = formatLevel({ unit: fact.unit, value: decimals === 0 ? "1" : `0.${"0".repeat(decimals - 1)}1` });
  return (sign > 0 ? up : sign < 0 ? down : none).replace("#", size).replace("~", smallest);
}

export function renderPhrase(phrase: Phrase, facts: FactLookup): string {
  if ("text" in phrase) return phrase.text;
  const fact = facts.get(phrase.fact);
  if (!fact) throw new Error(`Unknown fact '${phrase.fact}'`);
  if (phrase.as !== "level" && !NUMERIC.has(fact.unit)) throw new Error(`Fact '${fact.id}' is a ${fact.unit}, which has no size or direction`);
  const words =
    phrase.as === "change" ? changeWords(fact, phrase.form) : phrase.as === "size" ? formatLevel({ unit: fact.unit, value: fact.value.replace("-", "") }) : formatLevel(fact);
  return phrase.capital ? capitalized(words) : words;
}

export const renderPhrases = (phrases: readonly Phrase[], facts: FactLookup): string => phrases.map((p) => renderPhrase(p, facts)).join("");
