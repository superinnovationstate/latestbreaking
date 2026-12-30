#!/usr/bin/env node
/**
 * IndexNow Search Indexing Ping CLI (Master Plan Step 3.2)
 *
 * Submits the pages a release added, changed or removed (dist/release-changes.json, written by the deploy) to `https://api.indexnow.org/indexnow` with:
 *   - Strict canonical origin validation (rejects foreign hosts / non-HTTPS)
 *   - Protocol-compliant batch cap (<= 10,000 URLs per submission)
 *   - Injectable `fetchFn` for hermetic offline testing
 */
import fs from "node:fs";
import { INDEXNOW_KEY_RE } from "../packages/contracts/src/types.ts";
import { CHANGES_FILE, type ReleaseChanges } from "./deploy-edge.ts";
import { runCli, UsageError } from "./lib/cli.ts";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_MAX_URLS_PER_BATCH = 10_000;

export interface IndexNowPayload {
  readonly host: string;
  readonly key: string;
  readonly keyLocation: string;
  readonly urlList: readonly string[];
}

export function buildIndexNowPayload(params: {
  readonly canonicalOrigin: string;
  readonly indexNowKey: string;
  readonly urlPaths: readonly string[];
}): IndexNowPayload {
  const originUrl = new URL(params.canonicalOrigin);
  if (originUrl.protocol !== "https:" || originUrl.username !== "" || originUrl.password !== "") {
    throw new Error(`IndexNow canonicalOrigin must use https: without credentials, got: ${params.canonicalOrigin}`);
  }
  if (!INDEXNOW_KEY_RE.test(params.indexNowKey)) {
    throw new Error("IndexNow key must be 8-128 alphanumeric/hyphen characters");
  }
  if (params.urlPaths.length === 0) {
    throw new Error("IndexNow urlPaths must not be empty");
  }
  if (params.urlPaths.length > INDEXNOW_MAX_URLS_PER_BATCH) {
    throw new Error(`IndexNow batch exceeds ${INDEXNOW_MAX_URLS_PER_BATCH} URL limit`);
  }

  const origin = originUrl.origin;
  const deduped = new Set<string>();
  for (const p of params.urlPaths) {
    if (!p.startsWith("/")) {
      throw new Error(`IndexNow urlPath must be root-relative (start with '/'), got: ${p}`);
    }
    const resolved = new URL(p, origin);
    if (resolved.origin !== origin) {
      throw new Error(`IndexNow URL escaped canonical origin: ${resolved.href}`);
    }
    deduped.add(`${origin}${resolved.pathname}`);
  }

  return {
    host: originUrl.hostname,
    key: params.indexNowKey,
    keyLocation: `${origin}/${params.indexNowKey}.txt`,
    urlList: [...deduped],
  };
}

export async function submitIndexNow(params: {
  readonly payload: IndexNowPayload;
  readonly endpoint?: string;
  readonly fetchFn?: typeof fetch;
}): Promise<{ readonly ok: boolean; readonly status: number; readonly submittedCount: number }> {
  const endpoint = params.endpoint ?? INDEXNOW_ENDPOINT;
  if (new URL(endpoint).protocol !== "https:") {
    throw new Error(`IndexNow endpoint must use https:, got: ${endpoint}`);
  }
  const doFetch = params.fetchFn ?? fetch;
  const res = await doFetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(params.payload),
    signal: AbortSignal.timeout(15_000),
  });
  // IndexNow returns 200 OK or 202 Accepted on success
  return {
    ok: res.status === 200 || res.status === 202,
    status: res.status,
    submittedCount: params.payload.urlList.length,
  };
}

/** A removed page is submitted too: the next visit then finds the 410. */
export const changedPaths = (changes: ReleaseChanges): readonly string[] => [...changes.added, ...changes.changed, ...changes.removed];

const USAGE = `Usage: INDEXNOW_API_KEY=<key> node scripts/ping-indexnow.ts

The build writes the matching /<key>.txt file when INDEXNOW_API_KEY is set for pnpm run build:site.`;

if (import.meta.main) {
  await runCli(USAGE, async () => {
    const indexNowKey = process.env["INDEXNOW_API_KEY"];
    if (!indexNowKey) throw new UsageError("INDEXNOW_API_KEY is not set");
    const canonicalOrigin = process.env["CANONICAL_ORIGIN"] ?? "https://latestbreaking.com";
    const urlPaths = changedPaths(JSON.parse(fs.readFileSync(CHANGES_FILE, "utf8")) as ReleaseChanges);
    if (urlPaths.length === 0) return void console.log("No page changed, so there is nothing to submit");
    const payload = buildIndexNowPayload({ canonicalOrigin, indexNowKey, urlPaths });
    // IndexNow answers 202 before it has fetched the key, so a missing key file would go unnoticed.
    const keyFile = await fetch(payload.keyLocation, { signal: AbortSignal.timeout(15_000) });
    if (!keyFile.ok || (await keyFile.text()).trim() !== indexNowKey) throw new Error(`${payload.keyLocation} does not serve the key`);
    const result = await submitIndexNow({ payload });
    if (!result.ok) throw new Error(`IndexNow answered HTTP ${result.status}`);
    console.log(`IndexNow accepted ${result.submittedCount} URLs (HTTP ${result.status})`);
  });
}
