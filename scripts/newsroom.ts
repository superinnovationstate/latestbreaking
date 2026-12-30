#!/usr/bin/env node
/**
 * The newsroom's jobs that need the network, the private bucket, a model or the repository
 * (SPEC_AMENDMENT_2026-12-24-NEWSROOM D2 to D5). The rules are in packages/newsroom. This file moves data between them.
 *
 * No command combines private data, untrusted text and a way out. Each runs in its own job with its own secrets
 * (.github/workflows/newsroom-*.yml), and what untrusted documents say is read only by scripts/newsroom-parse.ts.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NEWSROOM_BUCKET } from "../edge/worker/deployment.ts";
import { RELEASE_CALENDARS_2027 } from "../packages/compiler/src/releaseCalendar.ts";
import { safeFetchOfficial } from "../packages/contracts/src/safeFetch.ts";
import type { CalendarSlot } from "../packages/newsroom/src/adapters/found.ts";
import { createMeter, grantEvent } from "../packages/newsroom/src/budget.ts";
import { briefProblems } from "../packages/newsroom/src/checks.ts";
import { parseBriefDocument, readBriefFile, type BriefDocument } from "../packages/newsroom/src/claims.ts";
import { easternToUtc, slotOf, utcSeconds } from "../packages/newsroom/src/clock.ts";
import { cadenceOf, changeControl, describeSwitches, inForce, modeOf, modeWord, readControl, type InForce, type NewsroomMode } from "../packages/newsroom/src/control.ts";
import { expectedReleases, readTables, type ExpectedRelease } from "../packages/newsroom/src/decide.ts";
import { awaitingRelease, decideAll, expireHolds, markLive, openWork, settle, stalledBriefs, type LaneAWork, type LaneBWork, type Outcome } from "../packages/newsroom/src/desk.ts";
import { assembleBrief, DRAFT_SCHEMA, draftInput, parseDraft, type FactPack } from "../packages/newsroom/src/draft.ts";
import { claimSlot, createJson, readJson, type ObjectStore } from "../packages/newsroom/src/ledger.ts";
import { recordShadow, type Track } from "../packages/newsroom/src/promotion.ts";
import { documentLimits, SOURCES, type SourceEntry } from "../packages/newsroom/src/registry.ts";
import { laneATemplate } from "../packages/newsroom/src/releases/templates.ts";
import { fetchHistory, mayFetch, recordFetch, type SensedSource } from "../packages/newsroom/src/sense.ts";
import { attention, buildStatus, statusReport, weeklyAudit } from "../packages/newsroom/src/status.ts";
import { verifyBrief } from "../packages/newsroom/src/verify.ts";
import { computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { askModel, type ModelAccess } from "./lib/anthropic.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { commitContent, type ContentFile } from "./lib/contentBranch.ts";
import { callGitHub, findBotIssue, type GitHubTarget } from "./lib/github.ts";
import { loadModels, verifierWith, type LockedModels } from "./lib/models.ts";
import { bucketFromEnv, createOnlyStore } from "./lib/r2.ts";
import { seal, sealKey, unseal } from "./lib/seal.ts";
import type { ComposedRelease, FetchedDocument, FetchedReleases, FetchedSources, PackedDocument } from "./newsroom-parse.ts";

const SITE = "https://latestbreaking.com";
export const STATUS_TITLE = "newsroom-status";

type Fetched = { readonly bytes: Uint8Array } | { readonly failure: string };
type FetchDocument = (url: string, limits: { readonly allowedHostnames: readonly string[]; readonly maxBytes: number; readonly timeoutMs: number; readonly allowGzip?: boolean }) => Promise<Fetched>;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);

export const fetchOfficial: FetchDocument = async (url, limits) => {
  try {
    const { statusCode, body } = await safeFetchOfficial(url, limits);
    return statusCode === 200 ? { bytes: body } : { failure: `HTTP ${statusCode}` };
  } catch (err) {
    return { failure: message(err) };
  }
};

const limitsOf = (source: SourceEntry) => ({ allowedHostnames: source.allowedHosts, maxBytes: source.limits.maxBytes, timeoutMs: source.limits.timeoutMs });
const parsedKey = (sourceId: string, sha256: string): string => `parsed/${sourceId}/${sha256}.json`;

/** Takes the slot of the owner's cadence. A paused newsroom has no slots. */
export async function claimNow(store: ObjectStore, limit: NewsroomMode, at: Date, run: { readonly clock: string; readonly runId: string }): Promise<{ readonly isOurs: boolean; readonly note: string }> {
  const now = inForce(limit, await readControl(store));
  if (now.mode === "off") return { isOurs: false, note: now.cadence === "paused" ? "The newsroom is paused" : "The newsroom is off" };
  const slot = slotOf(at, now.cadence);
  const isOurs = await claimSlot(store, slot, { ...run, atUtc: utcSeconds(at) });
  return { isOurs, note: `${isOurs ? "This run" : "Another run"} has the slot ${slot} of ${now.cadence} minutes` };
}

/** Reads each source that may be read now, side by side, and keeps the bytes. A document that was handled before is left out. */
export async function fetchSources(store: ObjectStore, dir: string, nowUtc: string, fetchDocument: FetchDocument): Promise<FetchedSources> {
  const results = await Promise.all(
    SOURCES.map(async (source): Promise<{ readonly source?: FetchedSources["sources"][number]; readonly problem?: string }> => {
      const permission = mayFetch(source, await fetchHistory(store, source.id, nowUtc), nowUtc);
      if (!permission.allowed) return permission.reason === "circuit_open" ? { problem: `${source.id} rests after three failures` } : {};
      const result = await fetchDocument(source.url, limitsOf(source));
      await recordFetch(store, source.id, { atUtc: nowUtc, ok: "bytes" in result, detail: "bytes" in result ? "" : result.failure });
      if ("failure" in result) return { problem: `${source.id} could not be read: ${result.failure}` };
      const sha256 = computeRawSha256Hex(result.bytes);
      if ((await readJson(store, parsedKey(source.id, sha256))) !== null) return {};
      await store.createOnly(`snapshots/${sha256}`, result.bytes);
      fs.writeFileSync(path.join(dir, `${source.id}.bin`), result.bytes);
      return { source: { id: source.id, file: `${source.id}.bin`, snapshotKey: `snapshots/${sha256}` } };
    }),
  );
  return { nowUtc, sources: results.flatMap((r) => r.source ?? []), problems: results.flatMap((r) => r.problem ?? []) };
}

/** Pages that were sent to the content lane and now answer. */
export async function confirmReleases(store: ObjectStore, nowUtc: string, statusOf: (url: string) => Promise<number>): Promise<readonly string[]> {
  const live: string[] = [];
  for (const { key, slug } of await awaitingRelease(store)) {
    if ((await statusOf(`${SITE}/news/${slug}`)) !== 200) continue;
    await markLive(store, key, nowUtc);
    live.push(slug);
  }
  return live;
}

/** Fetches the releases of Lane A, each with its second surface. A failure stays with its own release. */
export async function collectReleases(work: readonly LaneAWork[], dir: string, nowUtc: string, fetchDocument: FetchDocument): Promise<FetchedReleases> {
  const items: FetchedReleases["items"][number][] = [];
  for (const [i, item] of work.entries()) {
    const save = async (url: string, file: string): Promise<string | null> => {
      const result = await fetchDocument(url, documentLimits(url));
      if ("failure" in result) return `${url}: ${result.failure}`;
      fs.writeFileSync(path.join(dir, file), result.bytes);
      return null;
    };
    const [file, secondFile] = [`${i}.html`, `${i}-second.html`];
    const { second } = laneATemplate(item.template);
    const problem = (await save(item.url, file)) ?? (second ? await save(second.urlFor(item.url), secondFile) : null);
    items.push({ ...item, file: problem === null ? file : null, secondFile: problem === null && second ? secondFile : null, problem });
  }
  return { nowUtc, items };
}

export const outcomeOf = (composed: ComposedRelease): Outcome => ({
  key: composed.key,
  lane: "A",
  track: `${composed.template}@${composed.version}`,
  // A release page can lag behind its feed, so a failure is tried again in the next slots. The third ends it.
  result: composed.brief === null ? { problem: composed.problem ?? "no brief", isFinal: false } : { brief: parseBriefDocument(composed.brief) },
});

/** A result for every open release. When a job before this one failed, each release counts one failed try. */
export function outcomesFor(work: readonly LaneAWork[], composed: readonly ComposedRelease[] | null): readonly Outcome[] {
  return work.map((item) => {
    const done = composed?.find((c) => c.key === item.key);
    return done ? outcomeOf(done) : { key: item.key, lane: "A", track: `${item.template}@${laneATemplate(item.template).version}`, result: { problem: "the job before gave no result", isFinal: false } };
  });
}

export interface DraftedEvent {
  readonly key: string;
  readonly track: Track;
  readonly brief: BriefDocument | null;
  readonly problem: string | null;
  /** False when another try could end differently. */
  readonly isFinal: boolean;
}

/** The whole model job: one draft, nine checks. Everything it returns is sealed before it leaves the job. */
export async function draftEvent(pack: FactPack, documentText: string, models: LockedModels, access: ModelAccess, nowUtc: string, random: (below: number) => number): Promise<DraftedEvent> {
  const result = { key: pack.eventKey, track: models.track };
  try {
    const answer = await askModel({ model: models.lock.drafter, system: models.prompts.draft, input: draftInput(pack), schema: DRAFT_SCHEMA }, access);
    const verified = await verifyBrief(assembleBrief(pack, parseDraft(answer, pack), nowUtc), {
      documentText,
      random,
      ask: verifierWith(models, access),
      promptSha256: models.sha256,
      models: [models.lock.drafter.id, models.lock.verifier.id],
    });
    return verified.status === "ready" ? { ...result, brief: verified.brief, problem: null, isFinal: true } : { ...result, brief: null, problem: `${verified.reason}: ${verified.detail}`, isFinal: true };
  } catch (err) {
    return { ...result, brief: null, problem: message(err), isFinal: false };
  }
}

/** Checks that a sealed Lane B draft matches the picked event and the locked models before settling it. */
export function outcomeForDraft(source: FetchedDocument["source"], drafted: DraftedEvent, models: LockedModels): Outcome {
  if (drafted.key !== source.eventKey) throw new Error(`Sealed draft key '${drafted.key}' does not match picked event '${source.eventKey}'`);
  if (drafted.track !== models.track) throw new Error(`Sealed draft track '${drafted.track}' does not match locked track '${models.track}'`);
  if (drafted.brief === null) return { key: drafted.key, lane: "B", track: drafted.track, result: { problem: drafted.problem ?? "no brief", isFinal: drafted.isFinal } };
  const brief = parseBriefDocument(drafted.brief);
  const v = brief.verification;
  const expectedModels = [models.lock.drafter.id, models.lock.verifier.id];
  if (
    brief.lane !== "B" ||
    brief.eventKey !== source.eventKey ||
    v == null ||
    v.promptSha256 !== models.sha256 ||
    v.models.length !== expectedModels.length ||
    v.models.some((m, i) => m !== expectedModels[i])
  ) {
    throw new Error(`Sealed brief '${brief.slug}' does not match the picked event or locked models`);
  }
  return { key: drafted.key, lane: "B", track: drafted.track, result: { brief } };
}

/** Commits finished briefs. An address that another event holds is refused, because a page is permanent. */
export const publishBriefs = (target: GitHubTarget, briefs: readonly BriefDocument[]): Promise<string | null> =>
  commitContent(target, `Publish ${briefs.map((b) => b.slug).join(", ")}`, async (read) => {
    const files: ContentFile[] = [];
    for (const brief of briefs) {
      const file = `content/briefs/${brief.slug}.json`;
      const before = await read(file);
      if (before !== null && parseBriefDocument(JSON.parse(before)).eventKey !== brief.eventKey) throw new Error(`${file} belongs to another event`);
      files.push({ path: file, text: `${JSON.stringify(brief, null, 1)}\n` });
    }
    return files;
  });

/** The agencies' own calendars as they were last read, and the 2027 dates that BLS's file does not have yet. */
async function expectedNow(store: ObjectStore): Promise<readonly ExpectedRelease[]> {
  const stored = await Promise.all((await store.list("calendars/")).map(async (key) => (await readJson(store, key)) as readonly CalendarSlot[]));
  const own = RELEASE_CALENDARS_2027.flatMap((c) => c.events).flatMap((e): readonly CalendarSlot[] => (e.when.kind === "timed" ? [{ name: e.summary, dueUtc: easternToUtc(e.when.date, e.when.easternTime) }] : []));
  return expectedReleases([...own, ...stored.flat()]);
}

/** One issue, rewritten each day, with the weekly audit as a comment. GitHub mails its followers only when a comment is added, so a problem adds one. */
export async function postStatus(target: GitHubTarget, { report, needs, audit }: PostedStatus): Promise<void> {
  const issue = await findBotIssue(target, STATUS_TITLE);
  if (issue === null) await callGitHub(target, "POST", "/issues", { title: STATUS_TITLE, body: report });
  else await callGitHub(target, "PATCH", `/issues/${issue.number}`, { body: report });
  const known = (issue?.body ?? "").replaceAll("\r\n", "\n");
  const fresh = needs.filter((n) => !known.includes(n));
  if (issue === null) return;
  const news = [...(fresh.length > 0 ? [fresh.map((n) => `- ${n}`).join("\n")] : []), ...(audit === null ? [] : [audit])];
  if (news.length > 0) await callGitHub(target, "POST", `/issues/${issue.number}/comments`, { body: news.join("\n\n") });
}

export interface PostedStatus {
  readonly report: string;
  readonly needs: readonly string[];
  /** Mondays only. */
  readonly audit: string | null;
}

const readJsonFile = (file: string): unknown => JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
const readIfThere = (file: string): readonly ComposedRelease[] | null => (fs.existsSync(file) ? (readJsonFile(file) as readonly ComposedRelease[]) : null);
const writeJsonFile = (file: string, value: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};
/** For the next steps and jobs of a workflow. Values are ours: true, false and numbers. */
const setOutput = (name: string, value: string | number | boolean): void => {
  const file = process.env["GITHUB_OUTPUT"];
  if (file) fs.appendFileSync(file, `${name}=${value}\n`);
};
const openStore = (): ObjectStore => createOnlyStore(bucketFromEnv(NEWSROOM_BUCKET, "NEWSROOM_R2"));
const repository = (): GitHubTarget => {
  const [token, repo] = [process.env["GH_TOKEN"], process.env["REPO"]];
  if (!token || !repo) throw new UsageError("GH_TOKEN and REPO must be set");
  return { repo, token };
};
const runId = (): string => process.env["GITHUB_RUN_ID"] ?? "local";
const emptyDir = (dir: string): string => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

async function settleAll(store: ObjectStore, now: InForce, outcomes: readonly Outcome[], outDir: string, again: readonly BriefDocument[] = []): Promise<void> {
  emptyDir(outDir);
  let published = 0;
  const write = (brief: BriefDocument): void => {
    fs.writeFileSync(path.join(outDir, `${brief.slug}.json`), `${JSON.stringify(brief, null, 1)}\n`);
    published++;
  };
  again.forEach(write);
  for (const outcome of outcomes) {
    const settled = await settle(store, outcome, now.mode, utcSeconds(new Date()));
    // The reason can quote a draft, and this log is public.
    console.log(`${settled.key}: ${settled.state}`);
    if (settled.brief !== null) write(settled.brief);
  }
  setOutput("published", published);
}

const USAGE = `Usage: node scripts/newsroom.ts <command>

control [--cadence 10|25|45|60|paused] [--mode off|shadow|live]
                                  changes the owner's switches without a deploy, or shows them
claim --clock <name>              takes the slot of this moment, or finds that another run has it
fetch --out <dir>                 reads the sources that are due
decide --in <file> --out <file>   records what was seen, decides, and lists the open work
collect --in <file> --out <dir>   fetches the releases of Lane A
settle --work <file> --in <file> --out <dir>
                                  records finished Lane A briefs, and writes the ones to publish
pick --out <dir>                  takes one Lane B event and one grant of the day's budget, and fetches its document
draft --in <file> --out <file>    writes and checks one Lane B brief, sealed
settle-draft --picked <file> --in <file> --out <dir>
publish --in <dir>                commits briefs to the content branch
status [--out <file>]             prints the report for the newsroom-status issue
post-status --in <file>           writes that report to the issue
reject --event <key> --track <template@version> --reason <text>
                                  records that a person found an error, which ends a clean streak

NEWSROOM_MODE is off, shadow or live. Anything else means shadow. The switches can hold the newsroom below it, never above.`;

if (import.meta.main) {
  await runCli(USAGE, async ([command, ...args]) => {
    const nowUtc = utcSeconds(new Date());
    const limit = modeOf(process.env["NEWSROOM_MODE"]);
    const switches = async (store: ObjectStore): Promise<InForce> => inForce(limit, await readControl(store));
    switch (command) {
      case "control": {
        const [cadenceText, modeText] = [flagValue(args, "--cadence"), flagValue(args, "--mode")];
        const cadence = cadenceText === undefined ? undefined : cadenceOf(cadenceText);
        const mode = modeText === undefined ? undefined : modeWord(modeText);
        if (cadence === null) throw new UsageError(`'${cadenceText}' is no cadence. Use 10, 25, 45, 60 or paused`);
        if (mode === null) throw new UsageError(`'${modeText}' is no mode. Use off, shadow (draft) or live (direct)`);
        const store = openStore();
        const record =
          cadence === undefined && mode === undefined
            ? await readControl(store)
            : await changeControl(store, { ...(cadence === undefined ? {} : { cadence }), ...(mode === undefined ? {} : { mode }) }, { by: process.env["GITHUB_ACTOR"] ?? "local", atUtc: nowUtc });
        const now = inForce(limit, record);
        setOutput("mode", now.mode);
        console.log(`In force: ${describeSwitches(now)}. ${record === null ? "The switches were never changed" : `Change ${record.seq}, made at ${record.atUtc}`}`);
        if (record !== null && inForce("live", record).mode !== now.mode) console.log(`The switch says ${record.mode}, and the variable NEWSROOM_MODE allows at most ${limit}`);
        return;
      }
      case "claim": {
        const { isOurs, note } = await claimNow(openStore(), limit, new Date(), { clock: requiredFlag(args, "--clock"), runId: runId() });
        setOutput("run", isOurs);
        return void console.log(note);
      }
      case "fetch": {
        const [store, out] = [openStore(), emptyDir(requiredFlag(args, "--out"))];
        const live = await confirmReleases(store, nowUtc, async (url) => (await fetch(url, { method: "HEAD", redirect: "manual", headers: { "User-Agent": "LatestBreaking-T53-Monitor/1.0 (synthetic)" }, signal: AbortSignal.timeout(15_000) })).status);
        const fetched = await fetchSources(store, out, nowUtc, fetchOfficial);
        writeJsonFile(path.join(out, "index.json"), fetched);
        return void console.log([`${fetched.sources.length} sources have something new`, ...fetched.problems, ...live.map((slug) => `${slug} is live`)].join("\n"));
      }
      case "decide": {
        const store = openStore();
        const { sensed, problems } = readJsonFile(requiredFlag(args, "--in")) as { readonly sensed: readonly SensedSource[]; readonly problems: readonly string[] };
        const tables = readTables(fs.readFileSync("newsroom/topics.json", "utf8"), fs.readFileSync("newsroom/impact.json", "utf8"));
        const briefSlugs = new Set(fs.readdirSync("content/briefs").map((f) => path.basename(f, ".json")));
        const run = await decideAll(store, sensed, { nowUtc, tables, briefSlugs });
        for (const s of sensed) {
          const sha256 = s.observations[0]?.snapshotKey.replace("snapshots/", "");
          if (s.slots.length > 0) await createJson(store, `calendars/${s.sourceId}-${nowUtc.slice(0, 10)}.json`, s.slots);
          // Only now: a run that stops before this reads the same document again.
          if (s.problem === null && sha256 !== undefined) await createJson(store, parsedKey(s.sourceId, sha256), { atUtc: nowUtc });
        }
        await expireHolds(store, nowUtc);
        const work = await openWork(store);
        writeJsonFile(requiredFlag(args, "--out"), work.a);
        setOutput("releases", work.a.length);
        return void console.log([...run.decided.map((d) => `${d.key}: ${d.decision.kind}`), ...problems, ...run.problems, `Open: ${work.a.length} releases, ${work.b.length} drafts`].join("\n"));
      }
      case "collect": {
        const out = emptyDir(requiredFlag(args, "--out"));
        const fetched = await collectReleases(readJsonFile(requiredFlag(args, "--in")) as readonly LaneAWork[], out, nowUtc, fetchOfficial);
        return writeJsonFile(path.join(out, "index.json"), fetched);
      }
      case "settle": {
        const store = openStore();
        const now = await switches(store);
        return settleAll(store, now, outcomesFor(readJsonFile(requiredFlag(args, "--work")) as readonly LaneAWork[], readIfThere(requiredFlag(args, "--in"))), requiredFlag(args, "--out"), await stalledBriefs(store, nowUtc, now));
      }
      case "pick": {
        const [store, out] = [openStore(), emptyDir(requiredFlag(args, "--out"))];
        const next: LaneBWork | undefined = (await switches(store)).mode === "off" ? undefined : (await openWork(store)).b[0];
        const grant = next === undefined ? null : await grantEvent(store, next.key, nowUtc);
        setOutput("picked", grant !== null);
        if (next === undefined || grant === null) return void console.log(next === undefined ? "No draft is waiting, or the newsroom is off" : "The day's budget is reserved");
        const result = await fetchOfficial(next.url, documentLimits(next.url));
        // An unreadable document still counts as a try, so three of them end the event.
        fs.writeFileSync(path.join(out, "document.html"), "bytes" in result ? result.bytes : "");
        const { key: eventKey, title: sourceTitle, ...rest } = next;
        return writeJsonFile(path.join(out, "index.json"), { source: { eventKey, sourceTitle, ...rest }, file: "document.html" } satisfies FetchedDocument);
      }
      case "draft": {
        const { key, pack, documentText, problem } = readJsonFile(requiredFlag(args, "--in")) as PackedDocument;
        const models = loadModels();
        const out = requiredFlag(args, "--out");
        if (pack === null) return fs.writeFileSync(out, seal({ key, track: models.track, brief: null, problem, isFinal: false } satisfies DraftedEvent, sealKey(), runId()));
        const apiKey = process.env["ANTHROPIC_API_KEY"];
        if (!apiKey) throw new UsageError("ANTHROPIC_API_KEY is not set");
        const meter = createMeter();
        const drafted = await draftEvent(pack, documentText, models, { apiKey, apiVersion: models.lock.api_version, meter }, nowUtc, (below) => crypto.randomInt(below));
        fs.writeFileSync(out, seal(drafted, sealKey(), runId()));
        return void console.log(`${drafted.brief === null ? "No brief" : "One brief"}. At most $${(meter.reservedMicros() / 1_000_000).toFixed(2)} was spent`);
      }
      case "settle-draft": {
        const sealed = requiredFlag(args, "--in");
        const { source } = readJsonFile(requiredFlag(args, "--picked")) as FetchedDocument;
        const models = loadModels();
        const drafted: DraftedEvent = fs.existsSync(sealed)
          ? (unseal(fs.readFileSync(sealed, "utf8"), sealKey(), runId()) as DraftedEvent)
          : { key: source.eventKey, track: models.track, brief: null, problem: "the job before gave no result", isFinal: false };
        const store = openStore();
        return settleAll(store, await switches(store), [outcomeForDraft(source, drafted, models)], requiredFlag(args, "--out"));
      }
      case "publish": {
        const dir = requiredFlag(args, "--in");
        const briefs = fs.readdirSync(dir).map((name) => readBriefFile(name, fs.readFileSync(path.join(dir, name))));
        const wrong = briefs.find((b) => briefProblems(b).length > 0);
        if (wrong) throw new Error(`${wrong.slug} fails its checks`);
        if (briefs.length > 0) console.log(`Committed ${briefs.length} briefs as ${await publishBriefs(repository(), briefs)}`);
        return;
      }
      case "status": {
        const store = openStore();
        const status = await buildStatus(store, { nowUtc, now: await switches(store), expected: await expectedNow(store), laneBTrack: loadModels().track });
        const report = statusReport(status, nowUtc);
        const isMonday = new Date(nowUtc).getUTCDay() === 1;
        if (args.includes("--out")) writeJsonFile(requiredFlag(args, "--out"), { report, needs: attention(status, nowUtc), audit: isMonday ? weeklyAudit(status) : null } satisfies PostedStatus);
        return void console.log(report);
      }
      case "post-status":
        return postStatus(repository(), readJsonFile(requiredFlag(args, "--in")) as PostedStatus);
      case "reject": {
        const track = requiredFlag(args, "--track");
        if (!/^[a-z-]+@[0-9a-f]+$/.test(track)) throw new UsageError("--track looks like bls-cpi@1");
        await recordShadow(openStore(), track as Track, { eventKey: requiredFlag(args, "--event"), atUtc: nowUtc, clean: false, detail: requiredFlag(args, "--reason") });
        return void console.log(`${track} starts again in shadow`);
      }
      default:
        throw new UsageError(`Unknown command '${command ?? ""}'`);
    }
  });
}
