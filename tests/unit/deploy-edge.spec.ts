/** The deploy tool against an in-memory Cloudflare that follows the documented API. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { urlPathToR2HtmlKey } from "../../edge/worker/src/index.ts";
import { buildSite } from "../../packages/compiler/src/index.ts";
import { fileObject, htmlObject, POINTER_KEY } from "../../packages/contracts/src/releasePointer.ts";
import { buildEdgeWorker } from "../../scripts/build-worker.ts";
import { deployRelease, loadRelease, type DeployParams, type Release } from "../../scripts/deploy-edge.ts";
import { createFakeR2, type FakeR2 } from "../helpers/fakeR2.ts";

const TOKEN = "deploy-token";
const NO_KEYS = { ownerControl: null, releaseManifest: null };

class FakeCloudflare {
  readonly buckets = new Set<string>();
  readonly requests: string[] = [];
  metadata: { assets?: unknown; logpush?: boolean; bindings: { type: string; name: string; text?: string; bucket_name?: string }[] } | null = null;
  domain: unknown = null;
  /** Lock rules by bucket. */
  readonly locks = new Map<string, unknown>();
  /** Answers the next matching request with this status instead. */
  failOnce: { readonly match: RegExp; readonly status: number } | null = null;

  readonly fetch: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const route = new URL(String(input)).pathname.replace("/client/v4/accounts/0123456789abcdef0123456789abcdef", "");
    this.requests.push(`${method} ${route}`);
    const ok = (result: unknown = {}): Response => Response.json({ success: true, errors: [], result });
    const fail = (status: number): Response => Response.json({ success: false, errors: [{ code: status, message: "refused" }] }, { status });
    if (this.failOnce?.match.test(`${method} ${route}`)) {
      const { status } = this.failOnce;
      this.failOnce = null;
      return fail(status);
    }
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return fail(403);
    if (method === "PUT" && route.startsWith("/workers/scripts/")) {
      const form = init?.body as FormData;
      this.metadata = JSON.parse(await (form.get("metadata") as Blob).text()) as typeof this.metadata;
      assert.match(await (form.get("index.js") as Blob).text(), /fetch/);
      return ok();
    }
    if (route === "/workers/domains") {
      this.domain = JSON.parse(String(init?.body));
      return ok();
    }
    const locked = /^\/r2\/buckets\/([a-z0-9-]+)\/lock$/.exec(route)?.[1];
    if (method === "PUT" && locked !== undefined) {
      if (!this.buckets.has(locked)) return fail(404);
      this.locks.set(locked, (JSON.parse(String(init?.body)) as { rules: unknown }).rules);
      return ok();
    }
    if (route === "/r2/buckets" && method === "POST") {
      this.buckets.add((JSON.parse(String(init?.body)) as { name: string }).name);
      return ok();
    }
    return this.buckets.has(route.replace("/r2/buckets/", "")) ? ok() : fail(404);
  };
}

describe("deploy-edge", () => {
  let dist: string;
  let release: Release;
  before(async () => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), "lb-deploy-"));
    await buildSite({ repoRoot: process.cwd(), outDir: dist });
    await buildEdgeWorker(process.cwd(), path.join(dist, "worker"));
    release = { ...loadRelease(dist), builtAtUtc: "2026-12-24T10:00:00Z" };
  });
  after(() => fs.rmSync(dist, { recursive: true, force: true }));

  const deploy = (cloud: FakeCloudflare, r2: FakeR2, over: Partial<DeployParams> = {}) =>
    deployRelease({
      environment: "production",
      release,
      bucket: r2.bucket,
      worker: { keys: NO_KEYS, access: { accountId: "0123456789abcdef0123456789abcdef", apiToken: TOKEN, fetchFn: cloud.fetch, pause: async () => {} } },
      nowUtc: "2026-12-24T10:00:00Z",
      log: () => {},
      ...over,
    });

  it("puts every file where the Worker looks for it, and binds no publisher ID", async () => {
    const [cloud, r2] = [new FakeCloudflare(), createFakeR2()];
    const { pointer, changes } = await deploy(cloud, r2);
    for (const urlPath of ["/", "/tools/", "/news/", "/about", "/tools/federal-income-tax-brackets"]) {
      assert.match(r2.text(htmlObject(pointer.releaseId, urlPathToR2HtmlKey(urlPath))), /^<!DOCTYPE html>/, urlPath);
    }
    assert.match(r2.text(fileObject(pointer.releaseId, "/sitemap.xml")), /<urlset/);
    assert.equal(changes.added.length, Object.keys(release.pages).length);
    assert.deepEqual([...cloud.buckets], ["latestbreaking-site", "latestbreaking-control", "latestbreaking-worm-journal"]);
    assert.deepEqual(cloud.domain, { hostname: "latestbreaking.com", service: "latestbreaking-edge" });
    const { bindings, assets } = cloud.metadata!;
    assert.equal(assets, undefined);
    // Neither the publisher ID nor the journal: the Worker cannot write into the archive that counts its readers.
    assert.deepEqual(bindings.map((b) => b.name), ["SITE_R2", "CONTROL_R2", "PAGEVIEWS", "ENVIRONMENT", "CANONICAL_ORIGIN"]);
    assert.equal(cloud.metadata!.logpush, true, "a Logpush job could not read the log of this Worker");
  });

  it("locks the journal and the control records before anything goes live, and again with every deploy", async () => {
    const [cloud, r2] = [new FakeCloudflare(), createFakeR2()];
    await deploy(cloud, r2);
    const rules = [
      { id: "takedowns-for-good", enabled: true, prefix: "journal/", condition: { type: "Indefinite" } },
      { id: "everything-180-days", enabled: true, prefix: "", condition: { type: "Age", maxAgeSeconds: 15_552_000 } },
    ];
    const records = [{ id: "records-for-good", enabled: true, prefix: "", condition: { type: "Indefinite" } }];
    const locks = [["latestbreaking-worm-journal", rules], ["latestbreaking-control", records]];
    assert.deepEqual([...cloud.locks], locks, "the site bucket is not locked, or releases could not be pruned");
    cloud.locks.clear();
    await deploy(cloud, r2);
    assert.deepEqual([...cloud.locks], locks);
    for (const match of [/journal\/lock$/, /control\/lock$/]) {
      const [refused, empty] = [new FakeCloudflare(), createFakeR2()];
      refused.failOnce = { match, status: 403 };
      await assert.rejects(deploy(refused, empty), /HTTP 403/);
      assert.equal(empty.objects.size, 0);
    }
  });

  it("publishes pages alone in the content lane, which never touches the Worker", async () => {
    const [cloud, r2] = [new FakeCloudflare(), createFakeR2()];
    await assert.rejects(deploy(cloud, r2, { worker: null }), /cannot make the first release/);
    const first = await deploy(cloud, r2);
    cloud.requests.length = 0;
    const files = release.files.map((f) => (f.name === "html/about.html" ? { ...f, bytes: Buffer.from("new text") } : f));
    const { pointer, changes } = await deploy(cloud, r2, { worker: null, release: { ...release, files, pages: { ...release.pages, "/about": "0".repeat(64) } } });
    assert.deepEqual(cloud.requests, []);
    assert.deepEqual([pointer.previousReleaseId, changes], [first.pointer.releaseId, { added: [], changed: ["/about"], removed: [] }]);
  });

  it("can be repeated without uploading a file twice", async () => {
    const [cloud, r2] = [new FakeCloudflare(), createFakeR2()];
    await deploy(cloud, r2);
    r2.requests.length = 0;
    const { pointer, changes } = await deploy(cloud, r2);
    assert.equal(r2.requests.filter((r) => /^PUT .*(?:html|files)\//.test(r)).length, 0);
    assert.deepEqual([pointer.previousReleaseId, changes], [null, { added: [], changed: [], removed: [] }]);
  });

  it("never replaces something newer, and never loses a page without a takedown", async () => {
    const [cloud, r2] = [new FakeCloudflare(), createFakeR2()];
    await deploy(cloud, r2);
    const { "/about": _about, ...pages } = release.pages;
    const without = { ...release, files: release.files.filter((f) => f.name !== "html/about.html"), pages };
    await assert.rejects(deploy(cloud, r2, { release: without }), /\/about is live, and this build lacks it/);
    await assert.rejects(deploy(cloud, r2, { release: { ...without, removedPaths: ["/about"], builtAtUtc: "2026-12-24T09:59:59Z" } }), /after this was built/);
    const { pointer, changes } = await deploy(cloud, r2, { release: { ...without, removedPaths: ["/about"] } });
    assert.deepEqual([pointer.removedPaths, changes.removed], [["/about"], ["/about"]]);
  });

  it("retries a busy API, and switches nothing when the Worker is refused", async () => {
    const [busy, staging] = [new FakeCloudflare(), createFakeR2()];
    busy.failOnce = { match: /PUT \/workers\/scripts/, status: 429 };
    await deploy(busy, staging, { environment: "staging" });
    assert.deepEqual(busy.domain, { hostname: "staging.latestbreaking.com", service: "latestbreaking-edge-staging" });
    const [refused, r2] = [new FakeCloudflare(), createFakeR2()];
    refused.failOnce = { match: /PUT \/workers\/scripts/, status: 403 };
    await assert.rejects(deploy(refused, r2), /HTTP 403 403 refused/);
    assert.ok(!r2.objects.has(POINTER_KEY), "no page goes live without its Worker");
  });

  it("refuses a release that differs from its manifest, or that carries ads", async () => {
    const file = path.join(dist, "html", "about.html");
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, " ");
    assert.throws(() => loadRelease(dist), /about\.html differs from the build manifest/);
    fs.writeFileSync(file, original);
    const extra = path.join(dist, "html", "extra.html");
    fs.writeFileSync(extra, "x");
    assert.throws(() => loadRelease(dist), /does not list/);
    fs.rmSync(extra);
    assert.doesNotThrow(() => loadRelease(dist));

    const manifestFile = path.join(dist, "build-manifest.json");
    const manifest = fs.readFileSync(manifestFile, "utf8");
    fs.writeFileSync(manifestFile, manifest.replace('"adSlotsEmitted": 0', '"adSlotsEmitted": 2'));
    assert.throws(() => loadRelease(dist), /1 pages carry ads/);
    fs.writeFileSync(manifestFile, manifest.replace('"removedPaths": []', '"removedPaths": ["/about"]'));
    assert.throws(() => loadRelease(dist), /\/about is taken down/);
    fs.writeFileSync(manifestFile, manifest);
  });
});
