/**
 * One request to the Claude Messages API over fetch, because SUP-06 allows no new package.
 * platform.claude.com/docs/en/api/messages, read 2026-12-24.
 *
 * A request here cannot carry a tool: its type has no such field, and `send` refuses a body that has one (T-37).
 */
import type { Meter, Price } from "../../packages/newsroom/src/budget.ts";

export const MODEL_ENDPOINT = "https://api.anthropic.com/v1/messages";
const TIMEOUT_MS = 240_000;
const ATTEMPTS = 3;
const MAX_ANSWER_CHARS = 100_000;
const ALLOWED_FIELDS: ReadonlySet<string> = new Set(["model", "max_tokens", "system", "messages", "output_config"]);

export interface ModelChoice {
  readonly id: string;
  readonly effort: "low" | "medium" | "high";
  readonly max_tokens: number;
  readonly price: Price;
}

export interface ModelRequest {
  readonly model: ModelChoice;
  readonly system: string;
  readonly input: string;
  readonly schema: object;
}

export interface ModelAccess {
  readonly apiKey: string;
  readonly apiVersion: string;
  readonly meter: Meter;
  readonly fetchFn?: typeof fetch;
  readonly pause?: (ms: number) => Promise<void>;
}

/** The body as it is sent. Every field has a reason, and there is no field for a tool. */
export const requestBody = ({ model, system, input, schema }: ModelRequest): Readonly<Record<string, unknown>> => ({
  model: model.id,
  max_tokens: model.max_tokens,
  system,
  messages: [{ role: "user", content: input }],
  output_config: { effort: model.effort, format: { type: "json_schema", schema } },
});

/** The parsed JSON answer. Throws when the model refused, ran out of room, or did not answer. */
export async function askModel(request: ModelRequest, access: ModelAccess): Promise<unknown> {
  const body = requestBody(request);
  const foreign = Object.keys(body).find((key) => !ALLOWED_FIELDS.has(key));
  if (foreign !== undefined) throw new Error(`A model request may not carry '${foreign}'`);
  const text = JSON.stringify(body);
  const pause = access.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    // Each try is paid for, so each try is reserved.
    access.meter.reserve(request.model.price, Buffer.byteLength(text), request.model.max_tokens);
    let failure: string;
    try {
      const response = await (access.fetchFn ?? fetch)(MODEL_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": access.apiKey, "anthropic-version": access.apiVersion },
        body: text,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return readAnswer(await response.json());
      // The error text can repeat parts of the request, so only the status goes on.
      failure = `HTTP ${response.status}`;
      if (response.status !== 429 && response.status < 500) throw new ModelRefusal(failure);
    } catch (err) {
      if (err instanceof ModelRefusal) throw err;
      failure = err instanceof Error ? err.name : "unknown error";
    }
    if (attempt === ATTEMPTS) throw new Error(`The model did not answer: ${failure}`);
    await pause(2_000 * 2 ** (attempt - 1));
  }
}

export class ModelRefusal extends Error {
  constructor(detail: string) {
    super(`The model gave no usable answer: ${detail}`);
    this.name = "ModelRefusal";
  }
}

function readAnswer(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ModelRefusal("the response is not an object");
  const { stop_reason, content } = value as { readonly stop_reason?: unknown; readonly content?: unknown };
  if (stop_reason !== "end_turn") throw new ModelRefusal(`it stopped with '${String(stop_reason).slice(0, 40)}'`);
  const blocks = Array.isArray(content) ? content : [];
  const texts = blocks
    .filter((b): b is { readonly type?: unknown; readonly text?: unknown } => typeof b === "object" && b !== null && !Array.isArray(b) && (b as { readonly type?: unknown }).type === "text")
    .map((b) => b.text);
  const [text] = texts;
  if (texts.length !== 1 || typeof text !== "string" || text.length > MAX_ANSWER_CHARS) throw new ModelRefusal("it has no single text");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ModelRefusal("its text is not JSON");
  }
}
