/** The content branch, takedowns and the search for the live release (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { changedBriefs } from "../../scripts/check-evidence.ts";
import { commitContent, mergeTakedowns, overlayContent, TAKEDOWNS_PATH } from "../../scripts/lib/contentBranch.ts";
import type { GitHubTarget } from "../../scripts/lib/github.ts";
import { readPointer, switchTo, uploadRelease } from "../../scripts/lib/releases.ts";
import { liveReleaseRun } from "../../scripts/live-release.ts";
import { recordTakedown, takeDown } from "../../scripts/takedown.ts";
import { createFakeR2 } from "../helpers/fakeR2.ts";

/** Branches, trees and commits of a repository in memory. */
function fakeRepository() {
  const objects = new Map<string, ReadonlyMap<string, string>>();
  const commits: { readonly sha: string; readonly message: string; readonly parents: readonly string[] }[] = [];
  const state = { head: null as string | null, beforeMove: async (): Promise<void> => {} };
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const route = url.pathname.replace("/repos/owner/site", "");
    const method = init?.method ?? "GET";
    const body = JSON.parse(String(init?.body ?? "{}")) as { message: string; tree: unknown; parents: string[]; sha: string; base_tree?: string };
    const missing = (): Response => new Response("{}", { status: 404 });
    if (method === "GET" && route === "/git/ref/heads/content") return state.head === null ? missing() : Response.json({ object: { sha: state.head } });
    if (method === "GET" && route.startsWith("/contents/")) {
      const text = objects.get(url.searchParams.get("ref") ?? "")?.get(route.replace("/contents/", ""));
      return text === undefined ? missing() : Response.json({ content: Buffer.from(text).toString("base64") });
    }
    if (route === "/git/trees") {
      const sha = `tree${objects.size}`;
      const files = body.tree as { path: string; content: string }[];
      objects.set(sha, new Map([...(objects.get(body.base_tree ?? "") ?? []), ...files.map((f) => [f.path, f.content] as const)]));
      return Response.json({ sha });
    }
    if (route === "/git/commits") {
      const sha = `commit${commits.length}`;
      objects.set(sha, objects.get(String(body.tree))!);
      commits.push({ sha, message: body.message, parents: body.parents });
      return Response.json({ sha });
    }
    await state.beforeMove();
    const parents = commits.find((c) => c.sha === body.sha)!.parents;
    if (method === "POST" ? state.head !== null : parents[0] !== state.head) return new Response("{}", { status: 422 });
    state.head = body.sha;
    return Response.json({});
  };
  const target: GitHubTarget = { repo: "owner/site", token: "t", fetchFn };
  return { target, state, commits, file: (name: string) => objects.get(state.head ?? "")?.get(name) };
}

const down = (slug: string, caseId = "2027-001") => ({ path: `/news/${slug}`, removedAtUtc: "2027-01-02T10:00:00Z", case: caseId });

describe("content branch", () => {
  it("starts with a commit of its own, and commits nothing when nothing changed", async () => {
    const repo = fakeRepository();
    await recordTakedown(repo.target, down("a"));
    assert.deepEqual(repo.commits, [{ sha: "commit0", message: "Take down /news/a (2027-001)", parents: [] }]);
    await recordTakedown(repo.target, down("a"));
    assert.equal(repo.commits.length, 1);
  });

  it("starts over when another run commits first, so neither change is lost", async () => {
    const repo = fakeRepository();
    await recordTakedown(repo.target, down("a"));
    let raced = false;
    repo.state.beforeMove = async () => {
      if (raced) return;
      raced = true;
      await recordTakedown(repo.target, down("b"));
    };
    await recordTakedown(repo.target, down("c"));
    const listed = JSON.parse(repo.file(TAKEDOWNS_PATH)!) as { takedowns: { path: string }[] };
    assert.deepEqual(listed.takedowns.map((t) => t.path), ["/news/a", "/news/b", "/news/c"]);
  });

  it("refuses to hold anything but briefs and takedowns", async () => {
    for (const name of ["package.json", "content/evidence.json", "content/signatures/a.sig.json", "content/briefs/../x.json", ".github/workflows/x.yml", "content/briefs/a.ts"]) {
      await assert.rejects(commitContent(fakeRepository().target, "x", async () => [{ path: name, text: "x" }]), /does not belong/, name);
    }
  });
});

describe("overlay of the content branch", () => {
  const brief = fs.readFileSync("content/briefs/cpi-november-2026.json", "utf8");
  function run(files: Readonly<Record<string, string>>, own: readonly object[] = []) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-overlay-"));
    try {
      const [branch, root] = [path.join(dir, "branch"), path.join(dir, "root")];
      fs.mkdirSync(path.join(root, "content", "briefs"), { recursive: true });
      fs.writeFileSync(path.join(root, TAKEDOWNS_PATH), JSON.stringify({ takedowns: own }));
      fs.mkdirSync(branch);
      for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(branch, name)), { recursive: true });
        fs.writeFileSync(path.join(branch, name), text);
      }
      const result = overlayContent(branch, root);
      const takedowns = JSON.parse(fs.readFileSync(path.join(root, TAKEDOWNS_PATH), "utf8")) as { takedowns: { path: string }[] };
      return { result, takedowns: takedowns.takedowns.map((t) => t.path), written: fs.readdirSync(path.join(root, "content", "briefs")) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("copies checked briefs, and joins the takedowns of both sides", () => {
    const done = run({ ".git": "gitdir: x", "content/briefs/cpi-november-2026.json": brief, [TAKEDOWNS_PATH]: JSON.stringify({ takedowns: [down("b")] }) }, [down("a")]);
    assert.deepEqual([done.result.briefs, done.written, done.takedowns], [["cpi-november-2026"], ["cpi-november-2026.json"], ["/news/a", "/news/b"]]);
    assert.deepEqual(run({}, [down("a")]).takedowns, ["/news/a"], "an empty branch takes nothing back");
  });

  it("refuses code, unknown fields, a false name and a brief that fails its checks", () => {
    const changed = (change: (doc: Record<string, unknown>) => void): string => {
      const doc = JSON.parse(brief) as Record<string, unknown>;
      change(doc);
      return JSON.stringify(doc);
    };
    const at = "content/briefs/cpi-november-2026.json";
    const cases: readonly (readonly [Readonly<Record<string, string>>, RegExp])[] = [
      [{ "scripts/x.ts": brief }, /does not belong/],
      [{ "content/evidence.json": brief }, /does not belong/],
      [{ [at]: changed((d) => (d["script"] = "x")) }, /unknown fields: script/],
      [{ "content/briefs/other.json": brief }, /holds the brief/],
      [{ [at]: changed((d) => (d["title"] = { basis: "computed", phrases: [{ text: "Prices rose 9%" }] })) }, /fails check/],
      [{ [TAKEDOWNS_PATH]: JSON.stringify({ takedowns: [{ ...down("a"), reason: "x" }] }) }, /exactly/],
    ];
    for (const [files, message] of cases) assert.throws(() => run(files), message);
  });

  it("keeps the first record of a takedown", () => {
    assert.deepEqual(mergeTakedowns([down("a", "1")], [down("a", "2"), down("b")]).map((t) => [t.path, t.case]), [["/news/a", "1"], ["/news/b", "2027-001"]]);
  });
});

describe("takedown of a live page", () => {
  it("lands even while a release goes live, and is repeatable", async () => {
    const r2 = createFakeR2();
    await assert.rejects(takeDown(r2.bucket, down("a")), /Nothing is live/);
    const publish = async (label: string) => {
      const seen = await readPointer(r2.bucket);
      const releaseId = await uploadRelease(r2.bucket, { files: [{ name: "html/index.html", bytes: Buffer.from(label) }], pages: {}, commit: null, manifest: Buffer.from("{}") }, "2027-01-02T09:00:00Z");
      return switchTo(r2.bucket, { releaseId, removedPaths: [], atUtc: "2027-01-02T09:00:00Z", seen });
    };
    await publish("one");
    let raced = false;
    r2.intercept = async ({ method, key }) => {
      if (method === "PUT" && key === "current.json" && !raced) {
        raced = true;
        await publish("two");
      }
      return null;
    };
    const pointer = await takeDown(r2.bucket, down("a"));
    const live = (await readPointer(r2.bucket))!.pointer;
    assert.deepEqual([live.removedPaths, live.releaseId], [["/news/a"], pointer.releaseId]);
    assert.ok(r2.text(`releases/${live.releaseId}/html/index.html`) === "two", "the newer release stays live");
    r2.requests.length = 0;
    await takeDown(r2.bucket, down("a"));
    assert.ok(!r2.requests.some((r) => r.startsWith("PUT")));
  });
});

describe("search for the live release", () => {
  it("takes the newest manifest of a run on this repository's main, and never one from a fork", async () => {
    const artifact = (id: number, created: string, over: object = {}, expired = false) => ({ expired, created_at: created, workflow_run: { id, head_branch: "main", repository_id: 1, head_repository_id: 1, ...over } });
    const find = (artifacts: readonly object[]) =>
      liveReleaseRun({ repo: "o/r", token: "t", fetchFn: async (url) => (assert.match(String(url), /name=deployed-manifest-production/), Response.json({ artifacts })) }, "production");
    assert.equal(
      await find([artifact(1, "2027-01-01T00:00:00Z"), artifact(2, "2027-01-02T00:00:00Z"), artifact(3, "2027-01-03T00:00:00Z", { head_repository_id: 9 }), artifact(4, "2027-01-04T00:00:00Z", { head_branch: "x" }), artifact(5, "2027-01-05T00:00:00Z", {}, true)]),
      2,
    );
    assert.equal(await find([]), null);
  });

  it("names the briefs whose page changed", () => {
    const page = (urlPath: string, htmlSha256: string, plane = "editorial_dispatch") => ({ urlPath, htmlSha256, plane }) as never;
    assert.deepEqual(changedBriefs({ pages: [page("/news/a", "1"), page("/news/b", "1")] }, { pages: [page("/news/a", "1"), page("/news/b", "2"), page("/news/c", "1"), page("/tools/x", "9", "utility_reference")] }), ["b", "c"]);
  });
});
