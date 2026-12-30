/** The scheduled jobs and the release workflow: what they report, what they count, and what each option can skip. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import type { GitHubTarget } from "../../scripts/lib/github.ts";
import { quoteOutput } from "../../scripts/lib/github.ts";
import { ISSUES, keepSchedulesOn, reportCheck, scheduledWorkflows } from "../../scripts/source-watch-issue.ts";
import { ISSUE_TITLE as WEEKLY_TITLE, lastFullWeek, postWeek, readWeek, weekQuery, weekReport, type PageviewRow } from "../../scripts/weekly-pageviews.ts";

const WORKFLOWS = ".github/workflows";
const workflow = (name: string): string => fs.readFileSync(`${WORKFLOWS}/${name}`, "utf8");
/** The text of each step, by name. */
const stepsOf = (yaml: string): ReadonlyMap<string, string> => new Map(yaml.split(/\n(?=      - name: )/).slice(1).map((step) => [/name: (.*)/.exec(step)![1]!, step.split(/\n(?=  [a-z-]+:\n)/)[0]!] as const));

interface Issue {
  number: number;
  title: string;
  body: string;
  state: string;
  user: string;
  comments: string[];
}

/** Enough of GitHub to hold issues, comments and workflow switches. */
class FakeGitHub {
  readonly issues: Issue[] = [];
  readonly enabled: string[] = [];
  readonly writes: string[] = [];
  readonly target: GitHubTarget = { repo: "owner/site", token: "t", fetchFn: (url, init) => this.answer(new URL(String(url)), init ?? {}) };

  private async answer(url: URL, init: RequestInit): Promise<Response> {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer t");
    const method = init.method ?? "GET";
    const route = url.pathname.replace("/repos/owner/site", "");
    const body = init.body === undefined ? {} : (JSON.parse(String(init.body)) as Record<string, string>);
    if (method !== "GET") this.writes.push(`${method} ${route}`);
    const enable = /^\/actions\/workflows\/([^/]+)\/enable$/.exec(route);
    if (enable) {
      this.enabled.push(enable[1]!);
      return new Response(null, { status: 204 });
    }
    if (route === "/issues" && method === "GET") {
      const creator = url.searchParams.get("creator");
      return Response.json(this.issues.filter((i) => i.state === url.searchParams.get("state") && i.user === creator));
    }
    if (route === "/issues") {
      this.issues.push({ number: this.issues.length + 1, title: body["title"]!, body: body["body"]!, state: "open", user: "github-actions[bot]", comments: [] });
      return Response.json(this.issues.at(-1), { status: 201 });
    }
    const [, number, comments] = /^\/issues\/(\d+)(\/comments)?$/.exec(route) ?? [];
    const issue = this.issues.find((i) => i.number === Number(number));
    if (!issue) return new Response("not found", { status: 404 });
    if (comments && method === "GET") return Response.json(issue.comments.map((text) => ({ body: text })));
    if (comments) issue.comments.push(body["body"]!);
    else Object.assign(issue, body);
    return Response.json(issue);
  }
}

describe("daily source check", () => {
  it("keeps one issue: opens it, rewrites it only when the problems change, and closes it", async () => {
    const github = new FakeGitHub();
    github.issues.push({ number: 1, title: ISSUES.sources.title, body: "a person's own note", state: "open", user: "someone", comments: [] });
    const report = (passed: boolean, output: string) => reportCheck(github.target, { check: "sources", passed, output, runUrl: "https://run" });
    assert.equal(await report(true, "fine"), "nothing to report");
    assert.deepEqual(github.writes, []);
    assert.equal(await report(false, "2 problems"), "opened");
    assert.equal(await report(false, "2 problems"), "unchanged");
    assert.equal(await report(false, "3 problems"), "updated");
    const issue = github.issues[1]!;
    assert.ok(issue.body.includes("3 problems") && !issue.body.includes("2 problems"));
    assert.equal(await report(true, "fine"), "closed");
    assert.deepEqual([issue.state, issue.comments], ["closed", ["Every source matches again: https://run"]]);
    assert.equal(await report(false, "again"), "opened");
    assert.equal(github.issues.length, 3);
    assert.equal(github.issues[0]!.body, "a person's own note", "a person's issue is left alone");
    assert.equal(await reportCheck(github.target, { check: "live", passed: false, output: "x", runUrl: "" }), "opened", "the live check has an issue of its own");
    assert.deepEqual(github.issues.slice(2).map((i) => i.title), [ISSUES.sources.title, ISSUES.live.title]);
  });

  it("keeps the report from reaching outside its box, and inside GitHub's limit", () => {
    const quoted = quoteOutput("a\n```\n@someone # title\n```");
    assert.equal(quoted.match(/```/g)!.length, 2);
    assert.ok(quoteOutput("x".repeat(200_000)).length < 65_536);
  });

  it("asks GitHub to keep every scheduled workflow on, and no other", async () => {
    const github = new FakeGitHub();
    const scheduled = scheduledWorkflows(WORKFLOWS);
    assert.deepEqual([...scheduled].sort(), ["drift-check.yml", "newsroom-draft.yml", "newsroom-sense.yml", "newsroom-status.yml", "source-watch.yml", "t53-prod-monitor.yml", "weekly-pageviews.yml"]);
    await keepSchedulesOn(github.target, scheduled);
    assert.deepEqual(github.enabled, scheduled);
    const yaml = workflow("source-watch.yml");
    assert.match(yaml, /permissions:\n      contents: read\n      issues: write\n      actions: write/);
    const steps = stepsOf(yaml);
    assert.ok(!steps.get("Compare the site with the official sources")!.includes("github.token"), "the step that reads outside pages has no token");
    assert.match(steps.get("Compare the site with the official sources")!, /set -o pipefail/, "a failure is not hidden by tee");
    assert.match(steps.get("Open, update or close the one issue, and keep the schedules on")!, /if: \$\{\{ !cancelled\(\) && steps\.check\.outcome != 'skipped' \}\}/);
  });
});

describe("weekly pageviews", () => {
  const week = { from: "2026-12-21", to: "2026-12-28" };
  const rows: readonly PageviewRow[] = [
    { path: "/tools/a", cohort: "utility", country: "US", source: "search", views: 1_200 },
    { path: "/tools/a", cohort: "utility", country: "NON_US", source: "none_direct", views: 30 },
    { path: "/", cohort: "neutral", country: "US", source: "search", views: 5 },
  ];

  it("covers the last whole week, Monday to Sunday in UTC", () => {
    for (const now of ["2026-12-28T00:00:00Z", "2026-12-28T07:00:00Z", "2027-01-03T23:59:59Z"]) assert.deepEqual(lastFullWeek(new Date(now)), week, now);
    assert.deepEqual(lastFullWeek(new Date("2027-01-04T07:00:00Z")), { from: "2026-12-28", to: "2027-01-04" });
  });

  it("weighs sampled rows, and reads the answer's counts, which arrive as text", async () => {
    let sent = "";
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://api.cloudflare.com/client/v4/accounts/acc/analytics_engine/sql");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer cf");
      sent = String(init?.body);
      return Response.json({ meta: [], data: [{ path: "/", cohort: "neutral", country: "US", source: "search", views: "42" }], rows: 1 });
    }) as typeof fetch;
    const params = { accountId: "acc", token: "cf", dataset: "lb_pageviews", week, fetchFn };
    assert.deepEqual(await readWeek(params), [{ path: "/", cohort: "neutral", country: "US", source: "search", views: 42 }]);
    assert.equal(sent, weekQuery("lb_pageviews", week));
    assert.match(sent, /SUM\(_sample_interval\) AS views FROM lb_pageviews WHERE timestamp >= toDateTime\('2026-12-21 00:00:00'\) AND timestamp < toDateTime\('2026-12-28 00:00:00'\)/);
    await assert.rejects(() => readWeek({ ...params, fetchFn: async () => new Response("no", { status: 403 }) }), /HTTP 403/);
    await assert.rejects(() => readWeek({ ...params, fetchFn: async () => Response.json({ errors: ["x"] }) }), /no rows/);
    await assert.rejects(() => readWeek({ ...params, fetchFn: async () => Response.json({ data: [{ views: "many" }] }) }), /not a number/);
  });

  it("adds the counts up by section, page and origin", () => {
    const report = weekReport(week, rows);
    assert.match(report, /^\*\*Week of 2026-12-21\*\*\n\n1,235 pageviews, 1,205 of them from the United States/);
    for (const line of ["| `utility` | 1,230 |", "| `news` | 0 |", "| `/tools/a` | 1,230 |", "| `search` | 1,205 |", "| `none_direct` | 30 |"]) assert.ok(report.includes(line), line);
    assert.match(weekReport(week, []), /0 pageviews/);
  });

  it("posts each week once, on one issue", async () => {
    const github = new FakeGitHub();
    assert.equal(await postWeek(github.target, week, weekReport(week, rows)), "posted");
    assert.equal(await postWeek(github.target, week, weekReport(week, rows)), "already posted");
    const next = { from: week.to, to: "2027-01-04" };
    assert.equal(await postWeek(github.target, next, weekReport(next, [])), "posted");
    assert.deepEqual(github.issues.map((i) => [i.title, i.comments.length]), [[WEEKLY_TITLE, 2]]);
  });
});

describe("release and check workflows", () => {
  it("check the sources of what a release changes, and hold nothing up for the rest", () => {
    const steps = stepsOf(workflow("deploy-edge.yml"));
    const check = steps.get("Compare the changed text with the official sources (SPEC_AMENDMENT_2026-12-23 B2)")!;
    assert.match(check, /if \[ ! -f "\$live" \]; then\n {12}pnpm run check:evidence\n/, "the first release checks everything");
    assert.match(check, /check-evidence\.ts --changed-since "\$commit" --live "\$live"/);
    const names = [...steps.keys()];
    assert.ok(names.indexOf("Build and run every check") < names.indexOf("Compare the changed text with the official sources (SPEC_AMENDMENT_2026-12-23 B2)"), "it compares pages that are built");
    assert.match(stepsOf(workflow("release-content.yml")).get("Compare the changed briefs with the official sources")!, /check-evidence\.ts --live/);
    for (const name of ["deploy-edge.yml", "release-content.yml"]) assert.ok(!/continue-on-error/.test(workflow(name)), name);
    // Every step of the code lane with a condition of its own.
    assert.deepEqual([...steps].filter(([, text]) => /^        if:/m.test(text)).map(([name]) => name), [
      "Refuse to release anything but main (SUP-04)",
      "Download its manifest",
      "Audit Cloudflare zone transforms (EDGE-03)",
      "Check the pageview archive (SPEC_AMENDMENT_2026-12-20 A8)",
      "Sign the edge manifest and give it to the Worker (R3.10 / SIG-10)",
      "Deploy the newsroom clock",
      "Tell search engines about the release (IndexNow)",
      "Tell feed readers about the release (WebSub)",
      "Undo the release, because its live check failed",
      "Check the restored release (T-53)",
      "Keep the manifest of the live release for the 6-hour monitor",
    ]);
  });

  it("ask for everything Step 0 needs as soon as a publisher ID exists, and for none of it before", () => {
    const steps = stepsOf(workflow("deploy-edge.yml"));
    const names = [...steps.keys()];
    const audit = steps.get("Audit Cloudflare zone transforms (EDGE-03)")!;
    assert.match(audit, /REQUIRE_GOOGLE_CRAWLER_WAF_SKIP: \$\{\{ vars\.ADSENSE_PUBLISHER_ID != '' \}\}/);
    assert.match(audit, /if: \$\{\{ inputs\.target_env == 'production' \}\}/, "the transforms are checked for every production release");
    const deploy = names.indexOf("Deploy to Cloudflare (SPEC_AMENDMENT_2026-12-23 B8)");
    for (const [name, script] of [
      ["Check the pageview archive (SPEC_AMENDMENT_2026-12-20 A8)", "pageview-archive.ts\n"],
      ["Sign the edge manifest and give it to the Worker (R3.10 / SIG-10)", "sign-edge-manifest.ts --env production\n"],
    ] as const) {
      const step = steps.get(name)!;
      assert.ok(step.includes("if: ${{ inputs.target_env == 'production' && vars.ADSENSE_PUBLISHER_ID != '' }}"), name);
      assert.ok(step.includes(`node scripts/${script}`), name);
      assert.ok(names.indexOf(name) < deploy, `${name} comes before the release goes live`);
    }
    for (const name of ["deploy-edge.yml", "release-content.yml"]) assert.match(workflow(name), /run: node scripts\/ping-websub\.ts\n/, name);
  });

  it("attest every bundle, and check that attestation before a secret is used (SUP-04 / CRIT-08)", () => {
    for (const [name, jobs] of [["deploy-edge.yml", 1], ["release-content.yml", 2]] as const) {
      const yaml = workflow(name);
      const [build, ...deploys] = yaml.split(/\n(?=    environment: )/);
      assert.match(build!, /uses: actions\/attest@[0-9a-f]{40} # v4\.\d+\.\d+\n        with:\n          subject-path: release-bundle\.tar\.gz/, name);
      assert.ok(build!.includes("id-token: write") && build!.includes("attestations: write"), name);
      assert.equal(deploys.length, jobs, name);
      for (const job of deploys) {
        const verified = job.indexOf("gh attestation verify release-bundle.tar.gz");
        assert.ok(verified > 0 && verified < job.indexOf("secrets."), `${name} uses a secret before it checked the bundle`);
        for (const flag of ["--signer-workflow", "--source-ref refs/heads/main", '--source-digest "$GITHUB_SHA"', "--deny-self-hosted-runners"]) assert.ok(job.includes(flag), `${name} ${flag}`);
        assert.ok(!job.includes("id-token: write"), `${name}: a job that deploys cannot attest`);
      }
    }
  });

  it("gives a takedown its own group, so that no waiting release or takedown can replace it", () => {
    const groups = new Map(["deploy-edge.yml", "release-content.yml", "rollback.yml", "takedown.yml"].map((name) => [name, /^concurrency:\n  group: (.*)\n  cancel-in-progress: false$/m.exec(workflow(name))?.[1]]));
    assert.equal(groups.get("takedown.yml"), "takedown-${{ inputs.path }}");
    assert.equal(new Set(groups.values()).size, 4);
    const yaml = workflow("takedown.yml");
    assert.ok(!/pnpm|check-evidence|mutants/.test(yaml), "nothing that could fail for another reason stands in its way");
    const [remove, record] = yaml.split("\n  record:\n") as [string, string];
    assert.ok(remove.includes("environment: content-production") && !remove.includes("contents: write"));
    assert.ok(record.includes("contents: write") && !record.includes("SITE_R2"), "no job can change both the site and the repository");
  });

  it("keep the content lane away from everything but R2, and stage it first", () => {
    const yaml = workflow("release-content.yml");
    assert.ok(!/CLOUDFLARE_DEPLOY_API_TOKEN|contents: write/.test(yaml));
    assert.match(yaml, /  promote:\n    name: promote\n    needs: \[stage\]/);
    assert.match(yaml, /environment: content-production/);
    assert.equal(yaml.match(/deploy-edge\.ts --env \w+ --content/g)!.length, 2);
    assert.match(stepsOf(yaml).get("Go back to the code of the live release")!, /git merge-base --is-ancestor "\$commit" origin\/main/, "only code that a person approved");
    const [build] = yaml.split("\n  stage:\n") as [string];
    assert.ok(!build.includes("secrets."), "the job that reads the branch holds no secret");
  });

  it("undo a release whose live check fails, and keep a manifest only of what is live", () => {
    for (const [name, lanes] of [["deploy-edge.yml", 1], ["release-content.yml", 2]] as const) {
      const yaml = workflow(name);
      assert.equal(yaml.split("steps.deploy.outcome == 'success' && steps.check.outcome == 'failure'").length - 1, lanes, name);
      // A ping that fails after the check leaves the release live, so its manifest is kept all the same.
      assert.equal(yaml.split("if: ${{ !cancelled() && (steps.check.outcome == 'success' || steps.recheck.outcome == 'success') }}").length - 1, lanes, name);
    }
  });

  it("compare the live site with its release without a token, and keep one issue about it", () => {
    const steps = stepsOf(workflow("t53-prod-monitor.yml"));
    const check = [...steps].find(([name]) => name.startsWith("Compare every page"))![1];
    assert.ok(!check.includes("github.token") && check.includes("set -o pipefail"));
    assert.match(steps.get("Open, update or close the one issue")!, /--check live --outcome/);
  });

  it("run every mutant exactly once across the parallel jobs, before a merge and before a release", () => {
    const parts = [...workflow("mutants.yml").matchAll(/- "((?:--sweep )?)--part (\d+)\/(\d+)"/g)].map((m) => [m[1]!.trim(), Number(m[2]), Number(m[3])] as const);
    for (const mode of ["", "--sweep"]) {
      const own = parts.filter(([m]) => m === mode);
      assert.ok(own.length > 1 && own.every(([, , of]) => of === own.length), mode);
      assert.deepEqual(own.map(([, part]) => part), own.map((_, i) => i + 1), mode);
    }
    for (const name of ["ci-stage1.yml", "deploy-edge.yml"]) {
      const yaml = workflow(name);
      assert.ok(yaml.includes("uses: ./.github/workflows/mutants.yml"), name);
      assert.ok(yaml.includes("pnpm run verify:checks"), name);
    }
    assert.match(workflow("deploy-edge.yml"), /needs: \[governance-drift, mutants, build-and-attest\]/);
    const required = workflow("ci-stage1.yml").split("\n  verify-all:\n")[1]!;
    assert.match(required, /needs: \[checks, mutants\]\n    if: \$\{\{ always\(\) \}\}/);
    assert.match(required, /\[ "\$CHECKS" = "success" \] && \[ "\$MUTANTS" = "success" \]/);
  });

  it("enforces same-PR gate-weakening ban via check-gate-pr.ts, local+remote drift checks, and --network=none release builds (C5 / F15 / F16)", () => {
    const stage0 = workflow("stage0-governance.yml");
    assert.match(stage0, /run: node scripts\/check-gate-pr\.ts/);
    const drift = workflow("drift-check.yml");
    assert.match(drift, /run: node scripts\/verify-stage0\.mjs --ci/);
    assert.match(drift, /run: node scripts\/check-branch-protection\.ts/);
    for (const name of ["deploy-edge.yml", "release-content.yml"]) {
      assert.match(workflow(name), /bash scripts\/build-offline\.sh/, name);
    }
    const offline = fs.readFileSync("scripts/build-offline.sh", "utf8");
    for (const flag of ["--network none", "--read-only", "--cap-drop ALL", "--security-opt no-new-privileges", "@sha256:"]) {
      assert.ok(offline.includes(flag), `scripts/build-offline.sh missing ${flag}`);
    }
  });
});
