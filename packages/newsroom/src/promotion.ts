/**
 * Nothing goes live before it has worked in shadow (SPEC_AMENDMENT_2026-12-24-NEWSROOM D2). A shadow run writes one
 * record for each release it handled. A template needs three clean ones in a row at its present version, and Lane B
 * needs sixty. A replay of an old release never counts, because only a run on a live event writes a record.
 */
import type { NewsroomMode } from "./control.ts";
import { createJson, readJson, safeKey, type ObjectStore } from "./ledger.ts";

export const CLEAN_RUNS = { A: 3, B: 60 } as const;

export interface ShadowRecord {
  readonly eventKey: string;
  readonly atUtc: string;
  readonly clean: boolean;
  /** Why it was not clean. */
  readonly detail: string;
}

/** What has to earn its promotion: "bls-cpi@1", or "lane-b@<hash of the prompts and models>". */
export type Track = `${string}@${string}`;
const prefix = (track: Track): string => `shadow/${safeKey(track)}/`;

/** An event can have both records: a person may find an error in a run that looked clean. */
export const recordShadow = (store: ObjectStore, track: Track, record: ShadowRecord): Promise<boolean> => createJson(store, `${prefix(track)}${safeKey(record.eventKey)}-${record.clean ? "clean" : "failed"}.json`, record);

/** Clean runs since the last failure. */
export async function cleanStreak(store: ObjectStore, track: Track): Promise<number> {
  const records = await Promise.all((await store.list(prefix(track))).map(async (key) => (await readJson(store, key)) as ShadowRecord));
  const newestFirst = records.toSorted((a, b) => (a.atUtc !== b.atUtc ? (a.atUtc < b.atUtc ? 1 : -1) : Number(a.clean) - Number(b.clean)));
  const failure = newestFirst.findIndex((r) => !r.clean);
  return failure < 0 ? newestFirst.length : failure;
}

export async function mayPublish(store: ObjectStore, lane: keyof typeof CLEAN_RUNS, track: Track, mode: NewsroomMode): Promise<{ readonly allowed: boolean; readonly reason: string }> {
  if (mode !== "live") return { allowed: false, reason: `the newsroom is in ${mode} mode` };
  const streak = await cleanStreak(store, track);
  return { allowed: streak >= CLEAN_RUNS[lane], reason: `${track} has ${streak} clean shadow runs, and needs ${CLEAN_RUNS[lane]}` };
}
