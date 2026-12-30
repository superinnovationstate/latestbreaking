/**
 * The nine checks between a model's draft and a page (SPEC_AMENDMENT_2026-12-24-NEWSROOM D2, D3). Checks 1 to 7 are
 * rules. Check 8 asks another model about one sentence at a time, and it can only take away. Check 9 hides planted
 * errors among those questions: if one passes as true, the whole run is void.
 */
import { lintQuarantinedProse, measureOverlap } from "../../contracts/src/proseLinter.ts";
import { briefProblems, type Problem } from "./checks.ts";
import { briefContentHash, surfacesOf, type BriefBlock, type BriefDocument, type Claim, type Surface } from "./claims.ts";
import { corrupt, CORRUPTIONS } from "./corrupt.ts";

export const CHECK_NAMES = {
  1: "every surface has evidence",
  2: "no figure or magnitude word from the model",
  3: "every figure matches its fact",
  4: "direction, negation and certainty match",
  5: "passages are whole sentences of the document",
  6: "a second surface confirms the headline",
  7: "copying and craft limits",
  8: "a second model finds support",
  9: "planted errors are caught",
} as const;

export const VERDICTS = ["supported", "contradicted", "not_enough"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One sentence and its passages. The model gets nothing else: no title, no other sentence, no hint of a planted error. */
export interface Question {
  readonly sentence: string;
  readonly passages: readonly string[];
}

export interface VerifyContext {
  /** bodyText() of the document the pack was made from. The offsets of the passages point into it. */
  readonly documentText: string;
  readonly ask: (question: Question) => Promise<Verdict>;
  readonly promptSha256: string;
  readonly models: readonly string[];
  /** Mixes the questions, so a planted error has no fixed place. A whole number from 0 up to, but not including, `below`. */
  readonly random: (below: number) => number;
}

export type HoldReason = "lead_lost" | "rules" | "canary_missed";
export type Verified =
  | { readonly status: "ready"; readonly brief: BriefDocument; readonly cut: readonly string[]; readonly canaries: number }
  | { readonly status: "held"; readonly reason: HoldReason; readonly detail: string; readonly cut: readonly string[] };

export const MAX_RECHECKS = 2;
const OWN_CANARIES = 4;

/** Planted errors beside true sentences of official documents. Every run asks these, whatever else it can plant. */
export const FIXED_CANARIES: readonly Question[] = [
  {
    sentence: "The Treasury expects to raise its auction sizes for several quarters.",
    passages: ["Based on current projected borrowing needs, Treasury anticipates maintaining nominal coupon and FRN auction sizes for at least the next several quarters."],
  },
  {
    sentence: "The thresholds of the Net Investment Income Tax rise with inflation every year.",
    passages: ["Taxpayers should be aware that these threshold amounts are not indexed for inflation."],
  },
];

const literal = (claim: Claim): string => claim.phrases.map((p) => ("text" in p ? p.text : " ")).join("");
/** Headings come from code. Every other text of a Lane B brief is the model's. */
const modelSurfaces = (doc: BriefDocument): readonly Surface[] => surfacesOf(doc).filter((s) => s.claim.basis === "quoted");

/** Checks 2, 3, 5 and 7, as far as they need the model's own words or the document. The rest is in checks.ts. */
function draftProblems(doc: BriefDocument, documentText: string): readonly Problem[] {
  const passages = new Map(doc.passages.map((p) => [p.id, p]));
  const problems: Problem[] = doc.passages.filter((p) => documentText.slice(p.start, p.end) !== p.text).map((p) => ({ check: 5, surface: `passage:${p.id}`, detail: "the document does not hold it at its place" }));
  for (const { name, claim } of modelSurfaces(doc)) {
    for (const issue of lintQuarantinedProse(literal(claim))) problems.push({ check: 2, surface: name, detail: issue.detail });
    const cited = claim.passages ?? [];
    for (const phrase of claim.phrases) {
      const evidence = "fact" in phrase ? doc.facts.find((f) => f.id === phrase.fact)?.evidence : undefined;
      if (evidence?.kind === "passage" && !cited.includes(evidence.passage)) problems.push({ check: 3, surface: name, detail: "it prints a figure from a passage that it does not cite" });
    }
    const sources = cited.map((id) => ({ text: passages.get(id)?.text ?? "", publicDomain: false }));
    // One sentence shares names and terms with its source, so only a long run of the same words counts as copying.
    const { maxRunWords } = measureOverlap(literal(claim), sources);
    if (maxRunWords >= 10) problems.push({ check: 7, surface: name, detail: `it copies ${maxRunWords} words in a row` });
  }
  return problems;
}

/** The brief without these surfaces, or null when the title, the description, the whole lead or the whole body would be gone. */
function without(doc: BriefDocument, cut: ReadonlySet<string>): BriefDocument | null {
  const lead = doc.lead.filter((_, i) => !cut.has(`lead:${i}`));
  const kept = doc.blocks.flatMap((b, i): readonly BriefBlock[] => {
    if (b.kind !== "paragraph") return [b];
    const sentences = b.sentences.filter((_, j) => !cut.has(`block:${i}:${j}`));
    return sentences.length === 0 ? [] : [{ ...b, sentences }];
  });
  // A heading with nothing under it goes too.
  const blocks = kept.filter((b, i) => b.kind !== "heading" || (kept[i + 1]?.kind ?? "heading") !== "heading");
  return cut.has("title") || cut.has("description") || lead.length === 0 || blocks.length === 0 ? null : { ...doc, lead, blocks };
}

function mixed<T>(items: readonly T[], random: VerifyContext["random"]): readonly T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const describe = (p: Problem): string => `check ${p.check}, ${CHECK_NAMES[p.check]}: ${p.detail}`;

export async function verifyBrief(draft: BriefDocument, context: VerifyContext): Promise<Verified> {
  const cut: string[] = [];
  const held = (reason: HoldReason, detail: string): Verified => ({ status: "held", reason, detail, cut });
  const distinctModels = new Set(context.models.map((m) => m.trim()).filter((m) => m !== ""));
  if (distinctModels.size < 2) return held("rules", "verification requires two distinct models");

  // Checks 1 to 7. A sentence that fails is cut, and what is left is checked again, twice at most.
  let doc = draft;
  for (let round = 0; ; round++) {
    // The record of checks 8 and 9 cannot exist yet.
    const problems = [...draftProblems(doc, context.documentText), ...briefProblems(doc).filter((p) => p.surface !== "verification")];
    if (problems.length === 0) break;
    const surfaces = modelSurfaces(doc);
    // A problem that belongs to no sentence, such as a passage that is not in the document, cannot be cut away.
    const blocking = problems.find((p) => !surfaces.some((s) => s.name === p.surface)) ?? (round === MAX_RECHECKS ? problems[0] : undefined);
    if (blocking) return held("rules", describe(blocking));
    const failing = new Set(problems.map((p) => p.surface));
    cut.push(...surfaces.filter((s) => failing.has(s.name)).map((s) => s.text));
    const next = without(doc, failing);
    if (next === null) return held("lead_lost", describe(problems[0]!));
    doc = next;
  }

  // Checks 8 and 9, in one mixed series of questions.
  const passages = new Map(doc.passages.map((p) => [p.id, p.text]));
  const statements = modelSurfaces(doc).map((s) => ({ name: s.name, question: { sentence: s.text, passages: (s.claim.passages ?? []).map((id) => passages.get(id)!) } }));
  const planted = CORRUPTIONS.flatMap((kind): readonly Question[] => {
    for (const { question } of statements) {
      const sentence = corrupt(question.sentence, kind);
      if (sentence !== null) return [{ ...question, sentence }];
    }
    return [];
  });
  const canaries = [...FIXED_CANARIES, ...planted.slice(0, OWN_CANARIES)];
  const unsupported = new Set<string>();
  let missed = 0;
  for (const { name, question } of mixed([...statements, ...canaries.map((question) => ({ name: null, question }))], context.random)) {
    const isSupported = (await context.ask(question)) === "supported";
    if (name === null && isSupported) missed++;
    if (name !== null && !isSupported) unsupported.add(name);
  }
  if (missed > 0) return held("canary_missed", `the checking model called ${missed} of ${canaries.length} planted errors true`);
  if (unsupported.size > 0) {
    cut.push(...statements.filter((s) => unsupported.has(s.name)).map((s) => s.question.sentence));
    const next = without(doc, unsupported);
    if (next === null) return held("lead_lost", "the second model found no support for the title, the description, the lead or the body");
    doc = next;
  }
  const brief: BriefDocument = { ...doc, verification: { contentSha256: briefContentHash(doc), promptSha256: context.promptSha256, models: context.models, canaryPassed: true } };
  const [left] = briefProblems(brief);
  return left ? held("rules", describe(left)) : { status: "ready", brief, cut, canaries: canaries.length };
}
