/** Atomic releases on R2: the client, the switch, rollback and takedowns (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseReleasePointer, parseReleaseRecord, POINTER_KEY, recordObject } from "../../packages/contracts/src/releasePointer.ts";
import { authorization, bucketFromEnv, createOnlyStore } from "../../scripts/lib/r2.ts";
import { KEPT_RELEASES, pageChanges, pruneReleases, readPointer, releaseIdOf, rollBack, switchTo, uploadRelease, type ReleaseContents } from "../../scripts/lib/releases.ts";
import { createFakeR2, type FakeR2 } from "../helpers/fakeR2.ts";

const AT = "2026-12-24T10:00:00Z";
const later = (n: number): string => new Date(Date.parse(AT) + n * 60_000).toISOString().replace(".000Z", "Z");
const bytes = (text: string) => new Uint8Array(Buffer.from(text));
const contents = (label: string): ReleaseContents => ({
  files: [
    { name: "html/index.html", bytes: Buffer.from(`<p>${label}</p>`) },
    { name: "files/sitemap.xml", bytes: Buffer.from(`<urlset>${label}</urlset>`) },
    ...Array.from({ length: 9 }, (_, i) => ({ name: `files/assets/a${i}.js`, bytes: Buffer.from(`shared ${i}`) })),
  ],
  pages: { "/": "a".repeat(64) },
  commit: "c0ffee",
  manifest: Buffer.from(`{"built":"${label}"}`),
});
async function publish(r2: FakeR2, label: string, n = 0, over: { readonly removedPaths?: readonly string[]; readonly restore?: readonly string[] } = {}) {
  const seen = await readPointer(r2.bucket);
  const releaseId = await uploadRelease(r2.bucket, contents(label), later(n));
  return switchTo(r2.bucket, { releaseId, removedPaths: [], atUtc: later(n), seen, ...over });
}

describe("R2 client", () => {
  it("signs like AWS's own published example", () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html, "GET Object"
    const header = authorization(
      {
        method: "GET",
        host: "examplebucket.s3.amazonaws.com",
        path: "/test.txt",
        query: {},
        headers: { Range: "bytes=0-9" },
        bodySha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        region: "us-east-1",
      },
      { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      new Date("2013-05-24T00:00:00Z"),
    );
    assert.ok(header.endsWith("SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"), header);
  });

  it("creates once, replaces only the version it read, and lists every page", async () => {
    const r2 = createFakeR2();
    assert.equal(await r2.bucket.put("a", bytes("1"), { when: "absent" }), true);
    assert.equal(await r2.bucket.put("a", bytes("2"), { when: "absent" }), false);
    const { etag } = (await r2.bucket.get("a"))!;
    assert.equal(await r2.bucket.put("a", bytes("3"), { when: { etag } }), true);
    assert.equal(await r2.bucket.put("a", bytes("4"), { when: { etag } }), false);
    assert.equal(r2.text("a"), "3");
    for (let i = 0; i < 20; i++) await r2.bucket.put(`list/${i} & more`, bytes(String(i)));
    assert.deepEqual((await r2.bucket.list("list/")).map((o) => o.key), Array.from({ length: 20 }, (_, i) => `list/${i} & more`).sort());
    assert.equal(await r2.bucket.get("missing"), null);
    const store = createOnlyStore(r2.bucket);
    assert.deepEqual([await store.createOnly("a", bytes("5")), Object.keys(store)], [false, ["get", "createOnly", "list"]]);
  });

  it("knows its own create when only the answer was lost, and gives up on a lasting failure", async () => {
    const r2 = createFakeR2();
    let lost = false;
    r2.intercept = async ({ method, apply }) => {
      if (method !== "PUT" || lost) return null;
      lost = true;
      await apply();
      throw new Error("socket hang up");
    };
    assert.equal(await r2.bucket.put("slot", bytes("run 1"), { when: "absent" }), true);
    lost = false;
    r2.intercept = async ({ method }) => (method === "PUT" && !lost ? ((lost = true), new Response(null, { status: 503 })) : null);
    assert.equal(await r2.bucket.put("slot", bytes("run 2"), { when: "absent" }), false, "another run holds it");
    r2.intercept = async () => new Response(null, { status: 500 });
    await assert.rejects(r2.bucket.get("slot"), /HTTP 500/);
    r2.intercept = async () => new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
    await assert.rejects(r2.bucket.put("slot", bytes("x")), /HTTP 403 AccessDenied/);
  });

  it("names a missing credential and never prints one", () => {
    const env = { CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), SITE_R2_ACCESS_KEY_ID: "1".repeat(32), SITE_R2_SECRET_ACCESS_KEY: "hunter2" };
    assert.throws(() => bucketFromEnv("b", "SITE_R2", env), (err: Error) => err.message.includes("SITE_R2_SECRET_ACCESS_KEY") && !err.message.includes("hunter2"));
  });
});

describe("atomic releases", () => {
  it("changes nothing that is live until every file is in place", async () => {
    const r2 = createFakeR2();
    const first = await publish(r2, "one");
    const live = r2.text(POINTER_KEY);
    let puts = 0;
    r2.intercept = async ({ method }) => (method === "PUT" && ++puts > 4 ? new Response(null, { status: 403 }) : null);
    await assert.rejects(publish(r2, "two", 1), /HTTP 403/);
    assert.equal(r2.text(POINTER_KEY), live);
    r2.intercept = async () => null;
    r2.requests.length = 0;
    const second = await publish(r2, "two", 2);
    assert.ok(r2.requests.filter((r) => r.startsWith("PUT")).length < contents("two").files.length + 2, "the files that arrived before are not sent again");
    assert.deepEqual([second.previousReleaseId, second.releaseId], [first.releaseId, releaseIdOf(contents("two").files)]);
    assert.equal(r2.requests.findLast((r) => r.startsWith("PUT")), `PUT ${POINTER_KEY}`);
    assert.equal(parseReleaseRecord(r2.text(recordObject(second.releaseId))).commit, "c0ffee");
  });

  it("refuses a release whose stored bytes differ, or whose upload never finished", async () => {
    const r2 = createFakeR2();
    r2.intercept = async ({ method, key, apply }) => {
      if (method !== "PUT" || !key.endsWith("a3.js")) return null;
      const done = await apply();
      r2.objects.set(key, bytes("cut sho"));
      return done;
    };
    await assert.rejects(publish(r2, "one"), /not complete: 1 files are missing or differ, such as .*a3\.js/);
    assert.equal(await readPointer(r2.bucket), null);
    await assert.rejects(switchTo(r2.bucket, { releaseId: releaseIdOf(contents("one").files), removedPaths: [], atUtc: AT, seen: null }), /never finished/);
  });

  it("lets one of two runs win, so an older run cannot undo a takedown", async () => {
    const r2 = createFakeR2();
    await publish(r2, "one");
    const seen = await readPointer(r2.bucket);
    const slow = await uploadRelease(r2.bucket, contents("slow"), later(1));
    await publish(r2, "takedown", 2, { removedPaths: ["/news/wrong"] });
    await assert.rejects(switchTo(r2.bucket, { releaseId: slow, removedPaths: [], atUtc: later(3), seen }), /Another release went live/);
    assert.deepEqual((await readPointer(r2.bucket))!.pointer.removedPaths, ["/news/wrong"]);
  });

  it("rolls back with one write, keeps takedowns, and restores a page only when told", async () => {
    const r2 = createFakeR2();
    const first = await publish(r2, "one");
    await publish(r2, "two", 1, { removedPaths: ["/news/wrong"] });
    r2.requests.length = 0;
    const { pointer: back, manifest } = await rollBack(r2.bucket, later(2));
    assert.equal(manifest, '{"built":"one"}', "the live check needs the manifest of the restored release");
    assert.deepEqual([back.releaseId, back.removedPaths], [first.releaseId, ["/news/wrong"]]);
    assert.deepEqual(r2.requests.filter((r) => r.startsWith("PUT")), [`PUT ${POINTER_KEY}`]);
    assert.deepEqual((await publish(r2, "three", 3)).removedPaths, ["/news/wrong"], "a build that forgot the takedown cannot bring it back");
    assert.deepEqual((await publish(r2, "four", 4, { restore: ["/news/wrong"] })).removedPaths, []);
  });

  it("refuses a rollback to the live release, to an unknown one, or to one with a missing file", async () => {
    const r2 = createFakeR2();
    await assert.rejects(rollBack(r2.bucket, AT), /Nothing is live/);
    const first = await publish(r2, "one");
    await assert.rejects(rollBack(r2.bucket, AT), /no earlier release/);
    await assert.rejects(rollBack(r2.bucket, AT, { to: first.releaseId }), /already live/);
    await assert.rejects(rollBack(r2.bucket, AT, { to: "f".repeat(32) }), /not in the bucket/);
    await assert.rejects(rollBack(r2.bucket, AT, { from: "f".repeat(32) }), /nothing was undone/);
    await publish(r2, "two", 1);
    r2.objects.delete(`releases/${first.releaseId}/files/sitemap.xml`);
    await assert.rejects(rollBack(r2.bucket, AT), /lacks 1 files, such as files\/sitemap\.xml/);
  });

  it("keeps the last releases and never the ones in use", async () => {
    const r2 = createFakeR2();
    const ids: string[] = [];
    for (let i = 0; i < KEPT_RELEASES + 3; i++) ids.push((await publish(r2, `release ${i}`, i)).releaseId);
    const unfinished = `releases/${"e".repeat(32)}/html/index.html`;
    r2.objects.set(unfinished, bytes("still uploading"));
    // An old release is live again, so its age must not matter.
    const { pointer: live } = await rollBack(r2.bucket, later(99), { to: ids[0]! });
    const deleted = await pruneReleases(r2.bucket, live);
    assert.deepEqual([...deleted].sort(), ids.slice(1, 4).sort());
    const left = new Set([...r2.objects.keys()].map((k) => k.split("/")[1]));
    assert.ok(left.has(ids[0]) && left.has(ids.at(-1)) && r2.objects.has(unfinished));
    assert.ok(deleted.every((id) => !left.has(id)));
  });

  it("reports what a release changes", () => {
    assert.deepEqual(pageChanges({ "/a": "1", "/b": "1", "/c": "1" }, { "/a": "1", "/b": "2", "/d": "1" }), { added: ["/d"], changed: ["/b"], removed: ["/c"] });
  });

  it("reads the pointer strictly", () => {
    const good = { schemaVersion: 1, releaseId: "a".repeat(32), previousReleaseId: null, switchedAtUtc: AT, removedPaths: ["/news/x"] };
    assert.deepEqual(parseReleasePointer(JSON.stringify(good)), good);
    for (const bad of [{ releaseId: "../x" }, { previousReleaseId: "x" }, { removedPaths: ["https://x"] }, { schemaVersion: 2 }]) assert.throws(() => parseReleasePointer(JSON.stringify({ ...good, ...bad })), /release pointer/);
  });
});
