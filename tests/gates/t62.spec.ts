import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSite, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import {
  parseUtcTimestamp,
  R3_0_PAGE_SIGN_PURPOSE,
  type PageAttribution,
  type PageSignatureEnvelope,
  type VerificationFailureReason,
} from "../../packages/contracts/src/types.ts";
import { buildPageSigningMessage, computeRawSha256Hex, type PageSigningFields } from "../../packages/signing/canonical.ts";
import { parseSshSigFidoFlags } from "../../packages/signing/src/sshsig.ts";
import {
  preparePageSigningFields,
  signPageFieldsRfc8032,
  verifyPageSignature,
  type VerifyPageSignatureParams,
} from "../../packages/signing/src/verify.ts";
import { compileAndSignPage, createEphemeralSigningContext, mintRegistry } from "../helpers/signingFixture.ts";
import { createSoftwareSecurityKey } from "../helpers/softwareSk.ts";

const ctx = createEphemeralSigningContext();
const { page, fields, envelope, compiled } = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);
const base: VerifyPageSignatureParams = {
  urlPath: page.urlPath,
  plane: page.plane,
  cohort: page.cohort,
  sensitiveEvent: "none",
  attribution: page.attribution,
  renderedHtml: compiled.html,
  sameOriginAssets: [],
  envelope,
  keyRegistry: ctx.keyRegistry,
  nowUtc: ctx.nowUtc,
};
const verify = (change: Partial<VerifyPageSignatureParams>) => verifyPageSignature({ ...base, ...change });
/** A genuine signature over changed fields: what a holder of the editor key could make. */
const signed = (change: Partial<PageSigningFields>): PageSignatureEnvelope =>
  signPageFieldsRfc8032({ ...fields, ...change }, ctx.editor.privateKey);

function assertRejected(name: string, change: Partial<VerifyPageSignatureParams>, reason: VerificationFailureReason): void {
  const outcome = verify(change);
  assert.equal(outcome.status, "rejected", name);
  assert.equal(outcome.status === "rejected" && outcome.reason, reason, name);
}

describe("Gate T-62 — every signature failure means no ads (R3.0 / R3.10 / SIG-02 / SIG-06 / CRIT-03)", () => {
  it("accepts the untouched page", () => {
    assert.equal(verify({}).status, "verified");
  });

  it("binds every signed field: changing any of them after signing breaks the signature", () => {
    const changes: Partial<PageSigningFields> = {
      urlPath: "/tools/other",
      plane: "editorial_dispatch",
      cohort: "news",
      compositeHashSha256: "0".repeat(64),
      sensitiveEvent: "active",
      editorId: "editor-2",
      authorId: "author-2",
      reviewerId: "reviewer-2",
      keyId: "editor-test-2",
      signedAt: parseUtcTimestamp("2026-12-21T09:30:00Z"),
      nonce: Buffer.alloc(16, 7).toString("base64url"),
    };
    assert.deepEqual([...Object.keys(changes), "purpose"].sort(), Object.keys(fields).sort(), "a signed field has no test");
    const original = buildPageSigningMessage(fields);
    for (const [key, value] of Object.entries(changes)) {
      assert.ok(!buildPageSigningMessage({ ...fields, [key]: value }).equals(original), `${key} is not in the signed message`);
      assert.equal(verify({ envelope: { ...envelope, [key]: value } }).status, "rejected", key);
    }
  });

  it("signs one JSON record with the purpose, the full address and sensitiveEvent false (R3.0)", () => {
    const record = {
      authorId: "author-1",
      cohort: "utility",
      contentHash: fields.compositeHashSha256,
      editorId: "editor-1",
      keyId: ctx.editorKeyId,
      nonce: fields.nonce,
      plane: "utility_reference",
      purpose: "latestbreaking/r3.0/sign",
      reviewerId: "reviewer-1",
      sensitiveEvent: false,
      signedAt: ctx.nowUtc,
      url: `https://latestbreaking.com${page.urlPath}`,
      v: 1,
    };
    assert.equal(buildPageSigningMessage(fields).toString("utf8"), JSON.stringify(record), "sorted keys and no spaces");
  });

  it("covers every frame, script and stylesheet a page loads from this site, with the hash of the built file (R3.0)", async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t62-"));
    try {
      const site = await buildSite({ repoRoot: process.cwd(), outDir: out });
      const loads = (html: string, base: string): string[] =>
        [...html.matchAll(/<(?:iframe|script|link rel="stylesheet")(?:\s[^>]*?)?\s(?:src|href)="([^"]+)"/g)].map((m) => new URL(m[1]!, base).pathname);
      let covered = 0;
      for (const entry of site.manifest.pages) {
        const address = `https://latestbreaking.com${entry.urlPath}`;
        const frames = loads(fs.readFileSync(path.join(site.htmlDir, entry.htmlObjectKey), "utf8"), address);
        const loaded = [...frames, ...frames.flatMap((f) => loads(fs.readFileSync(path.join(site.htmlDir, f), "utf8"), `https://latestbreaking.com${f}`))];
        assert.deepEqual(entry.sameOriginAssets.map((a) => a.path).sort(), loaded.sort(), entry.urlPath);
        for (const asset of entry.sameOriginAssets) {
          const file = path.join(asset.path.endsWith(".html") ? site.htmlDir : site.assetsDir, asset.path);
          assert.equal(asset.sha256, computeRawSha256Hex(fs.readFileSync(file)), asset.path);
          covered++;
        }
      }
      assert.equal(covered, 90, "a frame, a script and a stylesheet for each of 30 calculators");
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it("names the reason for each rejection", () => {
    assertRejected("no signature", { envelope: null }, "missing_signature");
    assertRejected("forged bytes", { envelope: { ...envelope, signature: Buffer.alloc(64, 0xff).toString("base64") } }, "invalid_signature");
    assertRejected("short signature", { envelope: { ...envelope, signature: "AAAA" } }, "invalid_signature");
    assertRejected("nonce changed", { envelope: { ...envelope, nonce: Buffer.alloc(16, 1).toString("base64url") } }, "invalid_signature");
    assertRejected("short nonce", { envelope: signed({ nonce: "c2hvcnQ" }) }, "invalid_signature");
    assertRejected("wrong purpose", { envelope: { ...envelope, purpose: "x" as typeof R3_0_PAGE_SIGN_PURPOSE } }, "wrong_purpose");
    assertRejected("moved to another URL", { urlPath: "/tools/payroll-withholding-tables" }, "wrong_url");
    assertRejected("ad-free plane", { plane: "fact_sheet" }, "non_monetizable_plane");
    assertRejected("signed for another plane", { envelope: signed({ plane: "editorial_dispatch" }) }, "wrong_plane");
    assertRejected("signed for another cohort", { envelope: signed({ cohort: "news" }) }, "wrong_cohort");
    assertRejected("plane and cohort disagree", { cohort: "news" }, "wrong_cohort");
    assertRejected("page bytes changed", { renderedHtml: compiled.html.replace("</main>", " </main>") }, "hash_mismatch");
    assertRejected("sensitiveEvent missing", { sensitiveEvent: undefined }, "missing_sensitive_event_declaration");
    assertRejected("sensitiveEvent active", { sensitiveEvent: "active" }, "sensitive_event_active");
    assertRejected("sensitiveEvent signed as active", { envelope: signed({ sensitiveEvent: "active" }) }, "sensitive_event_active");
    assertRejected("kill-switch, whole site", { killSwitch: { globalKill: true, suppressedUrlPaths: [] } }, "kill_switch_active");
    assertRejected("kill-switch, this page", { killSwitch: { globalKill: false, suppressedUrlPaths: [page.urlPath] } }, "kill_switch_active");
  });

  it("checks the key against the owner-signed registry", () => {
    const key = ctx.registryDocument.keys[0]!;
    const registryWith = (change: Partial<typeof key>) => mintRegistry(ctx, { ...ctx.registryDocument, keys: [{ ...key, ...change }] });
    assertRejected("no registry", { keyRegistry: null }, "registry_error");
    assertRejected("a copied registry", { keyRegistry: { ...ctx.keyRegistry } }, "registry_error");
    assertRejected("unknown key", { envelope: signed({ keyId: "nobody" }) }, "unknown_key");
    assertRejected("revoked key", { keyRegistry: registryWith({ revokedAt: parseUtcTimestamp("2026-12-21T10:00:00Z") }) }, "key_revoked");
    assertRejected("key of another editor", { keyRegistry: registryWith({ editorId: "editor-2" }) }, "invalid_signature");
    assertRejected("key not active yet", { nowUtc: parseUtcTimestamp("2026-12-21T09:09:59Z") }, "key_not_yet_active");
    assertRejected("signed before the key was active", { envelope: signed({ signedAt: parseUtcTimestamp("2026-12-21T09:05:00Z") }) }, "key_not_yet_active");
    assertRejected("signed in the future", { envelope: signed({ signedAt: parseUtcTimestamp("2026-12-21T11:00:00Z") }) }, "signed_in_future");
    assertRejected("algorithm differs from the registry", { envelope: { ...envelope, algorithm: "ed25519-sk-fido-up-uv" } }, "invalid_signature");
  });

  it("requires a named author and a different named reviewer, both signed (R3.13)", () => {
    assert.ok(page.attribution.kind === "named");
    const named: Extract<PageAttribution, { kind: "named" }> = page.attribution;
    assertRejected("no byline", { attribution: { kind: "pending" } }, "attribution_pending");
    assertRejected("same ID", { attribution: { ...named, reviewerId: " AUTHOR-1 " } }, "self_review_forbidden");
    assertRejected("same person, two IDs", { attribution: { ...named, reviewerName: "test author" } }, "self_review_forbidden");
    assertRejected("reviewer changed after signing", { attribution: { ...named, reviewerId: "reviewer-2" } }, "attribution_mismatch");
  });

  it("requires touch and PIN on every hardware signature, then OpenSSH's own check (CRIT-03)", () => {
    const hardwareKey = createSoftwareSecurityKey();
    const row = { ...ctx.registryDocument.keys[0]!, algorithm: "ed25519-sk-fido-up-uv", publicKey: hardwareKey.publicKeyLine } as const;
    const keyRegistry = mintRegistry(ctx, { ...ctx.registryDocument, signing_mode: "ed25519-sk-fido-up-uv", keys: [row] });
    const message = buildPageSigningMessage(fields);
    const check = (flags: number, sshSaysValid: boolean, namespace: string = R3_0_PAGE_SIGN_PURPOSE) =>
      verify({
        keyRegistry,
        envelope: { ...envelope, algorithm: "ed25519-sk-fido-up-uv", signature: hardwareKey.sign(message, namespace, flags) },
        sshKeygenVerify: () => sshSaysValid,
      });
    const reasonOf = (outcome: ReturnType<typeof check>) => (outcome.status === "rejected" ? outcome.reason : outcome.status);
    assert.equal(reasonOf(check(0x05, true)), "verified");
    assert.equal(reasonOf(check(0x00, true)), "fido_up_missing");
    assert.equal(reasonOf(check(0x01, true)), "fido_uv_missing");
    assert.equal(reasonOf(check(0x04, true)), "fido_up_missing");
    assert.equal(reasonOf(check(0x05, false)), "invalid_signature");
    assert.equal(reasonOf(check(0x05, true, "latestbreaking/r3.10/control")), "wrong_purpose");
    assert.throws(() => parseSshSigFidoFlags("-----BEGIN SSH SIGNATURE-----\nU1NIU0lH\n-----END SSH SIGNATURE-----"), /SSHSIG/);
    // OpenSSH stops reading at the end marker, and Node skips characters that are not base64. Neither may hide anything here.
    const armor = hardwareKey.sign(message, R3_0_PAGE_SIGN_PURPOSE);
    const bytes = Buffer.from(armor.replace(/-----.*-----/g, ""), "base64");
    const wrap = (content: Buffer): string => `-----BEGIN SSH SIGNATURE-----\n${content.toString("base64")}\n-----END SSH SIGNATURE-----\n`;
    assert.equal(parseSshSigFidoFlags(wrap(bytes)).flags, 0x05);
    // Where the signature starts: its type, its 64 bytes, the flags and the counter. Its length stands right before it.
    const inner = bytes.length - (4 + 26 + 4 + 64 + 5);
    const longer = Buffer.concat([bytes, Buffer.from([0x05])]);
    longer.writeUInt32BE(longer.readUInt32BE(inner - 4) + 1, inner - 4);
    for (const [name, bad] of [
      ["text before the block", `x\n${armor}`],
      ["a second block", armor + armor],
      ["a character that is not base64", armor.replace("\nU1NI", "\nU1*NI")],
      ["bytes after the signature", wrap(Buffer.concat([bytes, Buffer.from([0x05])]))],
      ["bytes after the counter", wrap(longer)],
    ] as const) {
      assert.throws(() => parseSshSigFidoFlags(bad), /SSHSIG|counter/, name);
    }
  });

  it("never signs the same bytes twice", () => {
    const input = { ...fields, renderedHtml: compiled.html, sameOriginAssets: [] };
    assert.notEqual(preparePageSigningFields(input).nonce, preparePageSigningFields(input).nonce);
  });

  it("rejects impossible calendar dates and malformed nowUtc without bypassing revocation or notBefore", async () => {
    const { parseDayInAdsenseTz, parseDeskLocalDate } = await import("../../packages/contracts/src/types.ts");
    assert.throws(() => parseUtcTimestamp("2026-02-30T00:00:00Z"), /Invalid calendar date/);
    assert.throws(() => parseUtcTimestamp("2026-12-21T24:00:00Z"), /Invalid calendar date/);
    assert.throws(() => parseDayInAdsenseTz("2026-02-29"), /Invalid DayInAdsenseTz/);
    assert.throws(() => parseDeskLocalDate("2026-04-31"), /Invalid DeskLocalDate/);
    assert.doesNotThrow(() => parseDayInAdsenseTz("2024-02-29"));

    // Even when a key is revoked, a malformed nowUtc must NEVER bypass revocation via NaN comparison
    const key = ctx.registryDocument.keys[0]!;
    const revokedRegistry = mintRegistry(ctx, {
      ...ctx.registryDocument,
      keys: [{ ...key, revokedAt: parseUtcTimestamp("2026-12-21T09:50:00Z") }],
    });
    assertRejected(
      "malformed nowUtc on revoked key",
      { keyRegistry: revokedRegistry, nowUtc: "not-a-timestamp" as ReturnType<typeof parseUtcTimestamp> },
      "invalid_signature",
    );
  });
});
