/**
 * Checks 1 to 7 of the nine (SPEC_AMENDMENT_2026-12-24-NEWSROOM D2). They are deterministic, and they compare what a sentence
 * claims with what its facts and passages say. Checks 8 and 9 use a model and live in verify.ts. A model can only
 * take text away; it can never overrule a check here.
 */
import { lintArticleCraft, type DraftBundleRecord, type SentenceRecord } from "../../contracts/src/proseLinter.ts";
import { briefContentHash, factsById, surfacesOf, type BriefDocument, type BriefPassage, type Claim, type Surface } from "./claims.ts";
import { combine, formatLevel, passageStates, type Fact } from "./facts.ts";
import { comparableText, isWholeSentence } from "./text.ts";
import type { FactLookup } from "./phrases.ts";

/** Which check of the pipeline found the problem. */
export type CheckNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface Problem {
  readonly check: CheckNumber;
  readonly surface: string;
  readonly detail: string;
}

export const TITLE_LIMIT = 60;
export const DESCRIPTION_LIMIT = 160;

/** Phrases that contain a direction word and say nothing about a direction. */
const NEUTRAL_RE = /\b(?:capital (?:gains?|loss(?:es)?)|less food and energy|up to|less than|more than|no more than|no less than|set up|made up|follow(?:s|ed|ing)? up|higher education|raising money|over the|lower house|growing season|lower court|make up|no later than|cost of living increases?|cost of living adjustments?)\b/g;
const HOLD_PHRASE_RE = /\b(?:not? (?:be )?chang(?:e|es|ed|ing)|no change|did not change|do(?:es)? not change|little changed)\b/g;

const DIRECTIONS = {
  up: /\b(?:ris(?:e|es|en|ing)|rose|increas(?:e|es|ed|ing)|gr(?:ow|ows|own|owing|owth|ew)|gain(?:s|ed)?|climb(?:s|ed|ing)?|higher|up|upward|rais(?:e|es|ed|ing)|larger|bigger|expand(?:s|ed|ing)?|more|jump(?:s|ed)?|surg(?:e|es|ed)|advanc(?:es|ed)|accelerat(?:e|es|ed|ing))\b/,
  down: /\b(?:fall(?:s|en|ing)?|fell|declin(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|drop(?:s|ped|ping)?|lower(?:s|ed|ing)?|down|downward|reduc(?:e|es|ed|ing|tions?)|cuts?|cutting|smaller|fewer|less|shr(?:ink|inks|ank|unk)|slip(?:s|ped)?|decelerat(?:e|es|ed|ing)|loss|losses)\b/,
  hold: /\b(?:unchanged|hold(?:s|ing)?|held|maintain(?:s|ed|ing)?|keep(?:s|ing)?|kept|same|steady|remain(?:s|ed|ing)?|stay(?:s|ed|ing)?|HOLD)\b/,
} as const;
type Direction = keyof typeof DIRECTIONS;

const words = (sentence: string): string => comparableText(sentence.replace(/n[’']t\b/g, " not"));
const plainWords = (sentence: string): string => words(sentence).replace(HOLD_PHRASE_RE, "HOLD").replace(NEUTRAL_RE, " ");

export function directionsOf(sentence: string): ReadonlySet<Direction> {
  const text = plainWords(sentence);
  return new Set((Object.keys(DIRECTIONS) as Direction[]).filter((d) => DIRECTIONS[d].test(text)));
}

const NEGATION_RE = /\b(?:not|no|never|without|nor|cannot|neither|none|nobody|nothing|unless|except|excluding|excludes?|ineligible|exempt|prohibit(?:s|ed)?|bars?|barred|den(?:y|ies|ied))\b/;
const negations = (sentence: string): number => [...plainWords(sentence).matchAll(new RegExp(NEGATION_RE, "g"))].length;
export const isNegated = (sentence: string): boolean => NEGATION_RE.test(plainWords(sentence));

const HEDGE_RE = /\b(?:expect(?:s|ed|ing)?|anticipat(?:e|es|ed|ing)|plan(?:s|ned|ning)?|project(?:s|ed)|intend(?:s|ed)?|propos(?:e|es|ed|al|als)|assum(?:e|es|ed|ing)|may|might|could|would|likely|estimated|estimates? that|forecasts?|schedul(?:e|es|ed)|tentative|subject to|if(?! any\b)|preliminary|consider(?:s|ed|ing)?|request(?:s|ed)?|seek(?:s|ing)?|recommend(?:s|ed)?|due)\b/;
/** "Up to $1,000" and "more than $1,000" hold the same figure and say the opposite. "No more than" is a ceiling, and "no less than" a floor. */
const NO_LESS_RE = /\b(?:no|not) (?:less|fewer|lower|earlier) than\b/g;
const NO_MORE_RE = /\b(?:(?:no|not) (?:more|greater|higher|later) than|(?:not|never|cannot) (?:to )?exceed(?:ing)?)\b/g;
const CEILING_RE = /\b(?:CEILING|up to|(?:less|fewer|lower|earlier) than|at most|under(?= \$\d| \d[0-9.,]*%)|below|maximum|lesser of|smaller of|limit(?:s|ed)? (?:to|of|is|are)|cap(?:s|ped)?|within|or (?:less|fewer))\b/;
const FLOOR_RE = /\b(?:FLOOR|(?:more|greater|higher|later) than|at least|over(?= \$\d| \d[0-9.,]*%)|above|minimum|exceed(?:s|ed|ing)?|in excess of|or (?:more|higher|greater))\b/;

function boundsOf(sentence: string): { readonly ceiling: boolean; readonly floor: boolean } {
  const text = words(sentence).replace(NO_LESS_RE, "FLOOR").replace(NO_MORE_RE, "CEILING");
  return { ceiling: CEILING_RE.test(text), floor: FLOOR_RE.test(text) };
}

const PROMISE_RE = /\b(?:will|shall)\b/;
const DUTY_RE = /\b(?:must|required?|requires|shall|has to|have to|mandatory)\b/;
const OPTION_RE = /\b(?:may|can|could|option(?:al|ally)?|voluntar(?:y|ily)|elect(?:s|ed)?|choose|allowed|permitted|eligible)\b/;

export const isHedged = (sentence: string): boolean => HEDGE_RE.test(words(sentence));

/** Compares one sentence with the passages behind it. Used on briefs, and by the evaluation on corrupted sentences. */
export function passageProblems(sentence: string, passages: readonly string[]): readonly { readonly check: 3 | 4; readonly detail: string }[] {
  const problems: { check: 3 | 4; detail: string }[] = [];
  const said = passages.map(words);
  const everything = ` ${said.join(" ")} `;

  // Check 3 for quoted text: every figure, date and amount stands in a passage.
  for (const token of new Set(figureTokens(sentence))) if (!everything.includes(` ${token} `)) problems.push({ check: 3, detail: `'${token}' is in none of its passages` });

  // Check 4.
  const theirs = new Set(passages.flatMap((p) => [...directionsOf(p)]));
  for (const d of directionsOf(sentence)) if (!theirs.has(d)) problems.push({ check: 4, detail: `it says '${DIRECTIONS[d].exec(plainWords(sentence))?.[0]}', and its passages do not` });
  if (isNegated(sentence) !== passages.some(isNegated)) problems.push({ check: 4, detail: isNegated(sentence) ? "it is negative, and its passages are not" : "a passage is negative, and it is not" });
  if (negations(sentence) > 1 && negations(sentence) > passages.reduce((n, p) => n + negations(p), 0)) problems.push({ check: 4, detail: "it has more negatives than its passages" });
  const bounds = boundsOf(sentence);
  const theirBounds = passages.map(boundsOf);
  if (bounds.ceiling && !theirBounds.some((b) => b.ceiling)) problems.push({ check: 4, detail: "it states an upper limit, and no passage does" });
  if (bounds.floor && !theirBounds.some((b) => b.floor)) problems.push({ check: 4, detail: "it states a lower limit, and no passage does" });
  const own = words(sentence);
  const firm = passages.filter((p) => !isHedged(p));
  if (!isHedged(sentence) && firm.length === 0) problems.push({ check: 4, detail: "its passages speak of plans or expectations, and it states a fact" });
  if (PROMISE_RE.test(own) && !said.some((p) => PROMISE_RE.test(p))) problems.push({ check: 4, detail: "it says 'will', and no passage does" });
  if (DUTY_RE.test(own) && !said.some((p) => DUTY_RE.test(p))) problems.push({ check: 4, detail: "it states a duty, and no passage does" });
  if (OPTION_RE.test(own) && !DUTY_RE.test(own) && said.some((p) => DUTY_RE.test(p)) && !said.some((p) => OPTION_RE.test(p))) problems.push({ check: 4, detail: "a passage states a duty, and it states an option" });
  return problems;
}

const AMOUNT_WORDS_RE = /\b(?:hundred|thousand|million|billion|trillion|percent|doubl(?:e|ed|es)|tripl(?:e|ed|es)|half|halved|twice|quarterly|monthly|yearly|annual(?:ly)?|weekly|daily|january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g;

/** Digits, amount words and dates of a sentence, as comparableText writes them. */
export function figureTokens(sentence: string): readonly string[] {
  const text = words(sentence);
  return [...text.split(" ").filter((t) => /\d/.test(t)), ...[...text.matchAll(AMOUNT_WORDS_RE)].map((m) => m[0])];
}

const literalText = (claim: Claim): string => claim.phrases.map((p) => ("text" in p ? p.text : " ")).join("");

function surfaceProblems(surface: Surface, passages: ReadonlyMap<string, BriefPassage>, facts: FactLookup): readonly Problem[] {
  const { name, claim, text } = surface;
  const found = (check: CheckNumber, detail: string): Problem => ({ check, surface: name, detail: `${detail}: "${text}"` });
  const problems: Problem[] = [];
  if (text.trim() === "" || text !== text.trim() || / {2}/.test(text)) problems.push(found(1, "the text is empty or badly spaced"));
  if (/[<>]|https?:|www\./i.test(text)) problems.push(found(2, "text holds markup or an address"));
  const typed = literalText(claim);

  if (claim.basis === "quoted") {
    const cited = (claim.passages ?? []).map((id) => passages.get(id));
    if (cited.some((p) => p === undefined)) return [...problems, found(3, "it names a passage that is not there")];
    const quotes = cited.map((p) => p!.text);
    return [...problems, ...passageProblems(text, quotes).map((p) => found(p.check, p.detail))];
  }
  // Without a passage, a figure or a direction has to come from a fact.
  if (/\d/.test(typed)) problems.push(found(3, "a figure is typed into the text"));
  const wordsFor = [...directionsOf(typed)].filter((d) => d !== "hold");
  if (wordsFor.length > 0 && claim.basis !== "definition") problems.push(found(4, `'${wordsFor.map((d) => DIRECTIONS[d].exec(plainWords(typed))![0]).join("', '")}' is typed, not taken from the sign of a fact`));
  const used = claim.phrases.flatMap((p) => ("fact" in p ? [p] : []));
  if (claim.basis === "computed" && used.length === 0) problems.push(found(3, "it is called computed, and it states no fact"));
  // A definition may name something that has a digit in its name. It never states an amount.
  if ((claim.basis === "definition" || claim.basis === "label") && used.some((p) => !["name", "month", "quarter", "date"].includes(facts.get(p.fact)?.unit ?? ""))) {
    problems.push(found(3, `a ${claim.basis} states a figure`));
  }
  return problems;
}

function factProblems(fact: Fact, facts: FactLookup, passages: ReadonlyMap<string, BriefPassage>, doc: BriefDocument): string | null {
  const { evidence } = fact;
  switch (evidence.kind) {
    case "release":
      return doc.template === null ? "it is said to come from the release, and no parser is named" : null;
    case "passage": {
      const passage = passages.get(evidence.passage);
      if (!passage) return `passage '${evidence.passage}' is not there`;
      return passageStates(passage.text, evidence.anchor, fact) ? null : `the passage does not state ${formatLevel(fact)} after '${evidence.anchor}'`;
    }
    case "derived": {
      const inputs = evidence.of.map((id) => facts.get(id));
      if (inputs.length < 2 || inputs.some((f) => f === undefined)) return "an input is missing";
      // A fact that rests on itself, or on another derived fact, could never be traced to a source.
      if (inputs.some((f) => f!.evidence.kind === "derived")) return "it is derived from a derived fact";
      const now = combine(evidence.op, inputs.map((f) => f!.value));
      return Number(now) === Number(fact.value) ? null : `the ${evidence.op} of its inputs is ${now}`;
    }
    default: {
      const never: never = evidence;
      return `unknown evidence ${JSON.stringify(never)}`;
    }
  }
}

/** Every problem in a brief, or an empty list. */
export function briefProblems(doc: BriefDocument): readonly Problem[] {
  const facts = factsById(doc);
  const passages = new Map(doc.passages.map((p) => [p.id, p]));
  const problems: Problem[] = [];
  const add = (check: CheckNumber, surface: string, detail: string): void => void problems.push({ check, surface, detail });

  if (facts.size !== doc.facts.length) add(3, "facts", "two facts share an id");
  if (passages.size !== doc.passages.length) add(5, "passages", "two passages share an id");

  let surfaces: readonly Surface[];
  try {
    surfaces = surfacesOf(doc);
  } catch (err) {
    return [...problems, { check: 3, surface: "facts", detail: err instanceof Error ? err.message : String(err) }];
  }
  for (const s of surfaces) problems.push(...surfaceProblems(s, passages, facts));
  const textOf = (name: string): string => surfaces.find((s) => s.name === name)?.text ?? "";
  if (textOf("title").length > TITLE_LIMIT) add(1, "title", `it has ${textOf("title").length} characters`);
  if (textOf("description").length > DESCRIPTION_LIMIT) add(1, "description", `it has ${textOf("description").length} characters`);
  if (doc.title.basis === "label" || doc.lead.some((c) => c.basis === "label")) add(1, "title", "a title or a lead asserts something, so it needs evidence");
  const headingIds = doc.blocks.flatMap((b) => (b.kind === "heading" ? [b.id] : []));
  if (new Set(headingIds).size !== headingIds.length) add(1, "headings", "two headings share an id");

  for (const fact of doc.facts) {
    const problem = factProblems(fact, facts, passages, doc);
    if (problem !== null) add(3, `fact:${fact.id}`, problem);
  }
  for (const p of doc.passages) {
    if (!isWholeSentence(p.text) || p.end - p.start !== p.text.length) add(5, `passage:${p.id}`, "it is not one whole sentence of the document");
  }

  // Check 6: whatever the title states has to be confirmed by a second official surface, or by an addition.
  const headline = doc.title.phrases.flatMap((p) => ("fact" in p && !["name", "date", "month", "quarter"].includes(facts.get(p.fact)!.unit) ? [p.fact] : []));
  for (const c of doc.confirmations) {
    const confirmed = facts.get(c.fact);
    if (!confirmed || Number(confirmed.value) !== Number(c.value)) add(6, "title", `${c.surface} gives ${c.value} for ${c.fact}`);
  }
  for (const id of headline) {
    const added = doc.facts.some((f) => f.evidence.kind === "derived" && f.evidence.op === "sum" && Number(f.value) === Number(facts.get(id)!.value) && f.id !== id);
    if (!added && !doc.confirmations.some((c) => c.fact === id)) add(6, "title", `no second official surface confirms ${id}`);
  }

  for (const issue of lintArticleCraft(craftBundle(surfaces), null)) add(7, "craft", issue.detail);
  // The record names the text it vouches for, so an edit after the checks shows.
  const verifiedModels = new Set((doc.verification?.models ?? []).map((m) => m.trim()).filter((m) => m !== ""));
  if (doc.lane === "B" && (doc.verification?.canaryPassed !== true || doc.verification.contentSha256 !== briefContentHash(doc) || verifiedModels.size < 2)) add(7, "verification", "a brief written by a model needs a passed canary for exactly this text");
  return problems;
}

/** The brief as the T-55 craft linter reads it. */
export function craftBundle(surfaces: readonly Surface[]): DraftBundleRecord {
  return {
    deskCode: "releases",
    kind: { type: "narrative" },
    leadClaimId: "lead",
    protocolPrimaryClaimId: null,
    claims: [],
    sentences: surfaces.flatMap((s, paragraph) => {
      const fields: readonly SentenceRecord["field"][] = s.name === "title" ? ["headline", "seoTitle"] : ["body"];
      return fields.map((field) => ({ field, paragraph, text: s.text, claimIds: [] }));
    }),
    quotes: [],
    attributedSpans: [],
    riskFlags: [],
    heroAssetSha256: null,
  };
}
