/**
 * Atomic releases on R2 (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). A release is uploaded under its own prefix and
 * checked there, and only then does one conditional write of current.json make it live. A run that stops halfway
 * leaves the old release live and whole. Rollback writes the pointer again and uploads nothing.
 */
import {
  contentTypeOf,
  parseReleasePointer,
  parseReleaseRecord,
  POINTER_KEY,
  recordObject,
  releasePrefix,
  type ReleasePointer,
  type ReleaseRecord,
} from "../../packages/contracts/src/releasePointer.ts";
import { computeMd5Etag, computeRawSha256Hex } from "../../packages/signing/canonical.ts";
import type { Bucket } from "./r2.ts";

const UPLOADS_AT_ONCE = 6;
/** Releases that stay available for a rollback, the live one included. */
export const KEPT_RELEASES = 10;

export interface ReleaseFile {
  /** Under the release's prefix: `html/{object key}` or `files/{path}`. */
  readonly name: string;
  readonly bytes: Buffer<ArrayBuffer>;
}

export interface ReleaseContents {
  readonly files: readonly ReleaseFile[];
  /** SHA-256 of each page by address. */
  readonly pages: Readonly<Record<string, string>>;
  readonly commit: string | null;
  /** The build manifest, kept beside the files so that a rollback can be checked too. */
  readonly manifest: Buffer<ArrayBuffer>;
}

const manifestObject = (releaseId: string): string => `${releasePrefix(releaseId)}build-manifest.json`;

const encode = (value: unknown): Buffer<ArrayBuffer> => Buffer.from(`${JSON.stringify(value)}\n`);
const decode = (bytes: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

const hashesOf = (files: readonly ReleaseFile[]): readonly (readonly [string, string])[] =>
  files.map((f) => [f.name, computeRawSha256Hex(f.bytes)] as const).sort(([a], [b]) => (a < b ? -1 : 1));

/** The name comes from the contents, so the same build has the same name and a repeated upload finds its own files. */
export const releaseIdOf = (files: readonly ReleaseFile[]): string => computeRawSha256Hex(JSON.stringify(hashesOf(files))).slice(0, 32);

export interface LivePointer {
  readonly pointer: ReleasePointer;
  readonly etag: string;
}

export async function readPointer(bucket: Bucket): Promise<LivePointer | null> {
  const object = await bucket.get(POINTER_KEY);
  return object === null ? null : { pointer: parseReleasePointer(decode(object.bytes)), etag: object.etag };
}

export async function readRecord(bucket: Bucket, releaseId: string): Promise<ReleaseRecord | null> {
  const object = await bucket.get(recordObject(releaseId));
  return object === null ? null : parseReleaseRecord(decode(object.bytes));
}

/** Uploads what is missing, then compares the bucket's own checksums with every file. Nothing is live yet. */
export async function uploadRelease(bucket: Bucket, contents: ReleaseContents, createdAtUtc: string): Promise<string> {
  const releaseId = releaseIdOf(contents.files);
  const prefix = releasePrefix(releaseId);
  const wanted = new Map(contents.files.map((f) => [`${prefix}${f.name}`, { ...f, md5: computeMd5Etag(f.bytes) }]));
  if (wanted.size !== contents.files.length) throw new Error("Two files of the release share one name");
  const etags = async (): Promise<ReadonlyMap<string, string>> => new Map((await bucket.list(prefix)).map((o) => [o.key, o.etag]));

  const before = await etags();
  const queue = [...wanted].filter(([key, f]) => before.get(key) !== f.md5);
  const upload = async (): Promise<void> => {
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const [key, file] = next;
      const contentType = contentTypeOf(file.name);
      if (contentType === null) throw new Error(`No content type for ${file.name}`);
      await bucket.put(key, file.bytes, { contentType });
    }
  };
  await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, upload));

  const there = await etags();
  const wrong = [...wanted].filter(([key, f]) => there.get(key) !== f.md5).map(([key]) => key);
  if (wrong.length > 0) throw new Error(`Release ${releaseId} is not complete: ${wrong.length} files are missing or differ, such as ${wrong[0]}`);
  // It names the time of the build, so a repeated build differs here and nowhere else. The first one stays.
  await bucket.put(manifestObject(releaseId), contents.manifest, { contentType: "application/json", when: "absent" });
  const record: ReleaseRecord = { schemaVersion: 1, releaseId, createdAtUtc, commit: contents.commit, files: Object.fromEntries(hashesOf(contents.files)), pages: contents.pages };
  await bucket.put(recordObject(releaseId), encode(record), { contentType: "application/json", when: "absent" });
  return releaseId;
}

export interface Switch {
  readonly releaseId: string;
  /** What this release takes down. Pages already down stay down unless `restore` names them. */
  readonly removedPaths: readonly string[];
  readonly restore?: readonly string[];
  readonly atUtc: string;
  /** The pointer this run saw when it began. Null for the first release ever. */
  readonly seen: LivePointer | null;
}

/**
 * Makes a complete release live. The write is conditional on the pointer this run started from, so of two runs at
 * once only one can win, and an older run cannot undo a takedown that went live meanwhile.
 */
export async function switchTo(bucket: Bucket, change: Switch): Promise<ReleasePointer> {
  const live = change.seen?.pointer;
  if ((await readRecord(bucket, change.releaseId)) === null) throw new Error(`Release ${change.releaseId} has no record, so its upload never finished`);
  const pointer: ReleasePointer = {
    schemaVersion: 1,
    releaseId: change.releaseId,
    previousReleaseId: live === undefined ? null : live.releaseId === change.releaseId ? live.previousReleaseId : live.releaseId,
    switchedAtUtc: change.atUtc,
    removedPaths: [...new Set([...(live?.removedPaths ?? []), ...change.removedPaths])].filter((p) => !change.restore?.includes(p)).sort(),
  };
  const won = await bucket.put(POINTER_KEY, encode(pointer), { contentType: "application/json", when: change.seen === null ? "absent" : { etag: change.seen.etag } });
  if (!won) throw new Error("Another release went live while this one was being prepared. Run it again, so that it starts from that one");
  return pointer;
}

export interface RolledBack {
  readonly pointer: ReleasePointer;
  readonly manifest: string;
}

/**
 * Points back at an earlier release, after checking that every file it needs is still there. `from` names the
 * release to undo: when another one is live by now, nothing happens.
 */
export async function rollBack(bucket: Bucket, atUtc: string, { to, from }: { readonly to?: string; readonly from?: string } = {}): Promise<RolledBack> {
  const seen = await readPointer(bucket);
  if (seen === null) throw new Error("Nothing is live, so there is nothing to roll back");
  if (from !== undefined && from !== seen.pointer.releaseId) throw new Error(`Release ${seen.pointer.releaseId} is live, not ${from}, so nothing was undone`);
  const target = to ?? seen.pointer.previousReleaseId;
  if (target === null) throw new Error("There is no earlier release to return to");
  if (target === seen.pointer.releaseId) throw new Error(`Release ${target} is already live`);
  const record = await readRecord(bucket, target);
  const manifest = await bucket.get(manifestObject(target));
  if (record === null || manifest === null) throw new Error(`Release ${target} is not in the bucket`);
  const there = new Set((await bucket.list(releasePrefix(target))).map((o) => o.key));
  const missing = Object.keys(record.files).filter((name) => !there.has(`${releasePrefix(target)}${name}`));
  if (missing.length > 0) throw new Error(`Release ${target} lacks ${missing.length} files, such as ${missing[0]}`);
  return { pointer: await switchTo(bucket, { releaseId: target, removedPaths: [], atUtc, seen }), manifest: decode(manifest.bytes) };
}

/** Deletes releases that nobody can return to any more. It never touches the live one or the one before it. */
export async function pruneReleases(bucket: Bucket, live: ReleasePointer): Promise<readonly string[]> {
  const keys = (await bucket.list("releases/")).map((o) => o.key);
  const kept = [live.releaseId, live.previousReleaseId];
  // An upload without a record may belong to a run that is still going, so only finished releases are looked at.
  const finished = keys.flatMap((k) => /^releases\/([0-9a-f]{32})\/release\.json$/.exec(k)?.[1] ?? []).filter((id) => !kept.includes(id));
  const ages = await Promise.all(finished.map(async (id) => ({ id, createdAtUtc: (await readRecord(bucket, id))?.createdAtUtc ?? "" })));
  const old = ages.toSorted((a, b) => (a.createdAtUtc < b.createdAtUtc ? 1 : -1)).slice(KEPT_RELEASES - kept.length).map((r) => r.id);
  for (const id of old) {
    // The record goes first: without it nobody can switch to a release that is being deleted.
    await bucket.delete(recordObject(id));
    for (const key of keys) if (key.startsWith(releasePrefix(id)) && key !== recordObject(id)) await bucket.delete(key);
  }
  return old;
}

export interface PageChanges {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

export function pageChanges(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): PageChanges {
  return {
    added: Object.keys(after).filter((p) => !Object.hasOwn(before, p)),
    changed: Object.keys(after).filter((p) => Object.hasOwn(before, p) && before[p] !== after[p]),
    removed: Object.keys(before).filter((p) => !Object.hasOwn(after, p)),
  };
}
