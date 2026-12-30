#!/usr/bin/env node
/**
 * Takes a page down in seconds, without a build and without the owner's key (ops/runbooks/takedown.md).
 *  --env      adds the page to the live release pointer. The Worker then answers 410 and cuts the page out of
 *             every list, feed and the sitemap.
 *  --record   writes it to content/takedowns.json on the `content` branch, so that the next build leaves the page out.
 * The two run in separate jobs, because one needs R2 and the other needs the repository.
 */
import { EDGE_DEPLOYMENTS } from "../edge/worker/deployment.ts";
import { parseTakedowns, type Takedown } from "../packages/compiler/src/takedowns.ts";
import type { ReleasePointer } from "../packages/contracts/src/releasePointer.ts";
import { commitContent, mergeTakedowns, TAKEDOWNS_PATH, takedownsText } from "./lib/contentBranch.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import type { GitHubTarget } from "./lib/github.ts";
import { bucketFromEnv, type Bucket } from "./lib/r2.ts";
import { readPointer, switchTo } from "./lib/releases.ts";

const ATTEMPTS = 6;

/** A deploy may switch the pointer at the same moment. The takedown then starts from the new one, so it always lands. */
export async function takeDown(bucket: Bucket, removed: Takedown): Promise<ReleasePointer> {
  for (let attempt = 1; ; attempt++) {
    const seen = await readPointer(bucket);
    if (seen === null) throw new Error("Nothing is live, so there is nothing to take down");
    if (seen.pointer.removedPaths.includes(removed.path)) return seen.pointer;
    try {
      return await switchTo(bucket, { releaseId: seen.pointer.releaseId, removedPaths: [removed.path], atUtc: removed.removedAtUtc, seen });
    } catch (err) {
      if (attempt === ATTEMPTS) throw err;
    }
  }
}

export const recordTakedown = (target: GitHubTarget, removed: Takedown): Promise<string | null> =>
  commitContent(target, `Take down ${removed.path} (${removed.case})`, async (read) => {
    const before = await read(TAKEDOWNS_PATH);
    return [{ path: TAKEDOWNS_PATH, text: takedownsText(mergeTakedowns(before === null ? [] : parseTakedowns(JSON.parse(before)), [removed])) }];
  });

const USAGE = `Usage: node scripts/takedown.ts --path </news/slug> --case <case number> (--env <staging|production> | --record)

--env needs CLOUDFLARE_ACCOUNT_ID, SITE_R2_ACCESS_KEY_ID and SITE_R2_SECRET_ACCESS_KEY. --record needs GH_TOKEN and REPO.
The case number is public. Never put a name or a reason in it.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const [removed] = parseTakedowns({ takedowns: [{ path: requiredFlag(args, "--path"), case: requiredFlag(args, "--case"), removedAtUtc: new Date().toISOString().replace(/\.\d+Z$/, "Z") }] });
    const environment = flagValue(args, "--env");
    if ((environment === undefined) !== args.includes("--record")) throw new UsageError("Give either --env or --record");
    if (environment === undefined) {
      const [token, repo] = [process.env["GH_TOKEN"], process.env["REPO"]];
      if (!token || !repo) throw new UsageError("GH_TOKEN and REPO must be set");
      console.log(`Recorded in commit ${await recordTakedown({ repo, token }, removed!)}`);
      return;
    }
    if (environment !== "staging" && environment !== "production") throw new UsageError(`Unknown environment '${environment}'`);
    const pointer = await takeDown(bucketFromEnv(EDGE_DEPLOYMENTS[environment].siteBucket, "SITE_R2"), removed!);
    console.log(`${removed!.path} answers 410 within a minute. ${pointer.removedPaths.length} pages are down on ${environment}`);
  });
}
