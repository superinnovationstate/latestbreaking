#!/usr/bin/env node
/**
 * Turns a scheduled check into one GitHub issue: opened when the check fails, rewritten when the problems change, and
 * closed when it passes again. The daily source check also asks GitHub to keep every scheduled workflow on, because
 * GitHub turns schedules off in a public repository after 60 days without activity.
 */
import fs from "node:fs";
import path from "node:path";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { callGitHub, findBotIssue, quoteOutput, type GitHubTarget } from "./lib/github.ts";

export const ISSUES = {
  sources: {
    title: "The official sources no longer match the site",
    intro:
      "The daily check found text on the site that its official source no longer supports, or could not read a source.\nRead the source, correct the page and its evidence, and release. This issue closes itself when the check passes.",
    fixed: "Every source matches again",
  },
  live: {
    title: "The live site differs from its last release",
    intro:
      "A page, script, feed, calendar or the sitemap does not have the bytes that were released, or could not be read. Follow `ops/runbooks/t53-mismatch.md`.\nThis issue closes itself when the check passes.",
    fixed: "The live site matches its release again",
  },
} as const;
export type WatchedCheck = keyof typeof ISSUES;

export type WatchOutcome = "opened" | "updated" | "unchanged" | "closed" | "nothing to report";

export async function reportCheck(target: GitHubTarget, params: { readonly check: WatchedCheck; readonly passed: boolean; readonly output: string; readonly runUrl: string }): Promise<WatchOutcome> {
  const { title, intro, fixed } = ISSUES[params.check];
  const issue = await findBotIssue(target, title);
  if (params.passed) {
    if (!issue) return "nothing to report";
    await callGitHub(target, "POST", `/issues/${issue.number}/comments`, { body: `${fixed}: ${params.runUrl}` });
    await callGitHub(target, "PATCH", `/issues/${issue.number}`, { state: "closed", state_reason: "completed" });
    return "closed";
  }
  const body = `${intro}\n\n${quoteOutput(params.output)}`;
  if (!issue) {
    await callGitHub(target, "POST", "/issues", { title, body });
    return "opened";
  }
  if (issue.body.replaceAll("\r\n", "\n") === body) return "unchanged";
  await callGitHub(target, "PATCH", `/issues/${issue.number}`, { body });
  return "updated";
}

/** Workflow files with a schedule. */
export function scheduledWorkflows(dir: string): readonly string[] {
  return fs.readdirSync(dir).filter((name) => name.endsWith(".yml") && /^  schedule:/m.test(fs.readFileSync(path.join(dir, name), "utf8")));
}

export async function keepSchedulesOn(target: GitHubTarget, workflows: readonly string[]): Promise<void> {
  for (const name of workflows) await callGitHub(target, "PUT", `/actions/workflows/${name}/enable`);
}

const USAGE = `Usage: GH_TOKEN=<token> REPO=<owner/name> node scripts/source-watch-issue.ts --check <sources|live> --outcome <success|failure> --report <file> [--run-url <url>]`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const [token, repo] = [process.env["GH_TOKEN"], process.env["REPO"]];
    if (!token || !repo) throw new UsageError("GH_TOKEN and REPO must be set");
    const outcome = requiredFlag(args, "--outcome");
    if (outcome !== "success" && outcome !== "failure") throw new UsageError(`--outcome is '${outcome}'`);
    const check = requiredFlag(args, "--check");
    if (check !== "sources" && check !== "live") throw new UsageError(`--check is '${check}'`);
    const output = fs.readFileSync(requiredFlag(args, "--report"), "utf8");
    const target = { repo, token };
    const done = await reportCheck(target, { check, passed: outcome === "success", output, runUrl: flagValue(args, "--run-url") ?? "" });
    console.log(`Issue: ${done}`);
    if (check !== "sources") return;
    const workflows = scheduledWorkflows(".github/workflows");
    await keepSchedulesOn(target, workflows);
    console.log(`Schedules kept on: ${workflows.join(", ")}`);
  });
}
