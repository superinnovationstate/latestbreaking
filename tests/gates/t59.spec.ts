import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  controlObjectKey,
  EDGE_MANIFEST,
  foldControlRecords,
  KILL_SHEET,
  sequenceFromControlObjectKey,
  TOMBSTONES,
  type FoldableRecord,
  type KillSheetPayload,
} from "../../packages/contracts/src/controlPlane.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/types.ts";
import { signControlRecordRfc8032, verifyControlRecord } from "../../packages/signing/src/controlRecord.ts";
import { signOwnerDocumentRfc8032, KEY_REGISTRY_PURPOSE, verifyKeyRegistry } from "../../packages/signing/src/keyRegistry.ts";
import { createEphemeralSigningContext, mintRegistry } from "../helpers/signingFixture.ts";

const P256_PUBLIC_KEY = crypto.generateKeyPairSync("ec", { namedCurve: "P-256", publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }).publicKey;

describe("Gate T-59 — R3.10 Control Records: Signature, Monotonic Sequence Anti-Replay & Asymmetric 10m/0s Delay (SIG-10)", () => {
  it("rejects unsigned, forged, replayed, out-of-sequence, and pre-10-min risk-increasing control records", () => {
    const ctx = createEphemeralSigningContext();
    const signedAt = parseUtcTimestamp("2026-12-21T10:00:00Z");
    const validNotBefore = parseUtcTimestamp("2026-12-21T10:10:00Z"); // +600s
    const tooEarlyNotBefore = parseUtcTimestamp("2026-12-21T10:05:00Z"); // +300s (< 600s)
    const beforeEffective = parseUtcTimestamp("2026-12-21T10:09:59Z");
    const afterEffective = parseUtcTimestamp("2026-12-21T10:10:00Z");

    // 1. Unsigned
    const rUnsigned = verifyControlRecord({
      record: null,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 0,
      nowUtc: afterEffective,
    });
    assert.equal(rUnsigned.status, "rejected");
    assert.equal(rUnsigned.reason, "unsigned");

    // 2. Risk-increasing record with valid +600s delay
    const rec1 = signControlRecordRfc8032({
      purpose: "latestbreaking/r3.10/key-registry",
      sequence: 1,
      signedAt,
      notBefore: validNotBefore,
      riskDirection: "risk_increasing",
      payload: { action: "add_key", keyId: "editor-2" },
      keyId: "owner-control-1",
      ownerPrivateKeyPem: ctx.owner.privateKey,
    });

    // Rejected BEFORE notBefore (t = 10:09:59Z)
    const preDelay = verifyControlRecord({
      record: rec1,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 0,
      nowUtc: beforeEffective,
    });
    assert.equal(preDelay.status, "rejected");
    assert.equal(preDelay.reason, "not_yet_effective");

    // Accepted AT notBefore (t = 10:10:00Z)
    const accepted = verifyControlRecord({
      record: rec1,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 0,
      nowUtc: afterEffective,
    });
    assert.equal(accepted.status, "accepted");

    // 3. Replayed sequence (lastAppliedSequence already 1) -> rejected
    const replayed = verifyControlRecord({
      record: rec1,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 1,
      nowUtc: afterEffective,
    });
    assert.equal(replayed.status, "rejected");
    assert.equal(replayed.reason, "replay_or_out_of_sequence");

    // 4. Forged payload -> rejected
    const forged = { ...rec1, payload: { action: "add_key", keyId: "attacker-key" } };
    const rForged = verifyControlRecord({
      record: forged,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 0,
      nowUtc: afterEffective,
    });
    assert.equal(rForged.status, "rejected");
    assert.equal(rForged.reason, "invalid_signature");

    // 5. Risk-increasing record declaring < 600s delay -> rejected even after notBefore
    const shortDelayRec = signControlRecordRfc8032({
      purpose: "latestbreaking/r3.10/sensitive-event-clear",
      sequence: 2,
      signedAt,
      notBefore: tooEarlyNotBefore,
      riskDirection: "risk_increasing",
      payload: { urlPath: "/news/cpi-november-2026" },
      keyId: "owner-control-1",
      ownerPrivateKeyPem: ctx.owner.privateKey,
    });
    const rShort = verifyControlRecord({
      record: shortDelayRec,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 1,
      nowUtc: afterEffective,
    });
    assert.equal(rShort.status, "rejected");
    assert.equal(rShort.reason, "insufficient_activation_delay");
  });

  it("applies risk-decreasing kill-sheet and key-revocation control records IMMEDIATELY (0s delay)", () => {
    const ctx = createEphemeralSigningContext();
    const now = parseUtcTimestamp("2026-12-21T10:00:00Z");

    const killRec = signControlRecordRfc8032({
      purpose: "latestbreaking/r3.10/kill-sheet",
      sequence: 1,
      signedAt: now,
      notBefore: now,
      riskDirection: "risk_decreasing",
      payload: { globalKilled: true, killedPaths: [], reason: "Emergency ad-safety drill" },
      keyId: "owner-control-1",
      ownerPrivateKeyPem: ctx.owner.privateKey,
    });

    const verified = verifyControlRecord({
      record: killRec,
      ownerPublicKeyPem: ctx.owner.publicKey,
      lastAppliedSequence: 0,
      nowUtc: now,
    });
    assert.equal(verified.status, "accepted");
  });

  it("names records so that a bounded listing returns the newest first, and rejects any other name", () => {
    const keys = [1, 9, 10, 11, 200].map((n) => controlObjectKey("kill-sheet/", n));
    assert.deepEqual([...keys].sort(), keys.toReversed());
    for (const key of keys) assert.equal(controlObjectKey("kill-sheet/", sequenceFromControlObjectKey("kill-sheet/", key)!), key);
    for (const bad of ["kill-sheet/latest.json", "kill-sheet/0000000000-1.json", "tombstones/9999999998-1.json"]) {
      assert.equal(sequenceFromControlObjectKey("kill-sheet/", bad), null, bad);
    }
    assert.throws(() => controlObjectKey("kill-sheet/", 0), RangeError);
  });

  it("folds records by comparing states, so a mislabelled lift still waits 10 minutes", () => {
    const T0 = Date.parse("2026-12-21T10:00:00Z");
    const MIN = 60_000;
    const kill = (sequence: number, globalKilled: boolean, killedPaths: string[], delayMin: number, label?: "risk_decreasing"): FoldableRecord<KillSheetPayload> => ({
      sequence,
      signedAtMs: T0,
      notBeforeMs: T0 + delayMin * MIN,
      riskDirection: label ?? (delayMin > 0 ? "risk_increasing" : "risk_decreasing"),
      payload: { globalKilled, killedPaths, reason: "test" },
    });
    const fold = (records: FoldableRecord<KillSheetPayload>[], atMin: number) =>
      foldControlRecords({ recordsOldestFirst: records, baseline: KILL_SHEET.baseline, increasesRisk: KILL_SHEET.increasesRisk, nowMs: T0 + atMin * MIN });

    assert.equal(fold([], 0)?.globalKilled, true, "no record means no ads");
    assert.equal(fold([kill(1, false, [], 10)], 9)?.globalKilled, true);
    assert.equal(fold([kill(1, false, [], 10)], 10)?.globalKilled, false);
    assert.equal(fold([kill(1, false, [], 0, "risk_decreasing")], 60)?.globalKilled, true, "a lift with no delay never applies");
    const open = kill(1, false, [], 10);
    assert.equal(fold([open, kill(2, true, [], 0)], 10)?.globalKilled, true, "a kill applies at once");
    assert.deepEqual(fold([open, kill(2, false, ["/a"], 0), kill(3, false, [], 0, "risk_decreasing")], 60)?.killedPaths, ["/a"]);
    // The oldest visible record is a pending lift and what it replaces is out of sight.
    assert.equal(fold([kill(5, false, [], 10)], 5), null);
    assert.equal(fold([kill(5, false, [], 10)], 10)?.globalKilled, false);
  });

  it("knows which changes raise risk for each kind of record", () => {
    const entry = { removedAtUtc: "2026-12-21T10:00:00Z", reason: "x", journalEntrySha256: "a".repeat(64) };
    assert.equal(TOMBSTONES.increasesRisk({ tombstones: { "/a": entry } }, { tombstones: {} }), true);
    assert.equal(TOMBSTONES.increasesRisk({ tombstones: { "/a": entry } }, { tombstones: { "/a": entry, "/b": entry } }), false);
    const page = (monetization: "signed_ads" | "ad_free") => ({
      ...EDGE_MANIFEST.baseline,
      pages: { "/tools/a": { plane: "utility_reference", cohort: "utility", compositeHashSha256: "", htmlSha256: "", monetization } as const },
    });
    assert.equal(EDGE_MANIFEST.increasesRisk(EDGE_MANIFEST.baseline, page("signed_ads")), true);
    assert.equal(EDGE_MANIFEST.increasesRisk(EDGE_MANIFEST.baseline, page("ad_free")), false);
    assert.equal(EDGE_MANIFEST.increasesRisk(page("signed_ads"), page("signed_ads")), false);
  });

  it("accepts a key registry only when the owner signed it, it is current, and new keys wait 10 minutes", () => {
    const ctx = createEphemeralSigningContext();
    const document = ctx.registryDocument;
    assert.equal(mintRegistry(ctx, document).keys.length, 1);
    const attempt = (over: Partial<Parameters<typeof verifyKeyRegistry>[0]>) => {
      const doc = over.document ?? document;
      return verifyKeyRegistry({
        document: doc,
        signature: signOwnerDocumentRfc8032(KEY_REGISTRY_PURPOSE, doc, ctx.owner.privateKey),
        ownerRoot: ctx.ownerRoot,
        minimumSequence: 1,
        nowUtc: ctx.nowUtc,
        ...over,
      });
    };
    const key = document.keys[0]!;
    const attacker = createEphemeralSigningContext();
    const cases: ReadonlyArray<[string, Partial<Parameters<typeof verifyKeyRegistry>[0]>, RegExp]> = [
      ["signed by someone else", { signature: signOwnerDocumentRfc8032(KEY_REGISTRY_PURPOSE, document, attacker.owner.privateKey) }, /signature/],
      ["signed for another purpose", { signature: signOwnerDocumentRfc8032("latestbreaking/r3.10/other", document, ctx.owner.privateKey) }, /signature/],
      ["edited after signing", { document: { ...document, sequence: 2 }, signature: signOwnerDocumentRfc8032(KEY_REGISTRY_PURPOSE, document, ctx.owner.privateKey) }, /signature/],
      ["older than the pinned floor", { minimumSequence: 2 }, /below the pinned floor/],
      ["for another owner root", { ownerRoot: attacker.ownerRoot }, /different owner root/],
      ["dated in the future", { document: { ...document, updated_at: parseUtcTimestamp("2027-01-01T00:00:00Z") } }, /future/],
      ["key without the delay", { document: { ...document, keys: [{ ...key, notBefore: parseUtcTimestamp("2026-12-21T09:09:59Z") }] } }, /activation delay/],
      ["two rows for one key", { document: { ...document, keys: [key, key] } }, /duplicate/],
      ["key of another signing mode", { document: { ...document, keys: [{ ...key, algorithm: "ed25519-sk-fido-up-uv" }] } }, /signing_mode/],
      ["key of another kind than Ed25519", { document: { ...document, keys: [{ ...key, publicKey: P256_PUBLIC_KEY }] } }, /not an Ed25519 key/],
      ["not active", { document: { ...document, status: "AWAITING_OWNER_HARDWARE_CEREMONY" } }, /status/],
    ];
    for (const [name, over, expected] of cases) {
      const outcome = attempt(over);
      assert.equal(outcome.status, "rejected", name);
      assert.match(outcome.status === "rejected" ? outcome.detail : "", expected, name);
    }

    // Non-Ed25519 owner root key and malformed nowUtc must fail closed
    const badNow = attempt({ nowUtc: "not-a-timestamp" as ReturnType<typeof parseUtcTimestamp> });
    assert.equal(badNow.status, "rejected");
  });

  it("rejects non-Ed25519 owner keys, bad schema versions, unknown riskDirection, and malformed timestamps in verifyControlRecord and verifyOwnerDocumentSignature", async () => {
    const { verifyOwnerDocumentSignature } = await import("../../packages/signing/src/keyRegistry.ts");
    const ctx = createEphemeralSigningContext();
    const signedAt = parseUtcTimestamp("2026-12-21T10:00:00Z");
    const notBefore = parseUtcTimestamp("2026-12-21T10:10:00Z");

    const ownerSig = signOwnerDocumentRfc8032(KEY_REGISTRY_PURPOSE, ctx.registryDocument, ctx.owner.privateKey);
    const badOwnerCheck = verifyOwnerDocumentSignature({
      purpose: KEY_REGISTRY_PURPOSE,
      document: ctx.registryDocument,
      signature: ownerSig,
      ownerRoot: { algorithm: "ed25519-rfc8032", publicKey: P256_PUBLIC_KEY },
    });
    assert.equal(badOwnerCheck.kind, "failed");
    assert.match(badOwnerCheck.detail, /not an Ed25519 key/);

    const rec = signControlRecordRfc8032({
      purpose: "latestbreaking/r3.10/kill-sheet",
      sequence: 1,
      signedAt,
      notBefore,
      riskDirection: "risk_increasing",
      payload: { globalKilled: false },
      keyId: "owner-control-1",
      ownerPrivateKeyPem: ctx.owner.privateKey,
    });

    const badKeyRec = verifyControlRecord({ record: rec, ownerPublicKeyPem: P256_PUBLIC_KEY, lastAppliedSequence: 0, nowUtc: notBefore });
    assert.equal(badKeyRec.status, "rejected");
    assert.match(badKeyRec.detail, /not Ed25519/);

    assert.equal(
      verifyControlRecord({
        record: { ...rec, schemaVersion: 2 as 1 },
        ownerPublicKeyPem: ctx.owner.publicKey,
        lastAppliedSequence: 0,
        nowUtc: notBefore,
      }).status,
      "rejected",
    );
    assert.equal(
      verifyControlRecord({
        record: { ...rec, riskDirection: "neutral" as "risk_increasing" },
        ownerPublicKeyPem: ctx.owner.publicKey,
        lastAppliedSequence: 0,
        nowUtc: notBefore,
      }).status,
      "rejected",
    );
    assert.equal(
      verifyControlRecord({
        record: rec,
        ownerPublicKeyPem: ctx.owner.publicKey,
        lastAppliedSequence: 0,
        nowUtc: "2026-02-30T10:10:00Z" as ReturnType<typeof parseUtcTimestamp>,
      }).status,
      "rejected",
    );
  });
});
