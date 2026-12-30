/**
 * The desk: it carries events from first sight to a finished brief, on top of the create-only ledger. Every function
 * can run again after a crash, because each step it takes is an object that a second run finds already there.
 */
import { eventKeyOf, decide, looksLike, type Decision, type DecisionTables } from "./decide.ts";
import { parseBriefDocument, type BriefDocument } from "./claims.ts";
import { briefProblems } from "./checks.ts";
import { hoursBetween } from "./clock.ts";
import type { InForce, NewsroomMode } from "./control.ts";
import { advance, createJson, eventSteps, holdHasExpired, observe, readJson, recordFailure, safeKey, type EventStep, type ObjectStore, type Observation } from "./ledger.ts";
import { mayPublish, recordShadow, type Track } from "./promotion.ts";
import { sourceById } from "./registry.ts";
import type { SensedSource } from "./sense.ts";

/** Kept with the DECIDED step, so later steps need no second look at the source. */
export interface DecidedDetail {
  readonly observation: Observation;
  readonly decision: Decision;
  /** An earlier event with a similar title. A flag for the report, never a reason to merge. */
  readonly resembles?: string;
}

const LOOKBACK_HOURS = 30 * 24;
const ACCEPTED = "accepted/";
const CLOSED = "closed/";
const ACCEPTED_UTC_RE = /^accepted\/(\d{4}-\d{2}-\d{2}T\d{2}~3a\d{2}~3a\d{2}(?:\.\d+)?Z)-/;

/** Decodes the UTC timestamp from an accepted/ key (where ':' is encoded as '~3a'). Malformed keys fail closed to nowUtc. */
export function acceptedUtcFromKey(name: string, fallbackUtc: string): string {
  const match = ACCEPTED_UTC_RE.exec(name);
  if (!match) return fallbackUtc;
  const utc = match[1]!.replaceAll("~3a", ":");
  return Number.isFinite(Date.parse(utc)) ? utc : fallbackUtc;
}

/** An event that has ended keeps its steps, and later runs no longer open it. */
const close = (store: ObjectStore, key: string, atUtc: string): Promise<boolean> => createJson(store, `${CLOSED}${safeKey(key)}.json`, { key, atUtc });

const lastOf = (steps: readonly EventStep[]): EventStep | undefined => steps.at(-1);
const detailOf = (steps: readonly EventStep[]): DecidedDetail | null => (steps.findLast((s) => s.state === "DECIDED")?.detail as DecidedDetail | undefined) ?? null;

/** Keys of all events, as they stand in the store. */
export async function eventIds(store: ObjectStore): Promise<ReadonlySet<string>> {
  return new Set((await store.list("events/")).map((name) => name.split("/")[1]!));
}

export interface OpenEvent {
  readonly key: string;
  readonly last: EventStep;
  readonly detail: DecidedDetail;
}

/** Events that have not ended, holds included. */
export async function openEvents(store: ObjectStore): Promise<readonly OpenEvent[]> {
  const closed = new Set((await store.list(CLOSED)).map((name) => name.slice(CLOSED.length, -".json".length)));
  const open = [...(await eventIds(store))].filter((id) => !closed.has(id));
  const read = await Promise.all(
    open.map(async (id): Promise<readonly OpenEvent[]> => {
      const names = await store.list(`events/${id}/`);
      const steps = (await Promise.all(names.map(async (name) => (await readJson(store, name)) as EventStep))).toSorted((a, b) => a.n - b.n);
      const [last, detail] = [lastOf(steps), detailOf(steps)];
      return last && detail ? [{ key: eventKeyOf(detail.observation), last, detail }] : [];
    }),
  );
  return read.flat();
}

const isUnfinished = (e: OpenEvent): boolean => e.detail.decision.kind === "new" && ["DECIDED", "PACKED", "DRAFTED", "CHECKED"].includes(e.last.state);

export interface DecidedRun {
  readonly decided: readonly { readonly key: string; readonly decision: Decision }[];
  /** Sources that could not be read, or were stale. */
  readonly problems: readonly string[];
}

/** Records what was seen, and gives each new event its decision. */
export async function decideAll(store: ObjectStore, sensed: readonly SensedSource[], context: { readonly nowUtc: string; readonly tables: DecisionTables; readonly briefSlugs: ReadonlySet<string> }): Promise<DecidedRun> {
  const { nowUtc } = context;
  const known = new Set(await eventIds(store));
  const open = await openEvents(store);
  let pending = open.filter((e) => isUnfinished(e) && e.detail.decision.kind === "new" && e.detail.decision.lane === "B").length;
  const acceptedUtc = (await store.list(ACCEPTED)).map((name) => acceptedUtcFromKey(name, nowUtc));
  const decided: { key: string; decision: Decision }[] = [];

  // Calendars and tables of figures are read too, but only news makes an event.
  for (const source of sensed.filter((s) => sourceById(s.sourceId).role === "trigger")) {
    for (const seen of source.observations) {
      const seenAge = hoursBetween(seen.claimedUtc ?? seen.firstSeenUtc, nowUtc);
      if (Number.isFinite(seenAge) && seenAge > LOOKBACK_HOURS) continue;
      const key = eventKeyOf(seen);
      if (known.has(safeKey(key))) {
        // A second source, or a second look. The event has its decision, and the sighting is on record.
        await observe(store, seen);
        // A run that stopped between OBSERVED and DECIDED left an event that nothing else would pick up.
        if ((await eventSteps(store, key)).some((s) => s.state === "DECIDED")) continue;
      }
      const { observation } = await observe(store, seen);
      if (!known.has(safeKey(key)) && (await advance(store, key, "OBSERVED", { atUtc: nowUtc, reason: `first seen at ${observation.sourceId}` })) === null) continue;
      known.add(safeKey(key));
      const decision = decide(observation, { ...context, decidedKeys: new Set(), acceptedUtc, pending });
      const resembles = open.find((e) => e.key !== key && looksLike(e.detail.observation.title, observation.title))?.key;
      const detail: DecidedDetail = { observation, decision, ...(resembles === undefined ? {} : { resembles }) };
      if ((await advance(store, key, "DECIDED", { atUtc: nowUtc, reason: decision.kind, detail })) === null) continue;
      decided.push({ key, decision });
      if (decision.kind === "drop") {
        await advance(store, key, "DROPPED", { atUtc: nowUtc, reason: `${decision.gate}: ${decision.reason}` });
        await close(store, key, nowUtc);
      } else if (decision.kind !== "new") {
        await advance(store, key, "HELD", { atUtc: nowUtc, reason: decision.kind === "update" ? `update ${decision.page}` : decision.reason });
      } else if (decision.lane === "B") {
        await createJson(store, `${ACCEPTED}${safeKey(nowUtc)}-${safeKey(key)}.json`, { key, atUtc: nowUtc });
        acceptedUtc.push(nowUtc);
        pending++;
      }
    }
  }
  return { decided, problems: sensed.flatMap((s) => (s.problem === null ? [] : [s.problem])) };
}

/** Ends the holds that have waited 72 hours, so no pile builds up. */
export async function expireHolds(store: ObjectStore, nowUtc: string): Promise<readonly string[]> {
  const expired = (await openEvents(store)).filter((e) => holdHasExpired(e.last, nowUtc));
  for (const e of expired) {
    await advance(store, e.key, "DROPPED", { atUtc: nowUtc, reason: `held for 72 hours: ${e.last.reason}` });
    await close(store, e.key, nowUtc);
  }
  return expired.map((e) => e.key);
}

export type LaneAWork = { readonly key: string; readonly template: string; readonly period: string; readonly url: string };
export type LaneBWork = { readonly key: string; readonly url: string; readonly title: string; readonly agency: string; readonly releasedOn: string; readonly calculators: readonly string[] };

/** Accepted events that still need a brief, those of a crashed run included. Oldest first. */
export async function openWork(store: ObjectStore): Promise<{ readonly a: readonly LaneAWork[]; readonly b: readonly LaneBWork[] }> {
  const events = (await openEvents(store)).filter(isUnfinished).toSorted((x, y) => (x.last.atUtc < y.last.atUtc ? -1 : 1));
  const a: LaneAWork[] = [];
  const b: LaneBWork[] = [];
  for (const { key, detail } of events) {
    const { decision, observation } = detail;
    if (decision.kind !== "new") continue;
    if (decision.lane === "A") a.push({ key, template: decision.template, period: decision.period, url: observation.url });
    else b.push({ key, url: decision.textUrl, title: observation.title, agency: sourceById(observation.sourceId).agency, releasedOn: (observation.claimedUtc ?? observation.firstSeenUtc).slice(0, 10), calculators: decision.calculators });
  }
  return { a, b };
}

export interface Outcome {
  readonly key: string;
  readonly lane: "A" | "B";
  readonly track: Track;
  /** The finished brief, or why there is none. */
  readonly result: { readonly brief: BriefDocument } | { readonly problem: string; readonly isFinal: boolean };
}

export interface Settled {
  readonly key: string;
  readonly state: "published" | "shadow" | "held" | "failed" | "taken" | "waiting";
  readonly reason: string;
  readonly brief: BriefDocument | null;
}

/**
 * Takes a brief to READY, or records why not. The brief comes from another job, so it is checked again here. It is
 * published only when the mode is live and its template or lane has earned it. When the owner has paused the newsroom
 * since the run began, nothing is recorded: the event stays open, and the first run after the pause takes it up.
 */
export async function settle(store: ObjectStore, outcome: Outcome, mode: NewsroomMode, nowUtc: string): Promise<Settled> {
  const { key, lane, track, result } = outcome;
  if (mode === "off") return { key, state: "waiting", reason: "the newsroom is off", brief: null };
  const fail = async (reason: string, isFinal: boolean): Promise<Settled> => {
    const step = isFinal ? await advanceTo(store, key, "HELD", nowUtc, reason) : await recordFailure(store, key, { atUtc: nowUtc, reason });
    if (step === null) return { key, state: "taken", reason: "another run has this event", brief: null };
    // Lane B is held whenever a check does its work. Only a missed planted error counts against it.
    const isFailure = (step.state === "HELD" || step.state === "DEAD_LETTER") && (lane === "A" || reason.startsWith("canary_missed"));
    if (isFailure) await recordShadow(store, track, { eventKey: key, atUtc: nowUtc, clean: false, detail: reason });
    if (step.state === "DEAD_LETTER") await close(store, key, nowUtc);
    return { key, state: step.state === "HELD" ? "held" : "failed", reason, brief: null };
  };
  if ("problem" in result) return fail(result.problem, result.isFinal);
  const { brief } = result;
  if (brief.eventKey !== key || brief.lane !== lane) return fail(`the brief is for ${brief.eventKey}`, true);
  const [problem] = briefProblems(brief);
  if (problem) return fail(`check ${problem.check} at ${problem.surface}: ${problem.detail}`, true);

  const permission = await mayPublish(store, lane, track, mode);
  // The finished text is kept, so a shadow run can be read and compared later.
  await createJson(store, `briefs/${safeKey(key)}/${safeKey(track)}.json`, brief);
  const ready = await advanceTo(store, key, "READY", nowUtc, permission.reason, { slug: brief.slug, publish: permission.allowed, track } satisfies ReadyDetail);
  if (ready === null) return { key, state: "taken", reason: "another run has this event", brief: null };
  if (permission.allowed) return { key, state: "published", reason: permission.reason, brief };
  await recordShadow(store, track, { eventKey: key, atUtc: nowUtc, clean: true, detail: "" });
  await close(store, key, nowUtc);
  return { key, state: "shadow", reason: permission.reason, brief: null };
}

interface ReadyDetail {
  readonly slug: string;
  readonly publish: boolean;
  readonly track: Track;
}

const ROAD = ["DECIDED", "PACKED", "DRAFTED", "CHECKED", "READY"] as const;

/** Walks the remaining steps. Null when another run takes one of them first. */
async function advanceTo(store: ObjectStore, key: string, to: "READY" | "HELD", atUtc: string, reason: string, detail?: unknown): Promise<EventStep | null> {
  const last = lastOf(await eventSteps(store, key));
  const at = ROAD.findIndex((s) => s === last?.state);
  if (at < 0) return null;
  if (to === "HELD") return advance(store, key, "HELD", { atUtc, reason });
  for (const state of ROAD.slice(at + 1)) {
    const step = await advance(store, key, state, { atUtc, reason, ...(state === "READY" && detail !== undefined ? { detail } : {}) });
    if (step === null || state === "READY") return step;
  }
  return null;
}

interface Awaiting extends ReadyDetail {
  readonly key: string;
  readonly readyUtc: string;
}

/** READY events that were sent to the content lane, and whose page is not confirmed yet. */
export async function awaitingRelease(store: ObjectStore): Promise<readonly Awaiting[]> {
  return (await openEvents(store)).flatMap((e) => {
    const detail = e.last.state === "READY" ? (e.last.detail as ReadyDetail | undefined) : undefined;
    return detail?.publish ? [{ ...detail, key: e.key, readyUtc: e.last.atUtc }] : [];
  });
}

/**
 * Briefs that should have been live for an hour. The commit or the release failed, so they are sent once more each hour:
 * by the one run that falls into the first slot of the hour, at any cadence. Only live mode publishes, so only it sends.
 */
export async function stalledBriefs(store: ObjectStore, nowUtc: string, now: InForce): Promise<readonly BriefDocument[]> {
  if (now.mode !== "live") return [];
  const late = (await awaitingRelease(store)).filter((e) => {
    const minutes = (Date.parse(nowUtc) - Date.parse(e.readyUtc)) / 60_000;
    return minutes >= 60 && minutes % 60 < now.cadence;
  });
  return Promise.all(late.map(async (e) => parseBriefDocument(await readJson(store, `briefs/${safeKey(e.key)}/${safeKey(e.track)}.json`))));
}

export async function markLive(store: ObjectStore, key: string, nowUtc: string): Promise<void> {
  if ((await advance(store, key, "LIVE", { atUtc: nowUtc, reason: "its page answers" })) !== null) await close(store, key, nowUtc);
}
