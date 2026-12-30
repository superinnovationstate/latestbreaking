#!/usr/bin/env node
/**
 * Deploys a built, ad-free release to Cloudflare, with no npm package (SUP-06).
 *
 * Order: buckets and the locks of the journal and the control records, every file of the release, a check of every checksum, the Worker, the domain, and last the one
 * pointer that makes the release live. Every step can be repeated. A deploy that stops before the last step leaves
 * the old release live. With --content only R2 is touched, so that lane needs no right to change the Worker.
 *
 * API: developers.cloudflare.com/api/resources/workers and /r2, read 2026-12-23. Objects go through scripts/lib/r2.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { CONTROL_LOCKS, EDGE_DEPLOYMENTS, JOURNAL_LOCKS, workerMetadata, type EdgeEnvironment, type WorkerPublicKeys } from "../edge/worker/deployment.ts";
import type { BuildManifest } from "../packages/compiler/src/buildSite.ts";
import { MOVED_PATHS, type ReleasePointer } from "../packages/contracts/src/releasePointer.ts";
import { computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { cloudflareApi, CloudflareError, type CloudflareAccess } from "./lib/cloudflare.ts";
import { bucketFromEnv, type Bucket } from "./lib/r2.ts";
import { pageChanges, pruneReleases, readPointer, readRecord, switchTo, uploadRelease, type PageChanges, type ReleaseContents, type ReleaseFile } from "./lib/releases.ts";

export interface Release extends ReleaseContents {
  readonly workerCode: Buffer<ArrayBuffer>;
  /** Pages this release takes down (content/takedowns.json). */
  readonly removedPaths: readonly string[];
  readonly builtAtUtc: string;
}

/** Reads `dist/` and refuses it unless every file is exactly what the build manifest lists. */
export function loadRelease(distDir: string): Release {
  const manifestBytes = fs.readFileSync(path.join(distDir, "build-manifest.json"));
  const manifest = JSON.parse(manifestBytes.toString("utf8")) as BuildManifest;
  const withAds = manifest.pages.filter((p) => p.adSlotsEmitted > 0);
  if (withAds.length > 0) {
    throw new Error(`${withAds.length} pages carry ads. This tool deploys ad-free releases only (SPEC_AMENDMENT_2026-12-23 B3)`);
  }
  const load = (dir: "html" | "assets", name: string, sha256: string): ReleaseFile => {
    const bytes = fs.readFileSync(path.join(distDir, dir, name));
    if (computeRawSha256Hex(bytes) !== sha256) throw new Error(`${dir}/${name} differs from the build manifest`);
    return { name: dir === "html" ? `html/${name}` : `files${name}`, bytes };
  };
  const html = [
    ...manifest.pages.flatMap((p) => [
      load("html", p.htmlObjectKey, p.htmlSha256),
      ...(p.newsFirst ? [load("html", p.newsFirst.htmlObjectKey, p.newsFirst.htmlSha256)] : []),
    ]),
    ...Object.entries(manifest.calculatorFrames).map(([slug, sha256]) => load("html", `tools/calc/${slug}/frame.html`, sha256)),
  ];
  const files = manifest.files.map((f) => load("assets", f.path, f.sha256));
  const listed = (dir: string): number =>
    fs.readdirSync(path.join(distDir, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
  if (listed("html") !== html.length || listed("assets") !== files.length) throw new Error("dist/ holds files the build manifest does not list");
  if (files.some((f) => f.name.endsWith(".html"))) throw new Error("HTML belongs under dist/html, where the Worker sets its headers (SPEC_AMENDMENT_2026-12-20 A2)");
  const stillBuilt = manifest.pages.find((p) => manifest.removedPaths.includes(p.urlPath));
  if (stillBuilt) throw new Error(`${stillBuilt.urlPath} is taken down, and the build still holds it`);
  return {
    workerCode: fs.readFileSync(path.join(distDir, "worker", "index.js")),
    files: [...html, ...files],
    pages: Object.fromEntries(manifest.pages.map((p) => [p.urlPath, p.htmlSha256])),
    commit: manifest.commit,
    manifest: manifestBytes,
    removedPaths: manifest.removedPaths,
    builtAtUtc: manifest.builtAtUtc,
  };
}

/** Why this build may not replace the live release, or null. A page leaves the site by a takedown and in no other way. */
function supersessionProblem(release: Release, live: ReleasePointer, livePages: Readonly<Record<string, string>>): string | null {
  if (Date.parse(live.switchedAtUtc) > Date.parse(release.builtAtUtc)) return `The live site changed at ${live.switchedAtUtc}, after this was built. Build again, so that nothing published since is lost`;
  const gone = [...live.removedPaths, ...release.removedPaths, ...Object.keys(MOVED_PATHS)];
  const dropped = Object.keys(livePages).find((p) => !Object.hasOwn(release.pages, p) && !gone.includes(p));
  return dropped === undefined ? null : `${dropped} is live, and this build lacks it without a takedown`;
}

/** Keeps dist/build-manifest.json true to what is live: a takedown can be in force that the build did not know. */
export function writeLiveManifest(manifest: string, pointer: ReleasePointer): void {
  fs.mkdirSync("dist", { recursive: true });
  fs.writeFileSync("dist/build-manifest.json", `${JSON.stringify({ ...(JSON.parse(manifest) as object), removedPaths: pointer.removedPaths }, null, 2)}\n`);
}

export interface DeployParams {
  readonly environment: EdgeEnvironment;
  readonly release: Release;
  readonly bucket: Bucket;
  /** Null in the content lane, which has no right to change the Worker. */
  readonly worker: { readonly keys: WorkerPublicKeys; readonly access: CloudflareAccess } | null;
  readonly nowUtc: string;
  readonly restore?: readonly string[];
  readonly log?: (line: string) => void;
}

export interface DeployResult {
  readonly pointer: ReleasePointer;
  readonly changes: PageChanges;
  /** The release this one took over from. Null when it was live already, or when it is the first. */
  readonly replaced: string | null;
}

/** What scripts/rollback.ts and scripts/ping-indexnow.ts read after a deploy. */
export interface ReleaseChanges extends PageChanges {
  readonly releaseId: string;
  readonly replaced: string | null;
}

export async function deployRelease(params: DeployParams): Promise<DeployResult> {
  const { release, bucket, worker } = params;
  const target = EDGE_DEPLOYMENTS[params.environment];
  const log = params.log ?? console.log;
  const call = worker === null ? null : cloudflareApi(worker.access);

  if (call) {
    for (const name of [target.siteBucket, target.controlBucket, target.journalBucket]) {
      try {
        await call("GET", `/r2/buckets/${name}`);
      } catch (err) {
        if (!(err instanceof CloudflareError) || err.status !== 404) throw err;
        await call("POST", "/r2/buckets", { json: { name } });
        log(`Created bucket ${name}`);
      }
    }
    // Every time, so that a lock that somebody took off comes back. developers.cloudflare.com/r2/buckets/bucket-locks
    await call("PUT", `/r2/buckets/${target.journalBucket}/lock`, { json: { rules: JOURNAL_LOCKS } });
    await call("PUT", `/r2/buckets/${target.controlBucket}/lock`, { json: { rules: CONTROL_LOCKS } });
  }
  // Read before the upload: if another release goes live meanwhile, the switch below fails instead of undoing it.
  const seen = await readPointer(bucket);
  if (seen === null && worker === null) throw new Error("The content lane cannot make the first release. Run the full deploy once");
  const before = seen === null ? {} : ((await readRecord(bucket, seen.pointer.releaseId))?.pages ?? {});
  const problem = seen === null ? null : supersessionProblem(release, seen.pointer, before);
  if (problem !== null) throw new Error(problem);

  const releaseId = await uploadRelease(bucket, release, params.nowUtc);
  log(`Uploaded and checked ${release.files.length} files of release ${releaseId}`);

  if (call && worker) {
    const form = new FormData();
    form.set("metadata", new Blob([JSON.stringify(workerMetadata({ environment: params.environment, keys: worker.keys }))], { type: "application/json" }));
    form.set("index.js", new Blob([release.workerCode], { type: "application/javascript+module" }), "index.js");
    await call("PUT", `/workers/scripts/${target.scriptName}`, form);
    await call("PUT", "/workers/domains", { json: { hostname: target.hostname, service: target.scriptName } });
    log(`Deployed Worker ${target.scriptName} on ${target.hostname}`);
  }

  const pointer = await switchTo(bucket, { releaseId, removedPaths: release.removedPaths, atUtc: params.nowUtc, seen, ...(params.restore ? { restore: params.restore } : {}) });
  log(`Release ${releaseId} is live${pointer.previousReleaseId === null ? "" : `. Before it: ${pointer.previousReleaseId}`}`);
  const pruned = await pruneReleases(bucket, pointer);
  if (pruned.length > 0) log(`Deleted ${pruned.length} old releases`);
  return { pointer, changes: pageChanges(before, release.pages), replaced: seen === null || seen.pointer.releaseId === releaseId ? null : seen.pointer.releaseId };
}

export function readKeys(): WorkerPublicKeys {
  const doc = JSON.parse(fs.readFileSync("trust/edge_pubkeys.json", "utf8")) as Readonly<Record<string, readonly unknown[]>>;
  const only = (field: string): string | null => {
    const keys = doc[field] ?? [];
    if (keys.length > 1) throw new Error(`trust/edge_pubkeys.json lists ${keys.length} ${field}; the Worker takes one`);
    const [key] = keys;
    if (key === undefined) return null;
    if (typeof key !== "string" || !key.startsWith("-----BEGIN PUBLIC KEY-----")) throw new Error(`${field} must hold SPKI PEM text`);
    return key;
  };
  return { ownerControl: only("emergency_kill_sheet_pubkeys"), releaseManifest: only("release_manifest_pubkeys") };
}

export const CHANGES_FILE = "dist/release-changes.json";

const USAGE = `Usage: node scripts/deploy-edge.ts --env <staging|production> [--content] [--restore </news/slug>] [--dry-run]

Needs a build in dist/, CLOUDFLARE_ACCOUNT_ID, and an R2 token for the site bucket in SITE_R2_ACCESS_KEY_ID and
SITE_R2_SECRET_ACCESS_KEY. Without --content it also needs CLOUDFLARE_DEPLOY_API_TOKEN.
--content   publish pages only. The Worker, the domain and the buckets stay as they are.
--restore   bring back a page that was taken down. It must also leave content/takedowns.json.
--dry-run   check the build and print the plan without contacting Cloudflare.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const environment = requiredFlag(args, "--env");
    if (environment !== "staging" && environment !== "production") throw new UsageError(`Unknown environment '${environment}'`);
    const release = loadRelease("dist");
    const target = EDGE_DEPLOYMENTS[environment];
    const contentOnly = args.includes("--content");
    const restore = args.flatMap((arg, i) => (arg === "--restore" ? [args[i + 1] ?? ""] : []));
    const absent = restore.find((p) => !Object.hasOwn(release.pages, p));
    if (absent !== undefined) throw new UsageError(`'${absent}' is not in this release. Take it out of content/takedowns.json first`);
    if (args.includes("--dry-run")) {
      console.log(`Would deploy ${contentOnly ? "pages only" : target.scriptName} to ${target.hostname}: ${release.files.length} files, ${Object.keys(release.pages).length} pages, no ads`);
      return;
    }
    const accountId = process.env["CLOUDFLARE_ACCOUNT_ID"];
    const apiToken = process.env["CLOUDFLARE_DEPLOY_API_TOKEN"];
    if (!accountId || !/^[0-9a-f]{32}$/.test(accountId)) throw new UsageError("CLOUDFLARE_ACCOUNT_ID must be the 32-character account ID");
    if (!contentOnly && !apiToken) throw new UsageError("CLOUDFLARE_DEPLOY_API_TOKEN is not set");
    const { pointer, changes, replaced } = await deployRelease({
      environment,
      release,
      restore,
      bucket: bucketFromEnv(target.siteBucket, "SITE_R2"),
      worker: contentOnly || !apiToken ? null : { keys: readKeys(), access: { accountId, apiToken } },
      nowUtc: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    });
    writeLiveManifest(release.manifest.toString("utf8"), pointer);
    fs.writeFileSync(CHANGES_FILE, `${JSON.stringify({ releaseId: pointer.releaseId, replaced, ...changes } satisfies ReleaseChanges, null, 2)}\n`);
  });
}
