/**
 * What happens to an event (SPEC_AMENDMENT_2026-12-24-NEWSROOM D2). Pure and without a model: typed fields go in, and one named
 * decision comes out. Order matters: the scheduled releases are routed first, then the six gates, then the pages
 * that already state the figure, and only what is left gets a score.
 */
import { hoursBetween } from "./clock.ts";
import type { Observation } from "./ledger.ts";
import { documentLimits, sourceById } from "./registry.ts";
import type { CalendarSlot } from "./adapters/found.ts";

// The two tables in newsroom/. Both are committed and reviewed like code.

export interface Topic {
  readonly id: string;
  readonly match: RegExp;
  readonly calculators: readonly string[];
  readonly updates: readonly { readonly match: RegExp; readonly page: string }[];
}

export interface DecisionTables {
  readonly topics: readonly Topic[];
  readonly excluded: readonly { readonly class: string; readonly match: RegExp }[];
  /** Sources of political acts. An item of theirs that touches the niche waits, and is never written up. */
  readonly political: readonly string[];
  readonly staleNews: RegExp;
  readonly readerAction: RegExp;
  readonly impact: ReadonlyMap<string, { readonly people: number; readonly dollars: number }>;
}

interface RawTables {
  readonly topics: readonly { readonly id: string; readonly match: string; readonly calculators: readonly string[]; readonly updates: readonly { readonly match: string; readonly page: string }[] }[];
  readonly excluded: readonly { readonly class: string; readonly match: string }[];
  readonly political: readonly string[];
  readonly stale_news: string;
  readonly reader_action: string;
}

export function readTables(topicsJson: string, impactJson: string): DecisionTables {
  const raw = JSON.parse(topicsJson) as RawTables;
  const impact = new Map(Object.entries((JSON.parse(impactJson) as { readonly topics: Readonly<Record<string, { readonly people: number; readonly dollars: number }>> }).topics));
  const re = (source: string): RegExp => new RegExp(source, "i");
  const topics = raw.topics.map((t) => ({ ...t, match: re(t.match), updates: t.updates.map((u) => ({ ...u, match: re(u.match) })) }));
  const without = topics.find((t) => !impact.has(t.id));
  if (without) throw new Error(`newsroom/impact.json has no entry for '${without.id}'`);
  for (const id of raw.political) sourceById(id);
  return { topics, excluded: raw.excluded.map((e) => ({ ...e, match: re(e.match) })), political: raw.political, staleNews: re(raw.stale_news), readerAction: re(raw.reader_action), impact };
}

// Scheduled releases.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthBefore = (date: string, by: number): string => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 - by, 1)).toISOString().slice(0, 7);

/** The month a monthly release covers: the one its title names, if that lies in the quarter before, or else the month before. */
function monthCovered(title: string, releasedOn: string): string {
  const named = [1, 2, 3].map((by) => monthBefore(releasedOn, by)).find((m) => new RegExp(`\\b${MONTHS[Number(m.slice(5)) - 1]}\\b`, "i").test(title));
  return named ?? monthBefore(releasedOn, 1);
}

function quarterNamed(title: string): string | null {
  const m = /\b([1-4])(?:st|nd|rd|th) Quarter (?:and Year )?(\d{4})\b/.exec(title);
  return m ? `${m[2]}-Q${m[1]}` : null;
}

const monthNamed = (title: string): string | null => {
  const m = /, ([A-Z][a-z]+) (\d{4})$/.exec(title);
  const month = MONTHS.indexOf(m?.[1]?.toLowerCase() ?? "") + 1;
  return m && month > 0 ? `${m[2]}-${String(month).padStart(2, "0")}` : null;
};

const blsDate = (url: string): string | null => {
  const m = /_(\d{2})(\d{2})(\d{4})\.htm$/.exec(url);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
};

interface ScheduledRelease {
  readonly template: string;
  readonly eventPrefix: string;
  readonly source: string;
  /** The period of the release this item announces, or null when it is something else from the same feed. */
  readonly periodOf: (item: Pick<Observation, "title" | "url">) => string | null;
  /** The name of the release in its agency's calendar, and the period of a date in it. */
  readonly slot: { readonly name: RegExp; readonly periodOf: (slot: CalendarSlot) => string | null };
}

export const SCHEDULED: readonly ScheduledRelease[] = [
  {
    template: "bls-cpi",
    eventPrefix: "bls:cpi",
    source: "bls-cpi",
    periodOf: ({ title, url }) => (/\/cpi_\d{8}\.htm$/.test(url) ? monthCovered(title, blsDate(url)!) : null),
    slot: { name: /^(?:BLS )?Consumer Price Index\b/, periodOf: (s) => monthBefore(s.dueUtc, 1) },
  },
  {
    template: "bls-jobs",
    eventPrefix: "bls:jobs",
    source: "bls-jobs",
    periodOf: ({ title, url }) => (/\/empsit_\d{8}\.htm$/.test(url) ? monthCovered(title, blsDate(url)!) : null),
    slot: { name: /^(?:BLS )?Employment Situation\b(?! (?:of|for))/, periodOf: (s) => monthBefore(s.dueUtc, 1) },
  },
  {
    template: "bea-pce",
    eventPrefix: "bea:pio",
    source: "bea-releases",
    periodOf: ({ title }) => (/^Personal Income and Outlays, /.test(title) ? monthNamed(title) : null),
    slot: { name: /^Personal Income and Outlays, /, periodOf: (s) => monthNamed(s.name) },
  },
  {
    template: "bea-gdp",
    eventPrefix: "bea:gdp",
    source: "bea-releases",
    periodOf: ({ title }) => (/^(?:GDP|Gross Domestic Product),? \((?:Advance|Initial) Estimate\)/.test(title) ? quarterNamed(title) : null),
    slot: { name: /^GDP \((?:Advance|Initial) Estimate\)/, periodOf: (s) => quarterNamed(s.name) },
  },
  {
    template: "fed-fomc",
    eventPrefix: "fed:fomc",
    source: "fed-monetary",
    periodOf: ({ title, url }) => {
      const m = /\/monetary(\d{4})(\d{2})(\d{2})a\.htm$/.exec(url);
      return m && /\bFOMC statement\b/i.test(title) ? `${m[1]}-${m[2]}-${m[3]}` : null;
    },
    slot: { name: /^FOMC policy statement$/, periodOf: (s) => s.dueUtc.slice(0, 10) },
  },
];

/** Yearly announcements that always matter and have no template. They wait for a person, who updates these pages. */
const YEARLY: readonly { readonly match: RegExp; readonly page: string }[] = [
  { match: /^cost-of-living increase and other determinations/i, page: "social-security-cola-adjustments" },
  { match: /401\(k\) limit/i, page: "retirement-401k-ira-hsa-limits" },
  { match: /tax inflation adjustments for tax year/i, page: "federal-income-tax-brackets" },
];

/** A later estimate of a release that has a page changes that page and never gets its own. */
const LATER_ESTIMATE_RE = /^(?:GDP|Gross Domestic Product),? \((?:Second|Third|Updated) Estimate\)/;

// Identity.

/** One key for one real event, however many sources report it. */
export function eventKeyOf(item: Pick<Observation, "sourceId" | "title" | "url" | "externalId">): string {
  const scheduled = SCHEDULED.find((s) => s.source === item.sourceId);
  for (const s of SCHEDULED) {
    const period = s.source === scheduled?.source ? s.periodOf(item) : null;
    if (period !== null) return `${s.eventPrefix}:${period}`;
  }
  const url = new URL(item.url);
  const register = /^\/documents\/\d{4}\/\d{2}\/\d{2}\/([0-9A-Z-]+)\//.exec(url.pathname)?.[1];
  if (url.hostname === "www.federalregister.gov" && register) return `fr:${register}`;
  const law = /PLAW-(\d+)(publ|pvtl)(\d+)/.exec(url.href);
  if (law) return `law:${law[1]}-${law[2]}-${law[3]}`;
  return `url:${url.hostname}${url.pathname}`;
}

/**
 * Where the text can be read again later, or null (gate 2). The Federal Register's own pages send scripts to a
 * CAPTCHA, and GovInfo keeps the same document for good.
 */
export function textUrlOf(url: string): string | null {
  const register = /^https:\/\/www\.federalregister\.gov\/documents\/(\d{4})\/(\d{2})\/(\d{2})\/([0-9A-Z-]+)\//.exec(url);
  if (register) return `https://www.govinfo.gov/content/pkg/FR-${register[1]}-${register[2]}-${register[3]}/html/${register[4]}.htm`;
  const law = /\bPLAW-(\d+(?:publ|pvtl)\d+)\b/.exec(url)?.[1];
  if (law) return `https://www.govinfo.gov/content/pkg/PLAW-${law}/html/PLAW-${law}.htm`;
  try {
    documentLimits(url);
    return new URL(url).search === "" ? url : null;
  } catch {
    // The host is outside the registry.
    return null;
  }
}

const significant = (title: string): ReadonlySet<string> => new Set(title.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);

/** Titles that look alike. It only raises a flag for the report: two events never become one because of it. */
export function looksLike(a: string, b: string): boolean {
  const [x, y] = [significant(a), significant(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= 4 && shared / Math.min(x.size, y.size) >= 0.8;
}

// The decision.

export const GATES = ["source", "lasting_text", "topic", "excluded_class", "freshness", "new_key"] as const;
export type Gate = (typeof GATES)[number];

export interface Score {
  readonly impact: number;
  readonly action: number;
  readonly novelty: number;
  readonly fit: number;
  readonly demand: number;
  readonly evidence: number;
  readonly total: number;
}

export type Decision =
  | { readonly kind: "drop"; readonly gate: Gate | "score"; readonly reason: string }
  | { readonly kind: "hold"; readonly reason: "no_template" | "political" | "cap" | "queue_full" | "middling"; readonly pages: readonly string[] }
  | { readonly kind: "update"; readonly page: string; readonly reason: string }
  | { readonly kind: "new"; readonly lane: "A"; readonly template: string; readonly period: string }
  | { readonly kind: "new"; readonly lane: "B"; readonly topic: string; readonly textUrl: string; readonly calculators: readonly string[]; readonly score: Score };

export interface DecisionContext {
  readonly nowUtc: string;
  readonly tables: DecisionTables;
  /** Keys that already have a decision. */
  readonly decidedKeys: ReadonlySet<string>;
  /** News pages that exist, by slug. */
  readonly briefSlugs: ReadonlySet<string>;
  /** When each unscheduled brief was accepted, for the caps. */
  readonly acceptedUtc: readonly string[];
  /** Unscheduled briefs that are accepted and not finished (T-51). */
  readonly pending: number;
}

export const NEW_AT = 65;
export const HOLD_AT = 45;
export const DAILY_CAP = 1;
export const WEEKLY_CAP = 3;
export const PENDING_CAP = 12;

const FRESH_HOURS = { scheduled: 24, law: 30 * 24, other: 7 * 24 } as const;

function freshHours(key: string, isScheduled: boolean): number {
  if (isScheduled) return FRESH_HOURS.scheduled;
  return key.startsWith("law:") ? FRESH_HOURS.law : FRESH_HOURS.other;
}

/** Dollars at stake, on a scale where each step is about five times the one before. */
function impactPoints(people: number, dollars: number): number {
  const total = people * dollars;
  const steps = [100e6, 500e6, 2e9, 10e9, 40e9].filter((floor) => total >= floor).length;
  return steps * 7;
}

function scoreOf(item: Observation, topic: Topic, { tables, nowUtc }: DecisionContext): Score {
  const { people, dollars } = tables.impact.get(topic.id)!;
  const takesEffectLater = item.effectiveOn !== undefined && item.effectiveOn >= nowUtc.slice(0, 10);
  const parts = {
    impact: impactPoints(people, dollars),
    action: takesEffectLater || tables.readerAction.test(item.title) ? 20 : item.documentType === "Rule" ? 10 : 0,
    novelty: tables.staleNews.test(item.title) ? 0 : 15,
    fit: topic.calculators.length > 0 ? 15 : 0,
    // Half, because no demand figure is read yet.
    demand: 5,
    evidence: /\.pdf$/i.test(item.url) ? 1 : sourceById(item.sourceId).adapter === "html_list" ? 3 : 5,
  };
  return { ...parts, total: Object.values(parts).reduce((a, b) => a + b, 0) };
}

export function decide(item: Observation, context: DecisionContext): Decision {
  const { tables, nowUtc } = context;
  const key = eventKeyOf(item);
  const drop = (gate: Gate | "score", reason: string): Decision => ({ kind: "drop", gate, reason });

  let source;
  try {
    source = sourceById(item.sourceId);
  } catch {
    // Gate 1. The registry throws for an unknown name.
    return drop("source", `'${item.sourceId}' is not in the registry`);
  }
  if (source.mode === "off") return drop("source", `'${source.id}' is off`);
  if (context.decidedKeys.has(key)) return drop("new_key", `${key} already has a decision`);

  const scheduled = SCHEDULED.find((s) => key.startsWith(`${s.eventPrefix}:`));
  const age = hoursBetween(item.claimedUtc ?? item.firstSeenUtc, nowUtc);
  if (!Number.isFinite(age)) return drop("freshness", "its date cannot be read");
  if (age > freshHours(key, scheduled !== undefined)) return drop("freshness", `it is ${Math.round(age)} hours old`);

  // Tier 1 always gets a brief, so it is never scored.
  if (scheduled) return { kind: "new", lane: "A", template: scheduled.template, period: key.slice(scheduled.eventPrefix.length + 1) };
  const yearly = YEARLY.find((y) => y.match.test(item.title));
  if (yearly) return { kind: "hold", reason: "no_template", pages: [yearly.page] };
  if (LATER_ESTIMATE_RE.test(item.title)) {
    const [year, quarter] = (quarterNamed(item.title) ?? "").split("-Q");
    const page = `gdp-${["first", "second", "third", "fourth"][Number(quarter) - 1]}-quarter-${year}`;
    return context.briefSlugs.has(page) ? { kind: "update", page, reason: "a later estimate revises the first one" } : drop("topic", "it revises a release that has no page here");
  }

  const textUrl = textUrlOf(item.url);
  if (textUrl === null) return drop("lasting_text", "its text has no lasting official address");
  const topic = tables.topics.find((t) => t.match.test(item.title));
  if (!topic) return drop("topic", "it is outside household taxes, benefits, pay, borrowing, saving and prices");
  const excluded = tables.excluded.find((e) => e.match.test(item.title));
  if (excluded) return drop("excluded_class", excluded.class);
  if (tables.political.includes(source.id)) return { kind: "hold", reason: "political", pages: [] };

  const update = topic.updates.find((u) => u.match.test(item.title));
  if (update) return { kind: "update", page: update.page, reason: `the page already covers this (${topic.id})` };

  const score = scoreOf(item, topic, context);
  if (score.total < HOLD_AT) return drop("score", `it scores ${score.total}`);
  if (score.total < NEW_AT) return { kind: "hold", reason: "middling", pages: topic.calculators };
  const within = (hours: number): number =>
    context.acceptedUtc.filter((utc) => {
      const elapsed = hoursBetween(utc, nowUtc);
      return !Number.isFinite(elapsed) || elapsed < hours;
    }).length;
  if (within(24) >= DAILY_CAP || within(7 * 24) >= WEEKLY_CAP) return { kind: "hold", reason: "cap", pages: [] };
  if (context.pending >= PENDING_CAP) return { kind: "hold", reason: "queue_full", pages: [] };
  return { kind: "new", lane: "B", topic: topic.id, textUrl, calculators: topic.calculators, score };
}

// Misses.

export const SLOT_ALARM_MINUTES = 60;

export interface ExpectedRelease {
  readonly key: string;
  readonly template: string;
  readonly dueUtc: string;
}

/** What the agencies' calendars promise. Two calendars that name one release count once. */
export function expectedReleases(slots: readonly CalendarSlot[]): readonly ExpectedRelease[] {
  const found = slots.flatMap((slot): readonly ExpectedRelease[] => {
    const release = SCHEDULED.find((s) => s.slot.name.test(slot.name));
    const period = release?.slot.periodOf(slot) ?? null;
    return release && period !== null ? [{ key: `${release.eventPrefix}:${period}`, template: release.template, dueUtc: slot.dueUtc }] : [];
  });
  return [...new Map(found.map((e) => [e.key, e])).values()].sort((a, b) => (a.dueUtc < b.dueUtc ? -1 : 1));
}

/** Releases that were due at least an hour ago, within the window, and that nobody has seen. */
export const missedReleases = (expected: readonly ExpectedRelease[], seenKeys: ReadonlySet<string>, nowUtc: string, windowHours: number): readonly ExpectedRelease[] =>
  expected.filter((e) => {
    const late = hoursBetween(e.dueUtc, nowUtc);
    return late * 60 >= SLOT_ALARM_MINUTES && late <= windowHours && !seenKeys.has(e.key);
  });
