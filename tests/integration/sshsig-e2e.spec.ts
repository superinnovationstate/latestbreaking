/**
 * The hardware path end to end, checked by the real `ssh-keygen -Y verify` (SPEC_AMENDMENT A4).
 * A software key stands in for the security key, so no private key touches the disk.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findPreregistrationProblem, loadVerifiedKeyRegistry, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import {
  parseUtcTimestamp,
  R3_0_PAGE_SIGN_PURPOSE,
  R3_10_CONTROL_NAMESPACE,
  type PageSignatureEnvelope,
} from "../../packages/contracts/src/types.ts";
import { buildPageSigningMessage } from "../../packages/signing/canonical.ts";
import { preparePageSigningFields, verifyPageSignature } from "../../packages/signing/src/verify.ts";
import { buildCeremonyDocuments, installCeremonyDocuments } from "../../scripts/owner-key-ceremony.ts";
import { compileAndSignPage, createEphemeralSigningContext } from "../helpers/signingFixture.ts";
import { createSoftwareSecurityKey } from "../helpers/softwareSk.ts";

const CEREMONY = parseUtcTimestamp("2026-12-21T09:00:00Z");
const LATER = parseUtcTimestamp("2026-12-21T10:00:00Z");

describe("Owner ceremony, registry and page signing with real SSHSIG signatures", () => {
  it("installs a registry that verifies from disk, then verifies a page signed by the same key", () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lb-ceremony-"));
    try {
      for (const dir of ["trust", "step0"]) fs.mkdirSync(path.join(repoRoot, dir));
      for (const file of ["trust/editors.allowed_signers", "step0/PREREGISTRATION.json"]) fs.copyFileSync(file, path.join(repoRoot, file));
      const preregistration: unknown = JSON.parse(fs.readFileSync("step0/PREREGISTRATION.json", "utf8"));
      const primary = createSoftwareSecurityKey();
      const backup = createSoftwareSecurityKey();
      const identity = { editorId: "owner", principal: "owner@latestbreaking.test", preregistration, nowUtc: CEREMONY };
      assert.throws(
        () => buildCeremonyDocuments({ ...identity, primaryPublicKey: primary.publicKeyLine, backupPublicKey: primary.publicKeyLine }),
        /same key/,
      );
      assert.throws(
        () => buildCeremonyDocuments({ ...identity, primaryPublicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAInvalid", backupPublicKey: backup.publicKeyLine }),
        /not a valid sk-ssh-ed25519/,
      );
      assert.throws(
        () => buildCeremonyDocuments({ ...identity, principal: "bad principal!", primaryPublicKey: primary.publicKeyLine, backupPublicKey: backup.publicKeyLine }),
        /Invalid principal/,
      );
      const fractionalNow = parseUtcTimestamp("2026-12-21T09:00:00.456Z");
      const documents = buildCeremonyDocuments({ ...identity, nowUtc: fractionalNow, primaryPublicKey: `${primary.publicKeyLine}\r\n`, backupPublicKey: backup.publicKeyLine });
      assert.match(documents.registry.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, "ceremony timestamps use whole seconds");
      assert.match(documents.registry.keys[0]!.notBefore, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, "notBefore uses whole seconds");
      const install = (signer: typeof primary, flags?: number): void =>
        installCeremonyDocuments({
          repoRoot,
          documents,
          registrySignatureArmor: signer.sign(documents.registryMessage, R3_10_CONTROL_NAMESPACE, flags),
          preregistrationSignatureArmor: signer.sign(documents.preregistrationMessage, R3_10_CONTROL_NAMESPACE, flags),
          nowUtc: CEREMONY,
        });

      // A refused signature leaves the trust files alone.
      assert.throws(() => install(backup), /ssh-keygen -Y verify failed/);
      assert.throws(() => install(primary, 0x01), /fido_uv_missing/);
      // Each signature is checked on its own: one good one does not cover for the other.
      const armor = (signer: typeof primary, message: Buffer): string => signer.sign(message, R3_10_CONTROL_NAMESPACE);
      for (const [registrySigner, preregistrationSigner, refused] of [
        [backup, primary, /Key registry signature refused/],
        [primary, backup, /Pre-registration signature refused/],
      ] as const) {
        assert.throws(
          () =>
            installCeremonyDocuments({
              repoRoot,
              documents,
              registrySignatureArmor: armor(registrySigner, documents.registryMessage),
              preregistrationSignatureArmor: armor(preregistrationSigner, documents.preregistrationMessage),
              nowUtc: CEREMONY,
            }),
          refused,
        );
      }
      assert.deepEqual(fs.readdirSync(path.join(repoRoot, "trust")), ["editors.allowed_signers"]);

      // Even if editors.allowed_signers lacks a trailing newline, installCeremonyDocuments starts cleanly on a new line.
      const allowedPath = path.join(repoRoot, "trust", "editors.allowed_signers");
      fs.writeFileSync(allowedPath, fs.readFileSync(allowedPath, "utf8").trimEnd(), "utf8");
      install(primary);
      assert.ok(fs.readFileSync(allowedPath, "utf8").includes(`\nowner@latestbreaking.test namespaces=`));
      assert.equal(findPreregistrationProblem(repoRoot), null);
      const loaded = loadVerifiedKeyRegistry(path.join(repoRoot, "trust"), LATER);
      assert.ok(loaded.status === "verified", loaded.status === "unavailable" ? loaded.detail : "");
      for (const file of ["trust/key_registry.json", "trust/key_registry.sig.json", "trust/owner_root.json"]) {
        const bytes = fs.readFileSync(path.join(repoRoot, file));
        assert.ok(bytes[0] === 0x7b && !bytes.includes(0x0d), `${file} must be LF with no BOM`);
      }

      // Sign a page with the hardware key.
      const { page, compiled } = compileAndSignPage(createEphemeralSigningContext(), WAVE1_UTILITY_PAGES[0]!);
      assert.ok(page.attribution.kind === "named");
      const fields = preparePageSigningFields({
        ...page,
        renderedHtml: compiled.html,
        sameOriginAssets: [],
        keyId: "owner-primary-yk1",
        editorId: "owner",
        authorId: page.attribution.authorId,
        reviewerId: page.attribution.reviewerId,
        signedAt: LATER,
      });
      const verifyWith = (signature: string, change: Partial<PageSignatureEnvelope> = {}) =>
        verifyPageSignature({
          ...page,
          renderedHtml: compiled.html,
          sameOriginAssets: [],
          envelope: { schemaVersion: 1, algorithm: "ed25519-sk-fido-up-uv", ...fields, signature, ...change },
          keyRegistry: loaded.registry,
          nowUtc: LATER,
        });
      const message = buildPageSigningMessage(fields);
      const good = verifyWith(primary.sign(message, R3_0_PAGE_SIGN_PURPOSE));
      assert.equal(good.status, "verified", good.status === "rejected" ? good.detail : "");
      assert.equal(verifyWith(backup.sign(message, R3_0_PAGE_SIGN_PURPOSE)).status, "rejected", "signed by a different key");
      assert.equal(verifyWith(primary.sign(Buffer.from("other"), R3_0_PAGE_SIGN_PURPOSE)).status, "rejected", "signed another message");
      assert.equal(verifyWith(primary.sign(message, R3_10_CONTROL_NAMESPACE)).status, "rejected", "signed for another purpose");

      // An edited registry no longer matches its signature.
      const registryFile = path.join(repoRoot, "trust", "key_registry.json");
      fs.writeFileSync(registryFile, fs.readFileSync(registryFile, "utf8").replace('"editorId": "owner"', '"editorId": "mallory"'));
      assert.equal(loadVerifiedKeyRegistry(path.join(repoRoot, "trust"), LATER).status, "unavailable");
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});
