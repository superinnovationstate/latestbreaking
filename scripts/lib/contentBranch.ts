/**
 * The `content` branch holds data only: briefs and takedowns as JSON (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). It shares no
 * history with main, no workflow runs from it, and both release lanes copy its files through the strict readers of
 * main's code. Commits go through GitHub's API, so a job needs no Git credentials on disk.
 */
import fs from "node:fs";
import path from "node:path";
import { parseTakedowns, type Takedown } from "../../packages/compiler/src/takedowns.ts";
import { briefProblems } from "../../packages/newsroom/src/checks.ts";
import { readBriefFile } from "../../packages/newsroom/src/claims.ts";
import { callGitHub, GitHubError, type GitHubTarget } from "./github.ts";

export const CONTENT_BRANCH = "content";
const ATTEMPTS = 5;
const BRIEF_FILE_RE = /^content\/briefs\/[a-z0-9]+(?:-[a-z0-9]+)*\.json$/;
export const TAKEDOWNS_PATH = "content/takedowns.json";
const MAX_FILES = 300;

export interface ContentFile {
  readonly path: string;
  readonly text: string;
}

const isMissing = (err: unknown): boolean => err instanceof GitHubError && err.status === 404;

async function branchHead(target: GitHubTarget): Promise<string | null> {
  try {
    return ((await callGitHub(target, "GET", `/git/ref/heads/${CONTENT_BRANCH}`)) as { readonly object: { readonly sha: string } }).object.sha;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

async function readAt(target: GitHubTarget, commit: string, file: string): Promise<string | null> {
  try {
    const { content } = (await callGitHub(target, "GET", `/contents/${file}?ref=${commit}`)) as { readonly content: string };
    return Buffer.from(content, "base64").toString("utf8");
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/**
 * Commits files on top of the branch. `change` gets a reader for the current files and may run again, because
 * another run can commit in between: GitHub then refuses the move of the branch, and this starts over from there.
 */
export async function commitContent(target: GitHubTarget, message: string, change: (read: (file: string) => Promise<string | null>) => Promise<readonly ContentFile[]>): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    const head = await branchHead(target);
    const read = async (file: string): Promise<string | null> => (head === null ? null : readAt(target, head, file));
    const files: ContentFile[] = [];
    for (const file of await change(read)) {
      if (!BRIEF_FILE_RE.test(file.path) && file.path !== TAKEDOWNS_PATH) throw new Error(`${file.path} does not belong on the ${CONTENT_BRANCH} branch`);
      if ((await read(file.path)) !== file.text) files.push(file);
    }
    if (files.length === 0) return head;
    const post = async (route: string, body: unknown): Promise<string> => ((await callGitHub(target, "POST", route, body)) as { readonly sha: string }).sha;
    const tree = await post("/git/trees", { ...(head === null ? {} : { base_tree: head }), tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.text })) });
    const commit = await post("/git/commits", { message, tree, parents: head === null ? [] : [head] });
    try {
      if (head === null) await callGitHub(target, "POST", "/git/refs", { ref: `refs/heads/${CONTENT_BRANCH}`, sha: commit });
      else await callGitHub(target, "PATCH", `/git/refs/heads/${CONTENT_BRANCH}`, { sha: commit, force: false });
      return commit;
    } catch (err) {
      // 409 or 422: the branch moved, or another run created it first.
      if (!(err instanceof GitHubError) || (err.status !== 422 && err.status !== 409) || attempt === ATTEMPTS) throw err;
    }
  }
}

export const takedownsText = (takedowns: readonly Takedown[]): string => `${JSON.stringify({ takedowns }, null, 2)}\n`;

/** The union of both lists. A takedown on either side counts, and the first record of it stays. */
export const mergeTakedowns = (a: readonly Takedown[], b: readonly Takedown[]): readonly Takedown[] => [...new Map([...b, ...a].map((t) => [t.path, t])).values()].sort((x, y) => (x.path < y.path ? -1 : 1));

/**
 * Copies the branch's briefs and takedowns over the ones in `repoRoot`. Everything else on the branch is refused, and
 * a brief goes through the same checks as one on main, so the branch can add data and nothing more.
 */
export function overlayContent(branchDir: string, repoRoot: string): { readonly briefs: readonly string[]; readonly takedowns: number } {
  const entries = fs.readdirSync(branchDir, { recursive: true, withFileTypes: true }).map((e) => ({ entry: e, name: path.relative(branchDir, path.join(e.parentPath, e.name)).replaceAll(path.sep, "/") }));
  const files = entries.filter((e) => !e.entry.isDirectory() && !/^\.git(?:\/|$)/.test(e.name));
  if (files.length > MAX_FILES + 1) throw new Error(`The ${CONTENT_BRANCH} branch holds ${files.length} files`);
  const foreign = files.find((f) => !f.entry.isFile() || (!BRIEF_FILE_RE.test(f.name) && f.name !== TAKEDOWNS_PATH));
  if (foreign) throw new Error(`${foreign.name} does not belong on the ${CONTENT_BRANCH} branch`);

  const briefs = files.filter((f) => f.name !== TAKEDOWNS_PATH);
  for (const { name } of briefs) {
    const bytes = fs.readFileSync(path.join(branchDir, name));
    const doc = readBriefFile(path.posix.basename(name), bytes);
    const [problem] = briefProblems(doc);
    if (problem) throw new Error(`${name} fails check ${problem.check} at ${problem.surface}: ${problem.detail}`);
    fs.writeFileSync(path.join(repoRoot, name), bytes);
  }
  const own = path.join(repoRoot, TAKEDOWNS_PATH);
  const theirs = path.join(branchDir, TAKEDOWNS_PATH);
  const listed = (file: string): readonly Takedown[] => parseTakedowns(JSON.parse(fs.readFileSync(file, "utf8")));
  const takedowns = fs.existsSync(theirs) ? mergeTakedowns(listed(own), listed(theirs)) : listed(own);
  fs.writeFileSync(own, takedownsText(takedowns));
  return { briefs: briefs.map((b) => path.posix.basename(b.name, ".json")), takedowns: takedowns.length };
}
