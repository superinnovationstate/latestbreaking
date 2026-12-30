import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleWorkerFetch, urlPathToR2HtmlKey } from "../../edge/worker/src/index.ts";
import { WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { canonicalJson } from "../../packages/contracts/src/canonicalJson.ts";
import { TOMBSTONES } from "../../packages/contracts/src/controlPlane.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/types.ts";
import { computeRawSha256Hex } from "../../packages/signing/canonical.ts";
import { nextTombstones, type WormJournalEntry } from "../../scripts/kill-ads.ts";
import { createEdge, edgeRequest, manifestPayload, MemoryBucket } from "../helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext, mintRegistry, TEST_AD_BOOT } from "../helpers/signingFixture.ts";

/** R2 with Object Lock: a written key can be neither replaced nor deleted. */
class WormBucket extends MemoryBucket {
  override async put(key: string, value: string | ArrayBuffer | ArrayBufferView): Promise<void> {
    if (this.objects.has(key)) throw new Error(`WORM: ${key} is locked`);
    await super.put(key, value);
  }
}

describe("Gate T-63 — a restored backup cannot bring back a takedown or a revoked key (DATA-05 / OPS-03)", () => {
  it("replays the journal over an old backup, then serves only what may still be served", async () => {
    const ctx = createEphemeralSigningContext();
    const kept = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);
    const removed = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[1]!);

    // After the backup was taken, one page was taken down. The journal entry is locked.
    const journal = new WormBucket();
    const takedown = nextTombstones(TOMBSTONES.baseline, {
      path: removed.page.urlPath,
      reason: "court order",
      sequence: 1,
      nowUtc: parseUtcTimestamp("2026-12-21T11:00:00Z"),
    });
    await journal.put("journal/tombstone-1.json", canonicalJson(takedown.journalEntry));
    await assert.rejects(() => journal.put("journal/tombstone-1.json", "{}"), /WORM/);

    // Restore the old backup, which still holds both pages and no takedown record.
    const edge = createEdge(ctx);
    for (const { page, compiled } of [kept, removed]) edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
    edge.manifests.add(
      manifestPayload(
        TEST_AD_BOOT,
        Object.fromEntries(
          [kept, removed].map(({ page, compiled }) => [
            page.urlPath,
            {
              plane: page.plane,
              cohort: page.cohort,
              compositeHashSha256: compiled.compositeHashSha256,
              htmlSha256: compiled.htmlSha256,
              monetization: "signed_ads" as const,
            },
          ]),
        ),
      ),
      60,
    );
    const get = (urlPath: string) => handleWorkerFetch(edgeRequest(urlPath), edge.env);
    assert.equal((await get(removed.page.urlPath)).status, 200, "without the replay the page would return");

    // Replay the journal before opening traffic.
    let state = TOMBSTONES.baseline;
    for (const [key, text] of journal.objects) {
      const entry = JSON.parse(text) as WormJournalEntry;
      const replayed = nextTombstones(state, { path: entry.urlPath, reason: entry.reason, sequence: entry.sequence, nowUtc: entry.recordedAtUtc });
      assert.equal(replayed.payload.tombstones[entry.urlPath]!.journalEntrySha256, computeRawSha256Hex(text), `${key} replays to the same hash`);
      state = replayed.payload;
    }
    edge.tombstones.add(state);

    const gone = await get(removed.page.urlPath);
    assert.equal(gone.status, 410);
    assert.ok(!(await gone.text()).includes("adsbygoogle"));
    const live = await get(kept.page.urlPath);
    assert.equal(live.status, 200);
    assert.ok((await live.text()).includes("adsbygoogle"));

    // A key revoked since the backup cannot sign for ads again.
    const [key] = ctx.registryDocument.keys;
    const current = mintRegistry(ctx, {
      ...ctx.registryDocument,
      sequence: 2,
      keys: [{ ...key!, revokedAt: parseUtcTimestamp("2026-12-21T09:30:00Z") }],
    });
    const recompiled = kept.recompile({ keyRegistry: current });
    assert.equal(recompiled.verification.status === "rejected" && recompiled.verification.reason, "key_revoked");
    assert.equal(recompiled.adSlotsEmitted, 0);
  });

  it("fails closed when restored page bytes, manifests, tombstones, or WORM journal hashes are tampered", async () => {
    const ctx = createEphemeralSigningContext();
    const kept = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);
    const slug = kept.page.calculator!.slug;
    const frameHtml = "<!DOCTYPE html><title>calc</title>";

    // 1. Tampered restored page bytes -> 0 ads + ads_refused security event.
    const edge = createEdge(ctx);
    edge.html.objects.set(urlPathToR2HtmlKey(kept.page.urlPath), kept.compiled.html.replace("</h1>", " tampered</h1>"));
    edge.html.objects.set(`tools/calc/${slug}/frame.html`, frameHtml);
    edge.manifests.add(
      manifestPayload(
        TEST_AD_BOOT,
        {
          [kept.page.urlPath]: {
            plane: kept.page.plane,
            cohort: kept.page.cohort,
            compositeHashSha256: kept.compiled.compositeHashSha256,
            htmlSha256: kept.compiled.htmlSha256,
            monetization: "signed_ads",
          },
        },
        { [slug]: computeRawSha256Hex(frameHtml) },
      ),
      60,
    );
    const tamperedPage = await handleWorkerFetch(edgeRequest(kept.page.urlPath), edge.env);
    assert.equal(tamperedPage.status, 200);
    assert.ok(!(await tamperedPage.text()).includes("adsbygoogle"));
    assert.ok(edge.logs.some((line) => line.includes('"kind":"ads_refused"')));

    // 2. Tampered restored edge manifest -> fails closed (0 ads).
    edge.html.objects.set(urlPathToR2HtmlKey(kept.page.urlPath), kept.compiled.html);
    const manifestKey = [...edge.control.objects.keys()].find((k) => k.startsWith("edge-manifest/"))!;
    const rawManifest = JSON.parse(edge.control.objects.get(manifestKey)!) as Record<string, unknown>;
    edge.control.objects.set(manifestKey, JSON.stringify({ ...rawManifest, sequence: 99 }));
    const edgeWithBadManifest = createEdge(ctx);
    edgeWithBadManifest.html.objects.set(urlPathToR2HtmlKey(kept.page.urlPath), kept.compiled.html);
    edgeWithBadManifest.control.objects.set(manifestKey, edge.control.objects.get(manifestKey)!);
    const badManifestRes = await handleWorkerFetch(edgeRequest(kept.page.urlPath), edgeWithBadManifest.env);
    assert.equal(badManifestRes.status, 200);
    assert.ok(!(await badManifestRes.text()).includes("adsbygoogle"));

    // 3. Tampered restored tombstone control record -> fails closed with 503.
    const badTombstoneEdge = createEdge(ctx);
    badTombstoneEdge.html.objects.set(urlPathToR2HtmlKey(kept.page.urlPath), kept.compiled.html);
    const rec = badTombstoneEdge.tombstones.add({
      tombstones: {
        [kept.page.urlPath]: { removedAtUtc: "2026-12-21T11:00:00Z", reason: "court order", journalEntrySha256: "a".repeat(64) },
      },
    });
    badTombstoneEdge.tombstones.store({ ...rec, payload: { tombstones: {} } });
    const badTombstoneRes = await handleWorkerFetch(edgeRequest(kept.page.urlPath), badTombstoneEdge.env);
    assert.equal(badTombstoneRes.status, 503);
    assert.ok(!(await badTombstoneRes.text()).includes("adsbygoogle"));

    // 4. Tampered WORM journal entry cannot match the recorded journalEntrySha256, and replayed tool takedown also 410s its calculator iframe.
    const takedown = nextTombstones(TOMBSTONES.baseline, {
      path: kept.page.urlPath,
      reason: "court order",
      sequence: 1,
      nowUtc: parseUtcTimestamp("2026-12-21T11:00:00Z"),
    });
    const recordedHash = takedown.payload.tombstones[kept.page.urlPath]!.journalEntrySha256;
    const tamperedJournal = canonicalJson({ ...takedown.journalEntry, reason: "altered" });
    assert.notEqual(computeRawSha256Hex(tamperedJournal), recordedHash);
    edge.tombstones.add(takedown.payload);
    assert.equal((await handleWorkerFetch(edgeRequest(`/tools/calc/${slug}/frame.html`), edge.env)).status, 410);
  });
});
