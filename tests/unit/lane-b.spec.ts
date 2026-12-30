/** Lane B: the fact pack, the nine checks, the canary, the budget, and 200 planted errors (NEWSROOM D3). */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { BudgetExceeded, createMeter, DAY_CAP_MICROS, EVENT_CAP_MICROS, grantEvent, reservedOn } from "../../packages/newsroom/src/budget.ts";
import { briefProblems, passageProblems } from "../../packages/newsroom/src/checks.ts";
import { surfacesOf } from "../../packages/newsroom/src/claims.ts";
import { corrupt, CORRUPTIONS, type Corruption } from "../../packages/newsroom/src/corrupt.ts";
import { assembleBrief, parseDraft, slugFor } from "../../packages/newsroom/src/draft.ts";
import { verifyBrief } from "../../packages/newsroom/src/verify.ts";
import type { EvidenceLedger } from "../../packages/compiler/src/evidence.ts";
import { sentencesOf, statementsOf, surfacesOfPage } from "../../packages/compiler/src/evidence.ts";
import { ALL_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { askModel, ModelRefusal, requestBody } from "../../scripts/lib/anthropic.ts";
import { loadModels } from "../../scripts/lib/models.ts";
import { createMemoryStore } from "../helpers/memoryStore.ts";
import { announcement, goodDraft, NOW, packOf, runLaneB, TRUE_SENTENCES, type DraftAnswer } from "../helpers/laneB.ts";
import { edited, type Editable } from "../helpers/briefFixtures.ts";

const changed = (change: (d: Editable<DraftAnswer>) => void) => () => {
  const draft = structuredClone(goodDraft()) as Editable<DraftAnswer>;
  change(draft);
  return draft;
};
const texts = (brief: Parameters<typeof surfacesOf>[0]): string => surfacesOf(brief).map((s) => s.text).join("\n");

describe("the fact pack", () => {
  it("holds whole sentences, and only figures that can be found again", () => {
    const pack = packOf();
    assert.deepEqual(pack.passages.map((p) => p.id), ["p1", "p2", "p3", "p4", "p5", "p6"]);
    assert.deepEqual(pack.facts.map((f) => [f.id, f.value]), [["p1.date1", "2027-01-01"], ["p2.usd1", "1000"], ["p3.date1", "2027-03-15"]]);
    assert.throws(() => packOf("<p>Too short to report.</p>"), /too few to report from/);
  });

  it("stays inside its size, and never holds half a sentence", () => {
    const pack = packOf(announcement(Array.from({ length: 400 }, (_, i) => `<p>Sentence number ${i} of the announcement says something about the credit.</p>`).join("")));
    assert.equal(pack.passages.length, 60);
    assert.ok(pack.passages.every((p) => p.text.endsWith(".")));
  });

  it("names the page after the agency's title", () => {
    assert.equal(slugFor("IRS reminder: Saver’s Match begins in 2027", "2026-12-03"), "irs-reminder-savers-match-begins-in-2027-2026-12-03");
    assert.equal(slugFor("../../<script>", "2026-12-03"), "script-2026-12-03");
    assert.equal(slugFor("!!!", "2026-12-03"), "update-2026-12-03");
    assert.ok(slugFor("word ".repeat(60), "2026-12-03").length <= 72);
  });
});

describe("a faithful draft", () => {
  it("passes all nine checks, keeps every sentence, and records what vouched for it", async () => {
    const { result, calls } = await runLaneB({});
    assert.equal(result.problem, null);
    const brief = result.brief!;
    assert.deepEqual(briefProblems(brief), []);
    assert.match(texts(brief), /It may be worth up to \$1,000 a year\./);
    assert.match(texts(brief), /claim the Example Credit from January 1, 2027\./);
    assert.deepEqual([brief.lane, brief.verification!.canaryPassed, brief.verification!.models], ["B", true, ["claude-opus-5-5", "claude-sonnet-5-5"]]);
    const questions = calls.slice(1);
    assert.ok(questions.length >= 7 + 5 && questions.length <= 7 + 6, `${questions.length}: seven sentences, and five or six planted errors`);
    for (const { body } of questions) assert.deepEqual(Object.keys((JSON.parse(body.messages[0]!.content) as { untrusted: object }).untrusted), ["sentence", "passages"]);
  });

  it("is no longer vouched for once a word is changed", async () => {
    const { result } = await runLaneB({});
    const tampered = edited(result.brief!, (d) => ((d.lead[1]!.phrases[0] as { text: string }).text = "It may be worth as much as "));
    assert.match(briefProblems(tampered).map((p) => p.detail).join(), /for exactly this text/);
  });
});

describe("checks 1 to 7 on a model's draft", () => {
  const cutBy = async (change: (d: Editable<DraftAnswer>) => void): Promise<string> => {
    // The second model agrees with whatever the first one wrote, so only the rules can cut it.
    const draft = changed(change)();
    const written = new Set([draft.title, draft.description, ...draft.lead, ...draft.sections.flatMap((s) => s.sentences)].map((s) => s.text.replace("{p2.usd1}", "$1,000").replace("{p3.date1}", "March 15, 2027")));
    const { result } = await runLaneB({ draft: () => draft, judge: (s) => (TRUE_SENTENCES.has(s) || written.has(s) ? "supported" : "contradicted") });
    return result.brief === null ? `held: ${result.problem}` : texts(result.brief);
  };
  const body = (d: Editable<DraftAnswer>) => d.sections[0]!.sentences[0]!;

  it("cut a sentence with a typed figure, a number word, a magnitude word or an address", async () => {
    for (const text of ["Full-time students lose $1,000 and are not eligible.", "Half of all students are not eligible.", "Interest among students, who are not eligible, soared.", "Students are not eligible, see www.example.com for more."]) {
      const page = await cutBy((d) => (body(d).text = text));
      assert.ok(!page.startsWith("held") && !page.includes(text) && page.includes("Savers need an account"), page);
    }
  });

  it("cut a figure that the model typed itself, although it is right", async () => {
    assert.ok(!(await cutBy((d) => Object.assign(body(d), { text: "Eligible workers may claim $1,000.", passages: ["p2"] }))).includes("may claim $1,000"));
  });

  it("cut a sentence that turns no into yes, a plan into a promise, or a duty into an option", async () => {
    for (const [text, passages] of [
      ["Full-time students are eligible.", ["p4"]],
      ["The agency will publish the final forms by {p3.date1}.", ["p3"]],
      ["Savers may have an account in their own name.", ["p5"]],
    ] as const) {
      const page = await cutBy((d) => Object.assign(body(d), { text, passages: [...passages] }));
      assert.ok(!page.startsWith("held") && !page.includes(text.slice(0, 30)), text);
    }
  });

  it("cut a figure whose passage is not cited, and ten copied words", async () => {
    assert.ok(!(await cutBy((d) => (body(d).text = "Full-time students do not get the {p2.usd1}."))).includes("students do not get"));
    assert.ok(!(await cutBy((d) => Object.assign(body(d), { text: "Workers must have an account in their own name before they claim the credit.", passages: ["p5"] }))).includes("before they claim the credit"));
  });

  it("hold the brief when the title or the whole lead goes", async () => {
    assert.match(await cutBy((d) => (d.title.text = "Example Credit Doubles for Students")), /^held: lead_lost/);
    assert.match(await cutBy((d) => d.lead.forEach((s) => (s.text = "Workers get a third more."))), /^held: lead_lost/);
  });

  it("drop a heading that has nothing left under it", async () => {
    assert.ok(!(await cutBy((d) => (d.sections[1]!.sentences[0]!.text = "The forms come out in three months."))).includes("When It Starts"));
  });

  it("hold a brief whose passage is not in the document", async () => {
    const { verifyBrief } = await import("../../packages/newsroom/src/verify.ts");
    const { assembleBrief } = await import("../../packages/newsroom/src/draft.ts");
    const draft = assembleBrief(packOf(), parseDraft(goodDraft(), packOf()), NOW);
    const verified = await verifyBrief(draft, { documentText: "Another document.", ask: async () => "supported", promptSha256: "0".repeat(64), models: ["a", "b"], random: () => 0 });
    assert.ok(verified.status === "held" && verified.reason === "rules" && /check 5/.test(verified.detail));
  });
});

describe("checks 8 and 9", () => {
  it("cut what the second model does not call supported, 'not enough' included", async () => {
    for (const verdict of ["contradicted", "not_enough", "probably", ""]) {
      const { result } = await runLaneB({ judge: (s) => (s === "Full-time students are not eligible." ? verdict : TRUE_SENTENCES.has(s) ? "supported" : "contradicted") });
      assert.ok(result.brief !== null && !texts(result.brief).includes("Full-time students are"), verdict);
    }
  });

  it("void the run when one planted error passes as true", async () => {
    const { result } = await runLaneB({ judge: () => "supported" });
    assert.equal(result.brief, null);
    assert.match(result.problem ?? "", /^canary_missed: the checking model called (\d) of \1 planted errors true/);
    let first = true;
    const once = await runLaneB({ judge: (s) => (TRUE_SENTENCES.has(s) || (first && !(first = false)) ? "supported" : "contradicted") });
    assert.match(once.result.problem ?? "", /called 1 of [56]/);
  });

  it("cannot be used to bring back a sentence that a rule has cut", async () => {
    const { result, calls } = await runLaneB({ draft: changed((d) => (d.sections[0]!.sentences[0]!.text = "Students lose $1,000 and are not eligible.")) });
    assert.ok(!texts(result.brief!).includes("lose"));
    assert.ok(!calls.slice(1).some((c) => c.body.messages[0]!.content.includes("Students lose")), "the model is never asked about it");
  });

  it("refuses unmatched braces in drafts and requires two distinct models for verification", async () => {
    const pack = packOf();
    const smuggled = structuredClone(goodDraft()) as Editable<DraftAnswer>;
    smuggled.lead[0]!.text = "The credit is xp2.usd1{ a year.";
    assert.throws(() => parseDraft(smuggled, pack), /unmatched brace/);
    const assembled = assembleBrief(pack, parseDraft(goodDraft(), pack), NOW);
    let asked = 0;
    const held = await verifyBrief(assembled, {
      documentText: pack.passages.map((p) => p.text).join("\n"),
      random: () => 0,
      ask: async () => (asked++, "supported"),
      promptSha256: "a".repeat(64),
      models: ["same-model", "same-model"],
    });
    assert.equal(held.status, "held");
    assert.equal(asked, 0, "never calls verifier when models are not distinct");
    const { result } = await runLaneB({});
    const sameModels = edited(result.brief!, (d) => (d.verification!.models = ["same-model", "same-model"]));
    assert.ok(briefProblems(sameModels).some((p) => p.surface === "verification"));
  });
});

describe("the model call", () => {
  const models = loadModels();
  const request = { model: models.lock.verifier, system: "s", input: "i", schema: {} };
  const access = (fetchFn: typeof fetch) => ({ apiKey: "k", apiVersion: "v", meter: createMeter(), fetchFn, pause: async () => {} });
  const answer = (over: object): typeof fetch => async () => Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "{}" }], ...over });

  it("accepts only a finished answer of one JSON text", async () => {
    assert.deepEqual(await askModel(request, access(answer({}))), {});
    for (const over of [{ stop_reason: "refusal" }, { stop_reason: "max_tokens" }, { stop_reason: "tool_use" }, { content: [] }, { content: [null] }, { content: [{ type: "text", text: "not json" }] }, { content: [{ type: "text", text: "{}" }, { type: "text", text: "{}" }] }]) {
      await assert.rejects(askModel(request, access(answer(over))), ModelRefusal, JSON.stringify(over));
    }
    for (const raw of [null, [], "ok", 42]) {
      let calls = 0;
      await assert.rejects(askModel(request, access(async () => (calls++, Response.json(raw)))), ModelRefusal, JSON.stringify(raw));
      assert.equal(calls, 1, "malformed JSON bodies do not burn retries");
    }
  });

  it("retries a busy service three times, and a refusal not at all", async () => {
    const statuses = async (status: number): Promise<number> => {
      let n = 0;
      await assert.rejects(askModel(request, access(async () => (n++, new Response("secret prompt", { status })))), (err: Error) => !err.message.includes("secret prompt"));
      return n;
    };
    assert.deepEqual([await statuses(529), await statuses(429), await statuses(400)], [3, 3, 1]);
  });

  it("uses two different models, and stops when a prompt or lock field is invalid", () => {
    assert.notEqual(models.lock.drafter.id, models.lock.verifier.id);
    const file = `${fs.mkdtempSync("dist-lock-")}/lock.json`;
    try {
      fs.writeFileSync(file, JSON.stringify({ ...models.lock, prompts: { ...models.lock.prompts, draft: { ...models.lock.prompts.draft, sha256: "0".repeat(64) } } }));
      assert.throws(() => loadModels(file), /differs from its lock/);
      fs.writeFileSync(file, JSON.stringify({ ...models.lock, verifier: models.lock.drafter }));
      assert.throws(() => loadModels(file), /two models must differ/);
      fs.writeFileSync(file, JSON.stringify({ ...models.lock, drafter: { ...models.lock.drafter, price: { input: -1, output: 15 } } }));
      assert.throws(() => loadModels(file), /finite positive/);
      fs.writeFileSync(file, JSON.stringify({ ...models.lock, drafter: { ...models.lock.drafter, max_tokens: 0 } }));
      assert.throws(() => loadModels(file), /positive integer/);
    } finally {
      fs.rmSync(file.split("/")[0]!, { recursive: true });
    }
    assert.deepEqual(Object.keys(requestBody(request)).sort(), ["max_tokens", "messages", "model", "output_config", "system"]);
  });
});

describe("the budget", () => {
  it("reserves the worst case before each call, refuses invalid costs, and enforces the cap", async () => {
    const { calls, reservedMicros } = await runLaneB({});
    assert.ok(reservedMicros > 0 && reservedMicros <= EVENT_CAP_MICROS);
    const tight = await runLaneB({ capMicros: 200_000 });
    assert.equal(tight.result.brief, null);
    assert.match(tight.result.problem ?? "", /could cost/);
    assert.ok(tight.calls.length < calls.length && tight.reservedMicros <= 200_000);
    assert.throws(() => createMeter(100).reserve({ input: 1, output: 1 }, 50, 51), BudgetExceeded);
    assert.throws(() => createMeter(-1), RangeError);
    assert.throws(() => createMeter(Number.NaN), RangeError);
    const meter = createMeter(100);
    assert.throws(() => meter.reserve({ input: Number.NaN, output: 1 }, 10, 10), BudgetExceeded);
    assert.throws(() => meter.reserve({ input: -5, output: 1 }, 10, 10), BudgetExceeded);
    assert.throws(() => meter.reserve({ input: 1, output: 1 }, -10, 10), BudgetExceeded);
    assert.throws(() => meter.reserve({ input: 1, output: 1 }, 10, Number.POSITIVE_INFINITY), BudgetExceeded);
    assert.equal(meter.reservedMicros(), 0);
  });

  it("fits the largest pack and the longest draft into one event", () => {
    const { lock, prompts } = loadModels();
    const meter = createMeter();
    meter.reserve(lock.drafter.price, 22_000 * 1.5 + prompts.draft.length + 3_000, lock.drafter.max_tokens);
    for (let i = 0; i < 14 + 6; i++) meter.reserve(lock.verifier.price, prompts.verify.length + 1_500, lock.verifier.max_tokens);
    assert.ok(meter.reservedMicros() <= EVENT_CAP_MICROS);
  });

  it("grants four events a day, whatever runs at once, and refuses invalid dates", async () => {
    const store = createMemoryStore();
    const grants = await Promise.all(Array.from({ length: 9 }, (_, i) => grantEvent(store, `e${i}`, NOW)));
    assert.equal(grants.filter((g) => g !== null).length, DAY_CAP_MICROS / EVENT_CAP_MICROS);
    assert.equal(await reservedOn(store, "2026-12-24"), DAY_CAP_MICROS);
    assert.ok(await grantEvent(store, "e", "2026-12-25T00:00:00Z"));
    await assert.rejects(grantEvent(store, "e", "not-a-date"), RangeError);
    await assert.rejects(reservedOn(store, "2026-02-30"), RangeError);
  });
});

/**
 * 200 planted errors in true sentences of the site, each beside the official passages that support it. The rules
 * (checks 3 and 4) are measured here. What they let through is left to the second model, which no test can stand in
 * for: scripts/evaluate-verifier.ts asks the real one the same questions.
 */
describe("200 planted errors", async () => {
  const { evaluationSet, PER_KIND } = await import("../../scripts/evaluate-verifier.ts");
  const ledger = JSON.parse(fs.readFileSync("content/evidence.json", "utf8")) as EvidenceLedger;
  const set = evaluationSet(ledger, ALL_UTILITY_PAGES);
  const caughtBy = (kind: Corruption): number => set.filter((q) => q.kind === kind && passageProblems(q.sentence, q.passages).length > 0).length;

  it("cover every kind of error, and differ from the true sentence", () => {
    assert.equal(set.length, 200);
    for (const kind of CORRUPTIONS) assert.equal(set.filter((q) => q.kind === kind).length, PER_KIND[kind], kind);
    assert.ok(set.every((q) => q.sentence !== q.truth && q.passages.length > 0));
    assert.equal(new Set(set.map((q) => q.sentence)).size, 200);
  });

  it("are caught by the rules alone: every false number and date, and most false directions and negations", () => {
    for (const kind of ["number", "date"] as const) assert.equal(caughtBy(kind), PER_KIND[kind], kind);
    assert.ok(caughtBy("direction") >= PER_KIND.direction * 0.75, `direction: ${caughtBy("direction")}`);
    assert.ok(caughtBy("negation") >= PER_KIND.negation * 0.95, `negation: ${caughtBy("negation")}`);
  });

  it("report what the rules leave to the second model", (t) => {
    for (const kind of CORRUPTIONS) t.diagnostic(`${kind}: ${caughtBy(kind)} of ${PER_KIND[kind]} caught by the rules`);
    assert.ok(caughtBy("certainty") >= PER_KIND.certainty * 0.5);
  });

  it("use sentences and statements the same way as the ledger", () => {
    assert.ok(ALL_UTILITY_PAGES.every((p) => surfacesOfPage(p).every((s) => statementsOf(s).length > 0)) && sentencesOf("One. Two.").length === 2);
  });
  it("plant nothing where a sentence offers no place", () => {
    assert.equal(corrupt("Nothing here.", "number"), null);
    assert.equal(corrupt("It stays in 2027.", "number"), null, "years belong to the date errors");
    assert.equal(corrupt("The fee is $75.", "number"), "The fee is $85.");
    assert.equal(corrupt("It does not apply.", "negation"), "It does apply.");
  });
});
