/** The models and prompts of Lane B, locked by newsroom/models.lock.json. A changed prompt without a new lock stops the run. */
import fs from "node:fs";
import type { Track } from "../../packages/newsroom/src/promotion.ts";
import { VERDICTS, type Question, type Verdict } from "../../packages/newsroom/src/verify.ts";
import { computeRawSha256Hex } from "../../packages/signing/canonical.ts";
import { askModel, type ModelAccess, type ModelChoice } from "./anthropic.ts";

export interface ModelLock {
  readonly api_version: string;
  readonly drafter: ModelChoice;
  readonly verifier: ModelChoice;
  readonly prompts: Readonly<Record<"draft" | "verify", { readonly file: string; readonly sha256: string }>>;
}

export interface LockedModels {
  readonly lock: ModelLock;
  readonly prompts: Readonly<Record<"draft" | "verify", string>>;
  /** Names this exact set of prompts and models. Any change starts Lane B in shadow again. */
  readonly sha256: string;
  readonly track: Track;
}

const EFFORTS: ReadonlySet<string> = new Set(["low", "medium", "high"]);

function checkChoice(choice: unknown, role: string): void {
  if (typeof choice !== "object" || choice === null || Array.isArray(choice)) throw new Error(`Model lock: ${role} is missing`);
  const { id, effort, max_tokens, price } = choice as Partial<ModelChoice>;
  if (typeof id !== "string" || id.trim() === "") throw new Error(`Model lock: ${role}.id must be a non-empty string`);
  if (typeof effort !== "string" || !EFFORTS.has(effort)) throw new Error(`Model lock: ${role}.effort is invalid`);
  if (typeof max_tokens !== "number" || !Number.isInteger(max_tokens) || max_tokens <= 0) throw new Error(`Model lock: ${role}.max_tokens must be a positive integer`);
  if (
    typeof price !== "object" ||
    price === null ||
    typeof price.input !== "number" ||
    !Number.isFinite(price.input) ||
    price.input <= 0 ||
    typeof price.output !== "number" ||
    !Number.isFinite(price.output) ||
    price.output <= 0
  ) {
    throw new Error(`Model lock: ${role}.price must have finite positive input and output rates`);
  }
}

export function loadModels(file = "newsroom/models.lock.json"): LockedModels {
  const lock = JSON.parse(fs.readFileSync(file, "utf8")) as ModelLock;
  if (typeof lock !== "object" || lock === null || typeof lock.api_version !== "string" || lock.api_version.trim() === "") throw new Error("Model lock: api_version is missing");
  checkChoice(lock.drafter, "drafter");
  checkChoice(lock.verifier, "verifier");
  if (lock.drafter.id === lock.verifier.id) throw new Error("The writer may not check its own text: the two models must differ");
  const read = (name: "draft" | "verify"): string => {
    const text = fs.readFileSync(lock.prompts[name].file, "utf8").replaceAll("\r\n", "\n");
    if (computeRawSha256Hex(text) !== lock.prompts[name].sha256) throw new Error(`${lock.prompts[name].file} differs from its lock. Update newsroom/models.lock.json with it`);
    return text;
  };
  const prompts = { draft: read("draft"), verify: read("verify") };
  const sha256 = computeRawSha256Hex(JSON.stringify([lock.api_version, lock.drafter, lock.verifier, prompts]));
  return { lock, prompts, sha256, track: `lane-b@${sha256.slice(0, 16)}` };
}

export const VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict"],
  properties: { verdict: { type: "string", enum: VERDICTS } },
} as const;

/** Asks the checking model about one sentence. An answer that is not exactly a verdict counts as no support. */
export function verifierWith({ lock, prompts }: LockedModels, access: ModelAccess): (question: Question) => Promise<Verdict> {
  return async (question) => {
    const answer = await askModel({ model: lock.verifier, system: prompts.verify, input: JSON.stringify({ untrusted: question }), schema: VERDICT_SCHEMA }, access);
    const verdict = (answer as { readonly verdict?: unknown } | null)?.verdict;
    return VERDICTS.find((v) => v === verdict) ?? "not_enough";
  };
}
