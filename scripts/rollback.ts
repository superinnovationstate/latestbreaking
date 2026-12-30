#!/usr/bin/env node
/**
 * Makes an earlier release live again (ops/runbooks/rollback.md). It moves one pointer and uploads nothing, so it
 * takes seconds and works while a build is broken. Pages that were taken down stay down.
 */
import fs from "node:fs";
import { EDGE_DEPLOYMENTS } from "../edge/worker/deployment.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { CHANGES_FILE, writeLiveManifest, type ReleaseChanges } from "./deploy-edge.ts";
import { bucketFromEnv } from "./lib/r2.ts";
import { readPointer, readRecord, rollBack } from "./lib/releases.ts";

const USAGE = `Usage: node scripts/rollback.ts --env <staging|production> [--to <release id> | --undo | --list]

Without --to it returns to the release that was live before this one. --list only names the releases.
--undo takes back the deploy that wrote dist/release-changes.json, and nothing else. A workflow runs it when the live
check fails. The manifest of the restored release replaces dist/build-manifest.json, so that the check can run again.
Needs CLOUDFLARE_ACCOUNT_ID, SITE_R2_ACCESS_KEY_ID and SITE_R2_SECRET_ACCESS_KEY.`;

await runCli(USAGE, async (args) => {
  const environment = requiredFlag(args, "--env");
  if (environment !== "staging" && environment !== "production") throw new UsageError(`Unknown environment '${environment}'`);
  const bucket = bucketFromEnv(EDGE_DEPLOYMENTS[environment].siteBucket, "SITE_R2");
  if (args.includes("--list")) {
    const live = (await readPointer(bucket))?.pointer;
    const ids = (await bucket.list("releases/")).flatMap((o) => /^releases\/([0-9a-f]{32})\/release\.json$/.exec(o.key)?.[1] ?? []);
    const records = (await Promise.all(ids.map((id) => readRecord(bucket, id)))).filter((r) => r !== null);
    for (const r of records.toSorted((a, b) => (a.createdAtUtc < b.createdAtUtc ? 1 : -1))) {
      const mark = r.releaseId === live?.releaseId ? "  live" : r.releaseId === live?.previousReleaseId ? "  previous" : "";
      console.log(`${r.releaseId}  ${r.createdAtUtc}  ${r.commit ?? "no commit"}${mark}`);
    }
    return;
  }
  const to = flagValue(args, "--to");
  let target: { readonly to?: string; readonly from?: string } = to === undefined ? {} : { to };
  if (args.includes("--undo")) {
    const { releaseId, replaced } = JSON.parse(fs.readFileSync(CHANGES_FILE, "utf8")) as ReleaseChanges;
    if (replaced === null) throw new Error("That deploy replaced no release, so there is nothing to undo");
    target = { from: releaseId, to: replaced };
  }
  const { pointer, manifest } = await rollBack(bucket, new Date().toISOString().replace(/\.\d+Z$/, "Z"), target);
  writeLiveManifest(manifest, pointer);
  console.log(`Release ${pointer.releaseId} is live again. Check it with scripts/verify-t53-live.ts`);
});
