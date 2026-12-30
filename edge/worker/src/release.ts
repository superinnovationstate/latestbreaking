/**
 * Which release is live, and its files (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). The pointer is read at most every 30 seconds.
 * All files of one response come from the release that pointer named, so a reader never gets a mixed page.
 */
import { fileObject, htmlObject, isImmutableFile, parseReleasePointer, POINTER_KEY, type ReleasePointer } from "../../../packages/contracts/src/releasePointer.ts";
import type { R2ObjectBodyLike, WorkerEnv } from "./types.ts";

export const POINTER_TTL_MS = 30_000;

let cached: { readonly loadedAtMs: number; readonly pointer: ReleasePointer } | null = null;

export function clearReleaseCache(): void {
  cached = null;
}

/** Null when no release can be named. An outage keeps the last known release, because its files are still there. */
export async function loadPointer(env: WorkerEnv, nowMs: number): Promise<ReleasePointer | null> {
  if (cached && nowMs - cached.loadedAtMs < POINTER_TTL_MS) return cached.pointer;
  try {
    const object = await env.SITE_R2.get(POINTER_KEY);
    if (!object) return cached?.pointer ?? null;
    cached = { loadedAtMs: nowMs, pointer: parseReleasePointer(await object.text()) };
    return cached.pointer;
  } catch {
    return cached?.pointer ?? null;
  }
}

export const getHtml = (env: WorkerEnv, pointer: ReleasePointer, key: string): Promise<R2ObjectBodyLike | null> => env.SITE_R2.get(htmlObject(pointer.releaseId, key));
export const headHtml = (env: WorkerEnv, pointer: ReleasePointer, key: string): Promise<object | null> => env.SITE_R2.head(htmlObject(pointer.releaseId, key));

/** A page from a cache may still ask for a script of the release before. Its name holds its hash, so it is safe to serve. */
export async function getFile(env: WorkerEnv, pointer: ReleasePointer, urlPath: string): Promise<R2ObjectBodyLike | null> {
  const object = await env.SITE_R2.get(fileObject(pointer.releaseId, urlPath));
  if (object || pointer.previousReleaseId === null || !isImmutableFile(urlPath)) return object;
  return env.SITE_R2.get(fileObject(pointer.previousReleaseId, urlPath));
}
