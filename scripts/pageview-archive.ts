#!/usr/bin/env node
/**
 * The Step 0 pageview archive (SPEC_AMENDMENT_2026-12-20 A8 / CRIT-07 / R3.13): one Workers Logpush job writes the
 * Worker's log to the locked journal bucket, where nobody can change or delete it for 180 days. The ad-free site does
 * not need it (SPEC_AMENDMENT_2026-12-24 C6). It has to run before the first page with ads.
 *
 * The job names the fields it exports. `Event` is not one of them, because it holds the reader's request: address,
 * user agent and cookies. `Logs` holds only the lines the Worker writes itself (packages/contracts/src/pvRecord.ts).
 *
 * API, read 2026-12-25 on developers.cloudflare.com: /workers/observability/logs/logpush, /api/resources/logpush,
 * /logs/logpush/logpush-job/enable-destinations/r2 and /r2/buckets/bucket-locks.
 */
import { EDGE_DEPLOYMENTS, JOURNAL_LOCKS, PAGEVIEW_LOG_PREFIX } from "../edge/worker/deployment.ts";
import { canonicalJson } from "../packages/contracts/src/canonicalJson.ts";
import { runCli, UsageError } from "./lib/cli.ts";
import { cloudflareApi, type CloudflareAccess } from "./lib/cloudflare.ts";

const TARGET = EDGE_DEPLOYMENTS.production;
const DATASET = "workers_trace_events";
export const EXPORTED_FIELDS = ["EventTimestampMs", "Logs", "Outcome", "ScriptName"] as const;
/** Cloudflare fills in {DATE}, so each day has its own folder. */
const DESTINATION = `r2://${TARGET.journalBucket}/${PAGEVIEW_LOG_PREFIX}{DATE}`;

/** The R2 token that Cloudflare writes with. It needs Object Read & Write on the journal bucket and nothing else. */
export interface ArchiveWriter {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

/** Everything but the credentials. */
export const JOB = {
  name: "step0-pageviews",
  dataset: DATASET,
  enabled: true,
  filter: JSON.stringify({ where: { key: "ScriptName", operator: "eq", value: TARGET.scriptName } }),
  max_upload_interval_seconds: 300,
  output_options: { output_type: "ndjson", field_names: EXPORTED_FIELDS, timestamp_format: "rfc3339", sample_rate: 1 },
} as const;

type JsonObject = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

/** The same value in one spelling: R2 and Logpush may answer with another order of keys, or add fields of their own. */
function holds(actual: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted)) return Array.isArray(actual) && actual.length === wanted.length && wanted.every((w) => actual.some((a) => holds(a, w)));
  if (isObject(wanted)) return isObject(actual) && Object.entries(wanted).every(([key, value]) => holds(actual[key], value));
  return actual === wanted;
}

/** Compared whole: a condition too many would drop readers from the count. */
function hasFilter(job: JsonObject, wanted: string): boolean {
  try {
    return canonicalJson(JSON.parse(String(job["filter"]))) === canonicalJson(JSON.parse(wanted));
  } catch {
    return false;
  }
}

/** Every job that sends this Worker's log to the journal, or that has the archive's name. Two would count each reader twice. */
function archiveJobs(result: unknown): readonly JsonObject[] {
  if (!Array.isArray(result)) throw new Error("Cloudflare's list of Logpush jobs has another form");
  return result.filter(isObject).filter((job) => job["name"] === JOB.name || (job["dataset"] === DATASET && String(job["destination_conf"]).startsWith(`r2://${TARGET.journalBucket}/`)));
}

/** What is wrong with the archive. Empty when it is complete, locked and delivering. */
export function findArchiveProblems(answer: { readonly lock: unknown; readonly jobs: unknown }): readonly string[] {
  const problems: string[] = [];
  const rules = isObject(answer.lock) && Array.isArray(answer.lock["rules"]) ? (answer.lock["rules"] as readonly unknown[]) : [];
  for (const rule of JOURNAL_LOCKS) {
    // R2 leaves out an empty prefix, which means every object.
    const found = rules.some((r) => isObject(r) && holds({ ...r, prefix: r["prefix"] ?? "" }, rule));
    if (!found) problems.push(`the bucket ${TARGET.journalBucket} lacks its lock '${rule.id}'`);
  }
  const jobs = archiveJobs(answer.jobs);
  const [job] = jobs;
  if (!job || jobs.length > 1) return [...problems, `expected one Logpush job for ${TARGET.journalBucket}, found ${jobs.length}`];
  const { filter, output_options: output, ...settings } = JOB;
  if (!holds(job, settings)) problems.push("the job is off, or its name, dataset or upload interval differs");
  if (!hasFilter(job, filter)) problems.push(`the job does not export the log of ${TARGET.scriptName} alone`);
  const { field_names: fields, sample_rate: rate, ...format } = output;
  const actual = isObject(job["output_options"]) ? job["output_options"] : {};
  if (!holds(actual["field_names"], fields)) problems.push(`the job must export ${fields.join(", ")} and nothing else, so that no reader's request is stored`);
  if (!holds(actual, format) || (actual["sample_rate"] ?? 1) !== rate) problems.push("the job samples the log, or writes another format");
  if (String(job["destination_conf"]).split("?")[0] !== DESTINATION) problems.push(`the job does not write to ${DESTINATION}`);
  // Cloudflare clears this with the next delivery that works.
  if (typeof job["error_message"] === "string" && job["error_message"] !== "") problems.push("the job's last delivery failed. Cloudflare's dashboard says why");
  return problems;
}

export async function checkArchive(access: CloudflareAccess): Promise<readonly string[]> {
  const call = cloudflareApi(access);
  const [lock, jobs] = [await call("GET", `/r2/buckets/${TARGET.journalBucket}/lock`), await call("GET", "/logpush/jobs")];
  return findArchiveProblems({ lock, jobs });
}

/** Locks the bucket, makes or corrects the one job, and checks the result. It can be repeated. */
export async function provisionArchive(access: CloudflareAccess, writer: ArchiveWriter): Promise<"created" | "updated"> {
  const call = cloudflareApi(access);
  const credentials = new URLSearchParams({ "account-id": access.accountId, "access-key-id": writer.accessKeyId, "secret-access-key": writer.secretAccessKey });
  const body = { json: { ...JOB, destination_conf: `${DESTINATION}?${credentials}` } };
  try {
    // The lock comes first, so no line is ever stored without it.
    await call("PUT", `/r2/buckets/${TARGET.journalBucket}/lock`, { json: { rules: JOURNAL_LOCKS } });
    const existing = archiveJobs(await call("GET", "/logpush/jobs"));
    if (existing.length > 1) throw new Error(`${existing.length} Logpush jobs write to ${TARGET.journalBucket}. Delete all but '${JOB.name}' first`);
    const id = existing[0]?.["id"];
    if (existing[0] && typeof id !== "number") throw new Error("Cloudflare's Logpush job has no number");
    // Sent once: a repeated POST could make a second job. If its answer is lost, the next run finds the job.
    if (existing.length === 0) await cloudflareApi({ ...access, attempts: 1 })("POST", "/logpush/jobs", body);
    else await call("PUT", `/logpush/jobs/${id}`, body);
    const problems = await checkArchive(access);
    if (problems.length > 0) throw new Error(problems.join("\n"));
    return existing.length === 0 ? "created" : "updated";
  } catch (err) {
    // An answer of the API may repeat the destination, and the destination holds the secret.
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(text.replaceAll(writer.secretAccessKey, "[secret]").replaceAll(writer.accessKeyId, "[key]"));
  }
}

const USAGE = `Usage: CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_LOGPUSH_API_TOKEN=<token> node scripts/pageview-archive.ts [--apply]

Checks that every pageview of the production site is stored for 180 days in ${TARGET.journalBucket}.
--apply   makes or corrects the Logpush job first. It also needs LOGPUSH_R2_ACCESS_KEY_ID and
          LOGPUSH_R2_SECRET_ACCESS_KEY, an R2 token for that bucket alone. See ops/runbooks/launch.md.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const need = (name: string, form: RegExp): string => {
      const value = process.env[name];
      if (!value || !form.test(value)) throw new UsageError(`${name} is not set, or not in the right form`);
      return value;
    };
    const unknown = args.find((arg) => arg !== "--apply");
    if (unknown !== undefined) throw new UsageError(`Unknown argument '${unknown}'`);
    const access = { accountId: need("CLOUDFLARE_ACCOUNT_ID", /^[0-9a-f]{32}$/), apiToken: need("CLOUDFLARE_LOGPUSH_API_TOKEN", /^\S{20,}$/) };
    if (args.includes("--apply")) {
      const writer = { accessKeyId: need("LOGPUSH_R2_ACCESS_KEY_ID", /^[0-9a-f]{32}$/), secretAccessKey: need("LOGPUSH_R2_SECRET_ACCESS_KEY", /^[0-9a-f]{64}$/) };
      console.log(`Logpush job '${JOB.name}' ${await provisionArchive(access, writer)}`);
      return;
    }
    const problems = await checkArchive(access);
    if (problems.length > 0) throw new Error(problems.join("\n"));
    console.log(`The pageview archive is on, locked for 180 days, and exports ${EXPORTED_FIELDS.join(", ")} only`);
  });
}
