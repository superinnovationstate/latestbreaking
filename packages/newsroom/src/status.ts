/**
 * The daily "newsroom-status" report and the weekly search for missed releases (SPEC_AMENDMENT_2026-12-24-NEWSROOM D5).
 * The issue is public, so it holds counts, names of sources and addresses of our own pages. It never holds a draft,
 * a title from outside, or the text of an error.
 */
import { DAY_CAP_MICROS, reservedOn } from "./budget.ts";
import { hoursBetween } from "./clock.ts";
import { describeSwitches, type InForce } from "./control.ts";
import { eventKeyOf, missedReleases, SCHEDULED, type ExpectedRelease } from "./decide.ts";
import type { DecidedDetail } from "./desk.ts";
import { readJson, safeKey, type EventStep, type ObjectStore } from "./ledger.ts";
import { CLEAN_RUNS, cleanStreak } from "./promotion.ts";
import { SOURCES, type SourceEntry } from "./registry.ts";
import { LANE_A } from "./releases/templates.ts";
import { fetchHistory, mayFetch } from "./sense.ts";

const DAYS = 7;
/** The slowest cadence is an hour. Two hours without a run means that both have stopped. */
const SILENT_HOURS = 2;

export interface NewsroomStatus {
  /** The owner's switches (control.ts). */
  readonly now: InForce;
  readonly lastRunUtc: string | null;
  readonly sources: Readonly<Record<"working" | "failing" | "resting" | "off" | "never read", readonly string[]>>;
  /** Events of the last seven days by where they stand now. */
  readonly events: ReadonlyMap<string, number>;
  readonly waitingPages: readonly string[];
  /** Releases in an agency's calendar that nobody has seen. */
  readonly missed: readonly ExpectedRelease[];
  /** Scheduled releases that were seen more than a day after the agency published them. */
  readonly late: readonly string[];
  readonly reservedTodayMicros: number;
  readonly minutesToLive: readonly number[];
  readonly canaryMisses: number;
  /** Events whose title looks like that of another one. Two keys for one event would show here. */
  readonly lookalikes: number;
  readonly streaks: readonly { readonly name: string; readonly clean: number; readonly needed: number }[];
}

async function sourceState(store: ObjectStore, source: SourceEntry, nowUtc: string): Promise<keyof NewsroomStatus["sources"]> {
  if (source.mode === "off") return "off";
  const history = await fetchHistory(store, source.id, nowUtc);
  const permission = mayFetch(source, history, nowUtc);
  if (!permission.allowed && permission.reason === "circuit_open") return "resting";
  const last = history.at(-1);
  return last === undefined ? "never read" : last.ok ? "working" : "failing";
}

export async function buildStatus(store: ObjectStore, params: { readonly nowUtc: string; readonly now: InForce; readonly expected: readonly ExpectedRelease[]; readonly laneBTrack: `${string}@${string}` }): Promise<NewsroomStatus> {
  const { nowUtc } = params;
  const grouped = Map.groupBy(await store.list("events/"), (name) => name.split("/")[1]!);
  const histories = await Promise.all([...grouped.values()].map(async (names) => (await Promise.all(names.map(async (n) => (await readJson(store, n)) as EventStep))).toSorted((a, b) => a.n - b.n)));
  const recent = histories.filter((steps) => hoursBetween(steps[0]!.atUtc, nowUtc) <= DAYS * 24);

  const events = new Map<string, number>();
  const waitingPages = new Set<string>();
  const minutesToLive: number[] = [];
  let canaryMisses = 0;
  let lookalikes = 0;
  const late: string[] = [];
  const slots = await store.list("slots/");
  const slotTime = (name: string | undefined): string | null => name?.slice("slots/".length, -".json".length).replaceAll("~3a", ":") ?? null;
  const startedUtc = slotTime(slots[0]) ?? nowUtc;
  for (const steps of recent) {
    const last = steps.at(-1)!;
    events.set(last.state, (events.get(last.state) ?? 0) + 1);
    const detail = steps.find((s) => s.state === "DECIDED")?.detail as DecidedDetail | undefined;
    const decision = detail?.decision;
    if (last.state === "HELD" && decision?.kind === "update") waitingPages.add(decision.page);
    if (last.state === "HELD" && decision?.kind === "hold" && decision.reason === "no_template") for (const page of decision.pages) waitingPages.add(page);
    if (steps.some((s) => s.reason.startsWith("canary_missed"))) canaryMisses++;
    const seen = detail?.observation;
    if (detail?.resembles !== undefined && decision?.kind !== "drop") lookalikes++;
    // What the agencies published before the newsroom started was not missed.
    if (seen && decision?.kind === "drop" && decision.gate === "freshness" && seen.claimedUtc !== null && seen.claimedUtc > startedUtc) {
      const key = eventKeyOf(seen);
      if (SCHEDULED.some((s) => key.startsWith(`${s.eventPrefix}:`))) late.push(key);
    }
    const live = steps.find((s) => s.state === "LIVE");
    if (live && seen) minutesToLive.push(Math.round(hoursBetween(seen.firstSeenUtc, live.atUtc) * 60));
  }

  const states = await Promise.all(SOURCES.map(async (s) => [s.id, await sourceState(store, s, nowUtc)] as const));
  const inState = (state: keyof NewsroomStatus["sources"]): readonly string[] => states.filter(([, x]) => x === state).map(([id]) => id);
  const seen = new Set(params.expected.map((e) => e.key).filter((key) => grouped.has(safeKey(key))));
  const tracks = [...LANE_A.map((t) => ({ name: t.id, track: `${t.id}@${t.version}` as const, needed: CLEAN_RUNS.A })), { name: "Lane B", track: params.laneBTrack, needed: CLEAN_RUNS.B }];
  return {
    now: params.now,
    lastRunUtc: slotTime(slots.at(-1)),
    sources: { working: inState("working"), failing: inState("failing"), resting: inState("resting"), off: inState("off"), "never read": inState("never read") },
    events,
    waitingPages: [...waitingPages].sort(),
    missed: missedReleases(params.expected.filter((e) => e.dueUtc > startedUtc), seen, nowUtc, DAYS * 24),
    late,
    reservedTodayMicros: await reservedOn(store, nowUtc.slice(0, 10)),
    minutesToLive,
    canaryMisses,
    lookalikes,
    streaks: await Promise.all(tracks.map(async (t) => ({ name: t.name, clean: await cleanStreak(store, t.track), needed: t.needed }))),
  };
}

const dollars = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;
const listed = (names: readonly string[]): string => (names.length === 0 ? "none" : names.map((n) => `\`${n}\``).join(", "));

/** What needs a person today. An empty list is a quiet day. */
export function attention(status: NewsroomStatus, nowUtc: string): readonly string[] {
  if (status.now.mode === "off") return [];
  const silent = status.lastRunUtc === null ? null : hoursBetween(status.lastRunUtc, nowUtc);
  return [
    ...(silent === null || silent > SILENT_HOURS ? [`No run in the last ${SILENT_HOURS} hours. Check both clocks (ops/runbooks/newsroom.md)`] : []),
    ...status.missed.map((m) => `Missed: \`${m.key}\` was due at ${m.dueUtc}`),
    ...(status.sources.resting.length > 0 ? [`Resting after three failures: ${listed(status.sources.resting)}`] : []),
    ...(status.canaryMisses > 0 ? [`The checking model missed a planted error in ${status.canaryMisses} runs. Keep Lane B in shadow`] : []),
    ...status.waitingPages.map((p) => `An agency announced a figure for \`${p}\`. Update the page`),
  ];
}

/** Compares the ledger with the agencies' calendars and with their own times of publication. */
export function weeklyAudit(status: NewsroomStatus): string {
  const lines = [...status.missed.map((m) => `- never seen: \`${m.key}\`, due ${m.dueUtc}`), ...status.late.map((key) => `- seen more than a day late: \`${key}\``)];
  return `**Weekly audit of scheduled releases**\n\n${lines.length === 0 ? `Every release in the agencies' calendars was seen within a day.` : lines.join("\n")}`;
}

export function statusReport(status: NewsroomStatus, nowUtc: string): string {
  const needs = attention(status, nowUtc);
  const median = status.minutesToLive.toSorted((a, b) => a - b)[Math.floor(status.minutesToLive.length / 2)];
  return [
    `Mode: ${describeSwitches(status.now)}. Last run: ${status.lastRunUtc ?? "never"}.`,
    needs.length === 0 ? "Nothing needs a person." : `**Needs a person**\n\n${needs.map((n) => `- ${n}`).join("\n")}`,
    `**Sources**\n\n${Object.entries(status.sources).map(([state, ids]) => `- ${state}: ${ids.length}${state === "working" || ids.length === 0 ? "" : ` (${listed(ids)})`}`).join("\n")}`,
    `**Events of the last ${DAYS} days**\n\n${status.events.size === 0 ? "None." : [...status.events].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([state, n]) => `- ${state}: ${n}`).join("\n")}`,
    `**Clean shadow runs**\n\n${status.streaks.map((s) => `- ${s.name}: ${s.clean} of ${s.needed}`).join("\n")}`,
    `Reserved for models today: ${dollars(status.reservedTodayMicros)} of ${dollars(DAY_CAP_MICROS)}. From first sight to live: ${median === undefined ? "no page yet" : `${median} minutes at the median`}. Planted errors missed: ${status.canaryMisses}. Possible duplicate events: ${status.lookalikes}.`,
  ].join("\n\n");
}
