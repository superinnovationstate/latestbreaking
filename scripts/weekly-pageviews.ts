#!/usr/bin/env node
/**
 * Posts last week's pageviews, Monday to Sunday in UTC, as one comment on one GitHub issue. The Worker counts
 * them in Cloudflare Workers Analytics Engine, which keeps data for three months, so these comments are the
 * longer record. API: developers.cloudflare.com/analytics/analytics-engine/sql-api, read 2026-12-24.
 */
import { EDGE_DEPLOYMENTS } from "../edge/worker/deployment.ts";
import { PAGEVIEW_COLUMNS } from "../edge/worker/src/logpush.ts";
import { runCli, UsageError } from "./lib/cli.ts";
import { callGitHub, findBotIssue, type GitHubTarget } from "./lib/github.ts";

export const ISSUE_TITLE = "Weekly pageviews";
const DAY_MS = 86_400_000;
const TOP_PAGES = 15;

export interface Week {
  /** Monday, and the Monday after it. */
  readonly from: string;
  readonly to: string;
}

export function lastFullWeek(now: Date): Week {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const thisMonday = today - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  return { from: day(thisMonday - 7 * DAY_MS), to: day(thisMonday) };
}

export interface PageviewRow {
  readonly path: string;
  readonly cohort: string;
  readonly country: string;
  readonly source: string;
  readonly views: number;
}

/** Cloudflare samples busy datasets, and _sample_interval says how many pageviews one stored row stands for. */
export function weekQuery(dataset: string, week: Week): string {
  const { path, cohort, country, source } = PAGEVIEW_COLUMNS;
  return [
    `SELECT ${path} AS path, ${cohort} AS cohort, ${country} AS country, ${source} AS source, SUM(_sample_interval) AS views`,
    `FROM ${dataset}`,
    `WHERE timestamp >= toDateTime('${week.from} 00:00:00') AND timestamp < toDateTime('${week.to} 00:00:00')`,
    "GROUP BY path, cohort, country, source ORDER BY views DESC LIMIT 10000 FORMAT JSON",
  ].join(" ");
}

export async function readWeek(params: { readonly accountId: string; readonly token: string; readonly dataset: string; readonly week: Week; readonly fetchFn?: typeof fetch }): Promise<readonly PageviewRow[]> {
  const response = await (params.fetchFn ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${params.accountId}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${params.token}` },
    body: weekQuery(params.dataset, params.week),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Cloudflare answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const { data } = (await response.json()) as { readonly data?: readonly Readonly<Record<keyof PageviewRow, unknown>>[] };
  if (!Array.isArray(data)) throw new Error("Cloudflare's answer holds no rows");
  // Large whole numbers arrive as text.
  return data.map((r) => {
    const views = Number(r.views);
    if (!Number.isFinite(views)) throw new Error(`Cloudflare's answer holds a count that is not a number: ${String(r.views)}`);
    return { path: String(r.path), cohort: String(r.cohort), country: String(r.country), source: String(r.source), views };
  });
}

const firstLine = (week: Week): string => `**Week of ${week.from}**`;

export function weekReport(week: Week, rows: readonly PageviewRow[]): string {
  const total = (keep: (r: PageviewRow) => boolean): number => rows.filter(keep).reduce((sum, r) => sum + r.views, 0);
  const by = (key: "path" | "source"): readonly (readonly [string, number])[] =>
    [...new Set(rows.map((r) => r[key]))].map((name) => [name, total((r) => r[key] === name)] as const).sort((a, b) => b[1] - a[1]);
  const table = (title: string, list: readonly (readonly [string, number])[]): string =>
    [`| ${title} | Pageviews |`, "| --- | ---: |", ...list.map(([name, views]) => `| \`${name}\` | ${views.toLocaleString("en-US")} |`)].join("\n");
  const cohorts = ["utility", "news", "neutral"].map((cohort) => [cohort, total((r) => r.cohort === cohort)] as const);
  return [
    firstLine(week),
    `${total(() => true).toLocaleString("en-US")} pageviews, ${total((r) => r.country === "US").toLocaleString("en-US")} of them from the United States. Bots, prefetches and repeat loads from a browser's cache are not counted.`,
    table("Section", cohorts),
    table("Page", by("path").slice(0, TOP_PAGES)),
    table("Came from", by("source")),
  ].join("\n\n");
}

/** Posts the report unless this week already has one, so a repeated run adds nothing. */
export async function postWeek(target: GitHubTarget, week: Week, report: string): Promise<"posted" | "already posted"> {
  const issue = await findBotIssue(target, ISSUE_TITLE);
  if (!issue) {
    const intro = "One comment a week with the site's pageviews. Close this issue to start a new one.";
    const created = (await callGitHub(target, "POST", "/issues", { title: ISSUE_TITLE, body: intro })) as { readonly number: number };
    await callGitHub(target, "POST", `/issues/${created.number}/comments`, { body: report });
    return "posted";
  }
  const since = `${week.to}T00:00:00Z`;
  const recent = (await callGitHub(target, "GET", `/issues/${issue.number}/comments?since=${since}&per_page=100`)) as readonly { readonly body: string }[];
  if (recent.some((c) => c.body.startsWith(firstLine(week)))) return "already posted";
  await callGitHub(target, "POST", `/issues/${issue.number}/comments`, { body: report });
  return "posted";
}

if (import.meta.main) {
  await runCli("Usage: CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_ANALYTICS_READ_TOKEN=<token> GH_TOKEN=<token> REPO=<owner/name> node scripts/weekly-pageviews.ts", async () => {
    const need = (name: string): string => {
      const value = process.env[name];
      if (!value) throw new UsageError(`${name} is not set`);
      return value;
    };
    const target = { repo: need("REPO"), token: need("GH_TOKEN") };
    const week = lastFullWeek(new Date());
    const rows = await readWeek({ accountId: need("CLOUDFLARE_ACCOUNT_ID"), token: need("CLOUDFLARE_ANALYTICS_READ_TOKEN"), dataset: EDGE_DEPLOYMENTS.production.pageviewDataset, week });
    const report = weekReport(week, rows);
    console.log(`${report}\n\n${await postWeek(target, week, report)}`);
  });
}
