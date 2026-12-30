/** The few GitHub REST calls the scheduled jobs make, with no npm package. */
export interface GitHubTarget {
  /** owner/name */
  readonly repo: string;
  readonly token: string;
  readonly fetchFn?: typeof fetch;
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(what: string, status: number, detail: string) {
    super(`${what}: GitHub answered HTTP ${status} ${detail}`);
    this.name = "GitHubError";
    this.status = status;
  }
}

export async function callGitHub(target: GitHubTarget, method: string, route: string, body?: unknown): Promise<unknown> {
  const response = await (target.fetchFn ?? fetch)(`https://api.github.com/repos/${target.repo}${route}`, {
    method,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${target.token}`, "X-GitHub-Api-Version": "2022-11-28" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new GitHubError(`${method} ${route}`, response.status, (await response.text()).slice(0, 300));
  return response.status === 204 ? null : response.json();
}

export interface OpenIssue {
  readonly number: number;
  readonly body: string;
}

/** The open issue with this title that a workflow of this repository wrote. People's issues are never touched. */
export async function findBotIssue(target: GitHubTarget, title: string): Promise<OpenIssue | null> {
  const query = `/issues?state=open&creator=${encodeURIComponent("github-actions[bot]")}&per_page=100`;
  const issues = (await callGitHub(target, "GET", query)) as readonly { readonly number: number; readonly title: string; readonly body: string | null; readonly pull_request?: unknown }[];
  const found = issues.find((i) => i.title === title && i.pull_request === undefined);
  return found ? { number: found.number, body: found.body ?? "" } : null;
}

/** GitHub's limit is 65,536 characters. */
const MAX_BODY = 60_000;

/** Machine output as an issue body: no mention reaches anybody, and nothing in it is read as formatting. */
export function quoteOutput(output: string): string {
  const plain = output.replaceAll("```", "'''").trim();
  const cut = plain.length > MAX_BODY ? `${plain.slice(0, MAX_BODY)}\n(cut here)` : plain;
  return `\`\`\`text\n${cut}\n\`\`\``;
}
