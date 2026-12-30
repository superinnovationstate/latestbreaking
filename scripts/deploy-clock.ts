#!/usr/bin/env node
/**
 * Deploys the newsroom clock (edge/clock) and creates the newsroom's private bucket. The clock has no
 * route. It reads the owner's switches from that bucket, and its only secret is the token that starts workflows.
 * developers.cloudflare.com/api/resources/workers/subresources/scripts, read 2026-12-24.
 */
import fs from "node:fs";
import { CLOCK, NEWSROOM_BUCKET, WORKER_COMPATIBILITY_DATE } from "../edge/worker/deployment.ts";
import { runCli, UsageError } from "./lib/cli.ts";
import { cloudflareApi, CloudflareError, type CloudflareAccess } from "./lib/cloudflare.ts";

export async function deployClock(params: { readonly access: CloudflareAccess; readonly repo: string; readonly dispatchToken: string; readonly code: Buffer<ArrayBuffer> }): Promise<void> {
  const call = cloudflareApi(params.access);
  try {
    await call("GET", `/r2/buckets/${NEWSROOM_BUCKET}`);
  } catch (err) {
    if (!(err instanceof CloudflareError) || err.status !== 404) throw err;
    await call("POST", "/r2/buckets", { json: { name: NEWSROOM_BUCKET } });
  }
  const form = new FormData();
  const metadata = {
    main_module: "index.js",
    compatibility_date: WORKER_COMPATIBILITY_DATE,
    bindings: [
      { type: "plain_text", name: "REPO", text: params.repo },
      { type: "r2_bucket", name: "NEWSROOM_R2", bucket_name: NEWSROOM_BUCKET },
      { type: "secret_text", name: "DISPATCH_TOKEN", text: params.dispatchToken },
    ],
  };
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.set("index.js", new Blob([params.code], { type: "application/javascript+module" }), "index.js");
  await call("PUT", `/workers/scripts/${CLOCK.scriptName}`, form);
  // The schedule comes last, so it never points at a script without its token.
  await call("PUT", `/workers/scripts/${CLOCK.scriptName}/schedules`, { json: [{ cron: CLOCK.cron }] });
}

const USAGE = `Usage: node scripts/deploy-clock.ts

Needs the Worker build, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DEPLOY_API_TOKEN and REPO. Without NEWSROOM_DISPATCH_TOKEN it
does nothing, and the backup clock in newsroom-sense.yml runs alone.`;

if (import.meta.main) {
  await runCli(USAGE, async () => {
    const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_DEPLOY_API_TOKEN: apiToken, NEWSROOM_DISPATCH_TOKEN: dispatchToken, REPO: repo } = process.env;
    if (!dispatchToken) return void console.log("NEWSROOM_DISPATCH_TOKEN is not set, so the clock was not deployed");
    if (!accountId || !/^[0-9a-f]{32}$/.test(accountId) || !apiToken) throw new UsageError("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_DEPLOY_API_TOKEN must be set");
    if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new UsageError("REPO must be owner/name");
    await deployClock({ access: { accountId, apiToken }, repo, dispatchToken, code: fs.readFileSync("dist/worker/clock.js") });
    console.log(`Deployed ${CLOCK.scriptName}, which runs at ${CLOCK.cron}`);
  });
}
