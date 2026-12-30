#!/usr/bin/env node
/**
 * Finds the workflow run that made the live release, so that a job can download its build manifest. Each lane uploads
 * the manifest only after its live check has passed. Artifacts of pull requests are ignored: anybody can upload one
 * under this name from a fork whose branch is called main.
 */
import fs from "node:fs";
import { requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { callGitHub, type GitHubTarget } from "./lib/github.ts";

interface Artifact {
  readonly expired: boolean;
  readonly created_at: string;
  readonly workflow_run: { readonly id: number; readonly head_branch: string; readonly repository_id: number; readonly head_repository_id: number } | null;
}

export async function liveReleaseRun(target: GitHubTarget, environment: string): Promise<number | null> {
  const { artifacts } = (await callGitHub(target, "GET", `/actions/artifacts?name=deployed-manifest-${environment}&per_page=100`)) as { readonly artifacts: readonly Artifact[] };
  const own = artifacts.filter((a) => !a.expired && a.workflow_run?.head_branch === "main" && a.workflow_run.head_repository_id === a.workflow_run.repository_id);
  return own.toSorted((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]?.workflow_run?.id ?? null;
}

const USAGE = `Usage: GH_TOKEN=<token> REPO=<owner/name> node scripts/live-release.ts --env <staging|production> [--optional]

Writes run_id=<id> to GITHUB_OUTPUT. With --optional, an environment that was never deployed gives an empty run_id.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const [token, repo, output] = [process.env["GH_TOKEN"], process.env["REPO"], process.env["GITHUB_OUTPUT"]];
    if (!token || !repo || !output) throw new UsageError("GH_TOKEN, REPO and GITHUB_OUTPUT must be set");
    const environment = requiredFlag(args, "--env");
    const run = await liveReleaseRun({ repo, token }, environment);
    if (run === null && !args.includes("--optional")) throw new Error(`No release of ${environment} has passed its live check, or its manifest has expired. Run deploy-edge.yml`);
    fs.appendFileSync(output, `run_id=${run ?? ""}\n`);
    console.log(run === null ? `Nothing is live on ${environment} yet` : `The live release came from run ${run}`);
  });
}
