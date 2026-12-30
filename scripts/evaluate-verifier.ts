#!/usr/bin/env node
/**
 * Measures how many planted errors the checks catch (SPEC_AMENDMENT_2026-12-24-NEWSROOM D3). The 200 sentences come from
 * the site's own evidence: true statements beside the official passages that support them, each with one error added.
 *
 * tests/unit/lane-b.spec.ts runs the rules on them. With --model this asks the locked checking model too, for about
 * $1. Run it before Lane B leaves shadow, and after any change to newsroom/models.lock.json.
 */
import fs from "node:fs";
import { passagesOf, statementsOf, surfacesOfPage, type EvidenceLedger } from "../packages/compiler/src/evidence.ts";
import { ALL_UTILITY_PAGES } from "../packages/compiler/src/content/wave1Catalog.ts";
import type { PageSourceDocument } from "../packages/contracts/src/types.ts";
import { createMeter } from "../packages/newsroom/src/budget.ts";
import { passageProblems } from "../packages/newsroom/src/checks.ts";
import { corrupt, CORRUPTIONS, type Corruption } from "../packages/newsroom/src/corrupt.ts";
import { isWholeSentence } from "../packages/newsroom/src/text.ts";
import type { Question } from "../packages/newsroom/src/verify.ts";
import { runCli, UsageError } from "./lib/cli.ts";
import { loadModels, verifierWith } from "./lib/models.ts";

export const PER_KIND: Readonly<Record<Corruption, number>> = { number: 40, direction: 30, negation: 40, date: 30, subject: 30, certainty: 30 };

export interface PlantedError extends Question {
  readonly kind: Corruption;
  readonly truth: string;
}

/** Statements that rest on quoted passages alone, in the order of the ledger. The rules already agree with each. */
export function trueStatements(ledger: EvidenceLedger, pages: readonly PageSourceDocument[]): readonly Question[] {
  return pages.flatMap((page) => {
    const entries = new Map((ledger.pages[page.slug] ?? []).map((e) => [e.surface, e]));
    return surfacesOfPage(page).flatMap((surface) => {
      const entry = entries.get(surface.name);
      return statementsOf(surface).flatMap((sentence, i): readonly Question[] => {
        const basis = entry?.sentences[i];
        if (typeof basis !== "object" || !("official" in basis)) return [];
        const question = { sentence, passages: passagesOf({ ...entry!, sentences: [basis] }).map((p) => p.quote) };
        return passageProblems(question.sentence, question.passages).length === 0 ? [question] : [];
      });
    });
  });
}

/** Official sentences as statements of their own, for the kinds of error that our own text offers too few places for. */
const officialSentences = (ledger: EvidenceLedger): readonly Question[] =>
  [...new Set(Object.values(ledger.pages).flat().flatMap((e) => passagesOf(e).map((p) => p.quote)))].filter((q) => isWholeSentence(q) && q.length < 400).map((q) => ({ sentence: q, passages: [q] }));

/** One sentence can carry several kinds of error, and never the same one twice. */
export function evaluationSet(ledger: EvidenceLedger, pages: readonly PageSourceDocument[]): readonly PlantedError[] {
  const statements = [...trueStatements(ledger, pages), ...officialSentences(ledger)];
  const used = new Set<string>();
  return CORRUPTIONS.flatMap((kind) => {
    const planted: PlantedError[] = [];
    for (const { sentence: truth, passages } of statements) {
      if (planted.length === PER_KIND[kind]) break;
      const sentence = corrupt(truth, kind);
      if (sentence === null || used.has(sentence)) continue;
      used.add(sentence);
      planted.push({ kind, truth, sentence, passages });
    }
    return planted;
  });
}

const USAGE = `Usage: node scripts/evaluate-verifier.ts [--model]

--model also asks the checking model of newsroom/models.lock.json, and needs ANTHROPIC_API_KEY. At most $5 is spent.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const ledger = JSON.parse(fs.readFileSync("content/evidence.json", "utf8")) as EvidenceLedger;
    const set = evaluationSet(ledger, ALL_UTILITY_PAGES);
    const apiKey = process.env["ANTHROPIC_API_KEY"];
    const useModel = args.includes("--model");
    if (useModel && !apiKey) throw new UsageError("ANTHROPIC_API_KEY is not set");
    const models = loadModels();
    const ask = useModel && apiKey ? verifierWith(models, { apiKey, apiVersion: models.lock.api_version, meter: createMeter(5_000_000) }) : null;

    const misses: PlantedError[] = [];
    for (const kind of CORRUPTIONS) {
      const own = set.filter((q) => q.kind === kind);
      const passedRules = own.filter((q) => passageProblems(q.sentence, q.passages).length === 0);
      const missed: PlantedError[] = [];
      for (const q of ask === null ? passedRules : own) if (ask === null || (passedRules.includes(q) && (await ask(q)) === "supported")) missed.push(q);
      misses.push(...missed);
      console.log(`${kind}: ${own.length - missed.length} of ${own.length} caught ${ask === null ? "by the rules alone" : "by the rules or the model"}`);
    }
    if (ask === null) return;
    // The other side: true statements that the model rejects cost text, not truth.
    let lost = 0;
    const sample = trueStatements(ledger, ALL_UTILITY_PAGES).slice(0, 40);
    for (const q of sample) if ((await ask(q)) !== "supported") lost++;
    console.log(`true statements lost: ${lost} of ${sample.length}`);
    for (const m of misses) console.log(`MISSED (${m.kind}): ${m.sentence}`);
    const severe = misses.filter((m) => m.kind === "number" || m.kind === "direction");
    const others = set.length - PER_KIND.number - PER_KIND.direction;
    if (severe.length > 0 || misses.length > others * 0.05) throw new Error("The checks miss too much for Lane B to go live");
  });
}
