#!/usr/bin/env node
/**
 * Tells the WebSub hub which feeds a release changed, so that subscribed readers get them at once. Each feed names the
 * same hub (packages/compiler/src/siteArtifacts.ts). How to notify it: pubsubhubbub.appspot.com, read 2026-12-25.
 */
import fs from "node:fs";
import { cohortForPath } from "../packages/contracts/src/cohortPath.ts";
import { FEED_PATHS, WEBSUB_HUB } from "../packages/contracts/src/types.ts";
import { CHANGES_FILE, type ReleaseChanges } from "./deploy-edge.ts";
import { runCli } from "./lib/cli.ts";

/** A feed lists the pages of one cohort, so it changes with them and with nothing else. */
export function changedFeeds(changes: ReleaseChanges): readonly string[] {
  const cohorts = new Set([...changes.added, ...changes.changed, ...changes.removed].map(cohortForPath));
  return [...(cohorts.has("news") ? [FEED_PATHS.news] : []), ...(cohorts.has("utility") ? [FEED_PATHS.tools] : [])];
}

export async function notifyHub(params: { readonly canonicalOrigin: string; readonly feeds: readonly string[]; readonly fetchFn?: typeof fetch }): Promise<void> {
  const originUrl = new URL(params.canonicalOrigin);
  if (originUrl.protocol !== "https:" || originUrl.username !== "" || originUrl.password !== "") {
    throw new Error(`WebSub canonicalOrigin must use https: without credentials, got: ${params.canonicalOrigin}`);
  }
  const origin = originUrl.origin;
  const allowedFeeds = new Set<string>(Object.values(FEED_PATHS));
  for (const feed of params.feeds) {
    if (!feed.startsWith("/") || !allowedFeeds.has(feed)) {
      throw new Error(`WebSub feed path is not an allowed cohort feed: ${feed}`);
    }
    const resolved = new URL(feed, origin);
    if (resolved.origin !== origin) {
      throw new Error(`WebSub feed URL escaped canonical origin: ${resolved.href}`);
    }
    const response = await (params.fetchFn ?? fetch)(WEBSUB_HUB, {
      method: "POST",
      body: new URLSearchParams({ "hub.mode": "publish", "hub.url": `${origin}${resolved.pathname}` }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`The WebSub hub answered HTTP ${response.status} for ${feed}`);
  }
}

if (import.meta.main) {
  await runCli("Usage: node scripts/ping-websub.ts, after a production deploy", async () => {
    const feeds = changedFeeds(JSON.parse(fs.readFileSync(CHANGES_FILE, "utf8")) as ReleaseChanges);
    await notifyHub({ canonicalOrigin: "https://latestbreaking.com", feeds });
    console.log(feeds.length === 0 ? "No feed changed, so there is nothing to announce" : `Announced ${feeds.join(" and ")}`);
  });
}
