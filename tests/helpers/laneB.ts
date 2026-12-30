/** A made-up announcement, a faithful draft of it, and models that answer as told. Nothing here is a real rule. */
import { createMeter } from "../../packages/newsroom/src/budget.ts";
import { surfacesOf } from "../../packages/newsroom/src/claims.ts";
import { assembleBrief, buildFactPack, parseDraft, type FactPack } from "../../packages/newsroom/src/draft.ts";
import { bodyText } from "../../packages/newsroom/src/text.ts";
import type { Verdict } from "../../packages/newsroom/src/verify.ts";
import { MODEL_ENDPOINT, type ModelAccess } from "../../scripts/lib/anthropic.ts";
import { loadModels } from "../../scripts/lib/models.ts";
import { draftEvent, type DraftedEvent } from "../../scripts/newsroom.ts";

export const NOW = "2026-12-24T15:00:00Z";

export const announcement = (extra = ""): string => `<!doctype html><html><body><h1>Test agency announces the Example Credit</h1>
<p>The Example Credit is available to workers who save for retirement, starting January 1, 2027.</p>
<p>Eligible workers may claim up to $1,000 a year on their tax return.</p>
<p>The agency expects to publish final forms by March 15, 2027.</p>
<p>Full-time students do not qualify for the Example Credit.</p>
<p>Workers must have an account in their own name before they claim the credit.</p>
<p>The agency pays the credit into the account, and not to the worker.</p>
${extra}</body></html>`;

export const SOURCE = {
  eventKey: "url:www.irs.gov/newsroom/example-credit",
  agency: "IRS",
  sourceTitle: "IRS announces the Example Credit",
  url: "https://www.irs.gov/newsroom/example-credit",
  releasedOn: "2026-12-23",
  calculators: ["retirement-401k-ira-hsa-limits"],
} as const;

/** A draft as the model would send it, with sentences that a reader can check against the announcement. */
export const goodDraft = () => ({
  title: { text: "Example Credit Opens to Workers Who Save for Retirement", passages: ["p1"] },
  description: { text: "Who can claim the Example Credit, how much it is worth, and who does not qualify.", passages: ["p2", "p4"] },
  lead: [
    { text: "Workers who save for retirement can claim the Example Credit from {p1.date1}.", passages: ["p1", "p2"] },
    { text: "It may be worth up to {p2.usd1} a year.", passages: ["p2"] },
  ],
  sections: [
    {
      section: "who_it_affects",
      sentences: [
        { text: "Full-time students are not eligible.", passages: ["p4"] },
        { text: "Savers need an account in their own name to file for it.", passages: ["p5"] },
      ],
    },
    { section: "when_it_starts", sentences: [{ text: "The agency expects to have the final forms ready by {p3.date1}.", passages: ["p3"] }] },
  ],
});
export type DraftAnswer = ReturnType<typeof goodDraft>;

export const packOf = (html = announcement()): FactPack => buildFactPack(html, SOURCE);
/** The sentences of the good draft as a reader sees them. */
export const TRUE_SENTENCES: ReadonlySet<string> = new Set(surfacesOf(assembleBrief(packOf(), parseDraft(goodDraft(), packOf()), NOW)).map((s) => s.text));

export interface ModelCall {
  readonly url: string;
  readonly body: { readonly model: string; readonly system: string; readonly messages: readonly { readonly role: string; readonly content: string }[] } & Readonly<Record<string, unknown>>;
}

/** Runs the model job with a writer and a checker that are plain functions. */
export async function runLaneB(options: {
  readonly html?: string;
  readonly draft?: (input: string) => unknown;
  readonly judge?: (sentence: string, passages: readonly string[]) => Verdict | string;
  readonly capMicros?: number;
}): Promise<{ readonly result: DraftedEvent; readonly calls: readonly ModelCall[]; readonly reservedMicros: number }> {
  const html = options.html ?? announcement();
  const judge = options.judge ?? ((sentence: string) => (TRUE_SENTENCES.has(sentence) ? "supported" : "contradicted"));
  const calls: ModelCall[] = [];
  const models = loadModels();
  const meter = createMeter(options.capMicros);
  const access: ModelAccess = {
    apiKey: "test-key",
    apiVersion: models.lock.api_version,
    meter,
    pause: async () => {},
    fetchFn: async (input, init) => {
      const url = String(input);
      if (url !== MODEL_ENDPOINT) throw new Error(`Lane B called ${url}`);
      const body = JSON.parse(String(init?.body)) as ModelCall["body"];
      calls.push({ url, body });
      const content = body.messages[0]!.content;
      let answer: unknown;
      if (body.model === models.lock.drafter.id) answer = (options.draft ?? goodDraft)(content);
      else {
        const { untrusted } = JSON.parse(content) as { readonly untrusted: { readonly sentence: string; readonly passages: readonly string[] } };
        answer = { verdict: judge(untrusted.sentence, untrusted.passages) };
      }
      return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }] });
    },
  };
  let turn = 0;
  const result = await draftEvent(packOf(html), bodyText(html), models, access, NOW, (below) => (turn += 7) % below);
  return { result, calls, reservedMicros: meter.reservedMicros() };
}
