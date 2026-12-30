#!/usr/bin/env node
/**
 * Compares the live protection of `main`, and the branches each environment accepts, with ops/branch-protection.json
 * (AGT-02 / T-62).
 * Runs weekly and before every deploy. A setting the API does not return counts as drift.
 * `--apply` first writes the committed settings to GitHub. It is for setting up the repository.
 */
import fs from "node:fs";
import { runCli, UsageError } from "./lib/cli.ts";

type Json = Readonly<Record<string, unknown>>;

const asObject = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
/** The API wraps most switches as { enabled: boolean }. */
const switchValue = (value: unknown): unknown => asObject(value)["enabled"];

const SWITCHES = [
  "enforce_admins",
  "required_linear_history",
  "allow_force_pushes",
  "allow_deletions",
  "block_creations",
  "required_conversation_resolution",
  "lock_branch",
] as const;
const REVIEW_SETTINGS = [
  "dismiss_stale_reviews",
  "require_code_owner_reviews",
  "required_approving_review_count",
  "require_last_push_approval",
] as const;

export function findProtectionDrift(expected: Json, live: Json): readonly string[] {
  const drift: string[] = [];
  const compare = (name: string, want: unknown, got: unknown): void => {
    if (want !== got) drift.push(`${name}: expected ${JSON.stringify(want)}, live ${JSON.stringify(got) ?? "missing"}`);
  };
  for (const name of SWITCHES) compare(name, expected[name], switchValue(live[name]));

  const wantReviews = asObject(expected["required_pull_request_reviews"]);
  const gotReviews = asObject(live["required_pull_request_reviews"]);
  for (const name of REVIEW_SETTINGS) compare(name, wantReviews[name], gotReviews[name]);
  for (const [kind, who] of Object.entries(asObject(gotReviews["bypass_pull_request_allowances"]))) {
    if (Array.isArray(who) && who.length > 0) drift.push(`${who.length} ${kind} may bypass pull requests`);
  }

  const wantChecks = asObject(expected["required_status_checks"]);
  const gotChecks = asObject(live["required_status_checks"]);
  compare("strict status checks", wantChecks["strict"], gotChecks["strict"]);
  const contexts = Array.isArray(gotChecks["contexts"]) ? gotChecks["contexts"] : [];
  for (const name of (wantChecks["contexts"] ?? []) as readonly string[]) {
    if (!contexts.includes(name)) drift.push(`status check '${name}' is not required`);
  }
  return drift;
}

/** GitHub's update call takes the committed settings, without the comment and with no bypass list. */
export function protectionUpdate(expected: Json): Json {
  const { $comment: _comment, branch: _branch, environments: _environments, required_pull_request_reviews, ...settings } = expected;
  const { bypass_pull_request_allowances: _nobody, ...reviews } = asObject(required_pull_request_reviews);
  return { ...settings, required_pull_request_reviews: reviews };
}

export interface ExpectedEnvironment {
  readonly name: string;
  readonly branches: readonly string[];
  readonly needs_reviewer: boolean;
}

/** `live` is GitHub's answer for the environment, and `policies` the list of branches it accepts. Null when it does not exist. */
export function findEnvironmentDrift(expected: ExpectedEnvironment, live: Json | null, policies: Json | null): readonly string[] {
  const at = `environment '${expected.name}'`;
  if (live === null) return [`${at} does not exist`];
  const policy = asObject(live["deployment_branch_policy"]);
  if (policy["custom_branch_policies"] !== true || policy["protected_branches"] !== false) return [`${at} is not limited to named branches`];
  const listed = asObject(policies)["branch_policies"];
  const names = Array.isArray(listed) ? listed.map((p) => `${String(asObject(p)["type"] ?? "branch")}:${String(asObject(p)["name"])}`).sort() : [];
  const want = expected.branches.map((b) => `branch:${b}`).sort();
  const rules = Array.isArray(live["protection_rules"]) ? live["protection_rules"].map((r) => asObject(r)["type"]) : [];
  return [
    ...(names.join() === want.join() ? [] : [`${at} accepts ${names.join(", ") || "nothing"}, expected ${want.join(", ")}`]),
    ...(expected.needs_reviewer && !rules.includes("required_reviewers") ? [`${at} has no reviewer`] : []),
  ];
}

if (import.meta.main) {
  await runCli("Usage: GH_TOKEN=<token> REPO=<owner/name> node scripts/check-branch-protection.ts [--apply]", async (args) => {
    const token = process.env["GH_TOKEN"];
    const repo = process.env["REPO"];
    if (!token || !repo) throw new UsageError("GH_TOKEN and REPO must be set");
    const expected = JSON.parse(fs.readFileSync("ops/branch-protection.json", "utf8")) as Json & { readonly environments: readonly ExpectedEnvironment[] };
    const ask = (route: string, init: RequestInit = {}): Promise<Response> =>
      fetch(`https://api.github.com/repos/${repo}${route}`, {
        ...init,
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
    const request = (init?: RequestInit): Promise<Response> => ask("/branches/main/protection", init);
    const read = async (route: string): Promise<Json | null> => {
      const res = await ask(route);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} for ${route}`);
      return asObject(await res.json());
    };
    const readEnvironment = async (name: string) => [await read(`/environments/${name}`), await read(`/environments/${name}/deployment-branch-policies`)] as const;
    if (args.includes("--apply")) {
      for (const environment of expected.environments) {
        // GitHub drops the reviewers that this call leaves out, so an environment that is right is left alone.
        if (findEnvironmentDrift({ ...environment, needs_reviewer: false }, ...(await readEnvironment(environment.name))).length === 0) continue;
        const { name } = environment;
        const made = await ask(`/environments/${name}`, { method: "PUT", body: JSON.stringify({ deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }) });
        if (!made.ok) throw new Error(`GitHub answered HTTP ${made.status} to the environment ${name}: ${await made.text()}`);
        for (const branch of environment.branches) {
          const limited = await ask(`/environments/${name}/deployment-branch-policies`, { method: "POST", body: JSON.stringify({ name: branch, type: "branch" }) });
          // 303: the branch is listed already.
          if (!limited.ok && limited.status !== 303) throw new Error(`GitHub answered HTTP ${limited.status} to the branch limit of ${name}`);
        }
      }
      const applied = await request({ method: "PUT", body: JSON.stringify(protectionUpdate(expected)) });
      if (!applied.ok) throw new Error(`GitHub answered HTTP ${applied.status} to the new branch protection: ${await applied.text()}`);
    }
    const res = await request();
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} for the branch protection of main`);
    const drift = [...findProtectionDrift(expected, asObject(await res.json()))];
    for (const environment of expected.environments) drift.push(...findEnvironmentDrift(environment, ...(await readEnvironment(environment.name))));
    if (drift.length > 0) throw new Error(`The protection of the repository drifted:\n  - ${drift.join("\n  - ")}`);
    console.log("Branch protection and environments match ops/branch-protection.json");
  });
}
