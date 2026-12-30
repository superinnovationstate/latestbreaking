#!/usr/bin/env node
/**
 * Owner key ceremony (R3.0 / R3.10 / SIG-03 / SPEC_AMENDMENT A4). HUMAN ONLY: never run it in CI or from an agent.
 *
 * Creates two FIDO2 keys (PIN and touch), pins the primary as the owner root, writes the first key registry,
 * and signs the registry and the Step 0 pre-registration. Files in trust/ change only after every signature
 * has verified. owner-key-ceremony.ps1 and .sh both run this file.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { PREREGISTRATION_PURPOSE, readJsonFile } from "../packages/compiler/src/trustStore.ts";
import { RISK_INCREASING_MIN_DELAY_MS } from "../packages/contracts/src/controlPlane.ts";
import {
  parseUtcTimestamp,
  R3_0_PAGE_SIGN_PURPOSE,
  R3_10_CONTROL_NAMESPACE,
  type KeyRegistryDocument,
  type KeyRegistryEntry,
  type OwnerDocumentSignature,
  type OwnerRootKey,
  type UtcTimestamp,
} from "../packages/contracts/src/types.ts";
import { buildOwnerDocumentMessage } from "../packages/signing/canonical.ts";
import {
  KEY_REGISTRY_PURPOSE,
  ownerRootFingerprint,
  verifyKeyRegistry,
  verifyOwnerDocumentSignature,
} from "../packages/signing/src/keyRegistry.ts";
import type { SshKeygenVerifyFn } from "../packages/signing/src/sshsig.ts";
import { requiredFlag, runCli } from "./lib/cli.ts";

export interface CeremonyDocuments {
  readonly ownerRoot: Extract<OwnerRootKey, { readonly algorithm: "ed25519-sk-fido-up-uv" }>;
  readonly registry: KeyRegistryDocument;
  readonly preregistration: unknown;
  readonly registryMessage: Buffer;
  readonly preregistrationMessage: Buffer;
}

const SK_PUBLIC_KEY_LINE_RE = /^sk-ssh-ed25519@openssh\.com\s+[A-Za-z0-9+/=]+(?:\s+[^\r\n]*)?$/;
const PRINCIPAL_RE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{1,127}$/;

/** Canonical whole-second RFC 3339 UTC timestamp matching trust/key_registry.schema.json. */
export function formatUtcSeconds(ms: number): UtcTimestamp {
  return parseUtcTimestamp(new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"));
}

export function buildCeremonyDocuments(params: {
  readonly editorId: string;
  readonly principal: string;
  readonly primaryPublicKey: string;
  readonly backupPublicKey: string;
  readonly preregistration: unknown;
  readonly nowUtc: UtcTimestamp;
}): CeremonyDocuments {
  const { preregistration } = params;
  const editorId = params.editorId.trim();
  const principal = params.principal.trim();
  if (editorId.length < 2) throw new Error("editorId must be at least 2 characters");
  if (!PRINCIPAL_RE.test(principal)) throw new Error(`Invalid principal for allowed_signers: ${principal}`);
  const primary = params.primaryPublicKey.trim();
  const backup = params.backupPublicKey.trim();
  if (!SK_PUBLIC_KEY_LINE_RE.test(primary)) throw new Error("Primary public key is not a valid sk-ssh-ed25519@openssh.com key line");
  if (!SK_PUBLIC_KEY_LINE_RE.test(backup)) throw new Error("Backup public key is not a valid sk-ssh-ed25519@openssh.com key line");
  if (primary.split(/\s+/)[1] === backup.split(/\s+/)[1]) throw new Error("The backup key is the same key as the primary");
  const nowUtc = formatUtcSeconds(Date.parse(params.nowUtc));
  const ownerRoot = { algorithm: "ed25519-sk-fido-up-uv", principal, publicKey: primary } as const;
  const notBefore = formatUtcSeconds(Date.parse(nowUtc) + RISK_INCREASING_MIN_DELAY_MS);
  const entry = (keyId: string, publicKey: string): KeyRegistryEntry => ({
    keyId,
    editorId,
    principal,
    role: "owner",
    algorithm: "ed25519-sk-fido-up-uv",
    publicKey,
    addedAt: nowUtc,
    notBefore,
    revokedAt: null,
  });
  const registry: KeyRegistryDocument = {
    schema_version: 1,
    purpose: KEY_REGISTRY_PURPOSE,
    sequence: 1,
    activation_delay_seconds: RISK_INCREASING_MIN_DELAY_MS / 1000,
    signing_mode: "ed25519-sk-fido-up-uv",
    fido_required_flags_mask: 5,
    owner_root_key_fingerprint: ownerRootFingerprint(ownerRoot),
    status: "ACTIVE",
    updated_at: nowUtc,
    keys: [entry("owner-primary-yk1", primary), entry("owner-backup-yk2", backup)],
  };
  return {
    ownerRoot,
    registry,
    preregistration,
    registryMessage: buildOwnerDocumentMessage(KEY_REGISTRY_PURPOSE, registry),
    preregistrationMessage: buildOwnerDocumentMessage(PREREGISTRATION_PURPOSE, preregistration),
  };
}

/** Verifies both signatures, then writes the trust files (UTF-8, LF, no BOM). */
export function installCeremonyDocuments(params: {
  readonly repoRoot: string;
  readonly documents: CeremonyDocuments;
  readonly registrySignatureArmor: string;
  readonly preregistrationSignatureArmor: string;
  readonly nowUtc: UtcTimestamp;
  readonly sshKeygenVerify?: SshKeygenVerifyFn;
}): void {
  const { repoRoot, documents } = params;
  const { ownerRoot, registry } = documents;
  const verifier = params.sshKeygenVerify ? { sshKeygenVerify: params.sshKeygenVerify } : {};
  const signature = (armor: string): OwnerDocumentSignature => ({
    schemaVersion: 1,
    algorithm: "ed25519-sk-fido-up-uv",
    signature: armor.replaceAll("\r\n", "\n"),
  });
  const registrySignature = signature(params.registrySignatureArmor);
  const preregistrationSignature = signature(params.preregistrationSignatureArmor);

  const registryCheck = verifyKeyRegistry({
    document: registry,
    signature: registrySignature,
    ownerRoot,
    minimumSequence: registry.sequence,
    nowUtc: params.nowUtc,
    ...verifier,
  });
  if (registryCheck.status !== "verified") throw new Error(`Key registry signature refused: ${registryCheck.detail}`);
  const preregistrationCheck = verifyOwnerDocumentSignature({
    purpose: PREREGISTRATION_PURPOSE,
    document: documents.preregistration,
    signature: preregistrationSignature,
    ownerRoot,
    ...verifier,
  });
  if (preregistrationCheck.kind !== "ok") throw new Error(`Pre-registration signature refused: ${preregistrationCheck.detail}`);

  const writeJson = (relPath: string, value: unknown): void =>
    fs.writeFileSync(path.join(repoRoot, relPath), `${JSON.stringify(value, null, 2)}\n`, "utf8");
  writeJson("trust/key_registry.json", registry);
  writeJson("trust/key_registry.sig.json", registrySignature);
  writeJson("step0/PREREGISTRATION.sig.json", preregistrationSignature);
  writeJson("trust/owner_root.json", {
    schema_version: 1,
    purpose: "latestbreaking/r3.10/owner-root",
    minimum_registry_sequence: registry.sequence,
    owner_root: ownerRoot,
  });
  const namespaces = `namespaces="${R3_0_PAGE_SIGN_PURPOSE},${R3_10_CONTROL_NAMESPACE}"`;
  const lines = registry.keys.map((k) => `${k.principal} ${namespaces} ${k.publicKey}`);
  const allowedSignersPath = path.join(repoRoot, "trust", "editors.allowed_signers");
  const existing = fs.existsSync(allowedSignersPath) ? fs.readFileSync(allowedSignersPath, "utf8") : "";
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(allowedSignersPath, `${prefix}${lines.join("\n")}\n`, "utf8");
}

function sshKeygen(args: readonly string[]): void {
  const result = spawnSync("ssh-keygen", args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`ssh-keygen failed (${result.error?.message ?? `exit code ${String(result.status)}`}). Nothing in trust/ was changed`);
  }
}

const USAGE = `Usage: node scripts/owner-key-ceremony.ts --editor-id <id> --email <address> [--key-dir <dir>]

Needs two FIDO2 security keys with a PIN already set.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const repoRoot = process.cwd();
    const editorId = requiredFlag(args, "--editor-id");
    const principal = requiredFlag(args, "--email");
    const keyDir = args.includes("--key-dir") ? requiredFlag(args, "--key-dir") : path.join(os.homedir(), ".ssh");
    if (!process.stdin.isTTY) throw new Error("The ceremony needs a person at an interactive terminal");
    if (fs.existsSync(path.join(repoRoot, "trust", "key_registry.sig.json"))) {
      throw new Error("A signed key registry already exists. This ceremony only creates the first one");
    }
    const primary = path.join(keyDir, "lb_editor_primary");
    const backup = path.join(keyDir, "lb_editor_backup");
    for (const file of [primary, backup]) if (fs.existsSync(file)) throw new Error(`${file} already exists. Move it away first`);

    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-ceremony-"));
    try {
      const createKey = (file: string, label: string): void =>
        sshKeygen([
          "-t", "ed25519-sk", "-O", "resident", "-O", "verify-required", "-O", "application=ssh:latestbreaking",
          "-f", file, "-C", `${principal} (${label})`,
        ]);
      await terminal.question("1. Insert the PRIMARY key and press Enter. ");
      createKey(primary, "primary");
      await terminal.question("2. Swap in the BACKUP key and press Enter. ");
      createKey(backup, "backup");
      await terminal.question("3. Put the PRIMARY key back in to sign two files, and press Enter. ");

      const documents = buildCeremonyDocuments({
        editorId,
        principal,
        primaryPublicKey: fs.readFileSync(`${primary}.pub`, "utf8"),
        backupPublicKey: fs.readFileSync(`${backup}.pub`, "utf8"),
        preregistration: readJsonFile(path.join(repoRoot, "step0", "PREREGISTRATION.json")),
        nowUtc: formatUtcSeconds(Date.now()),
      });
      const sign = (name: string, message: Buffer): string => {
        const file = path.join(workDir, name);
        fs.writeFileSync(file, message);
        sshKeygen(["-Y", "sign", "-f", primary, "-n", R3_10_CONTROL_NAMESPACE, file]);
        return fs.readFileSync(`${file}.sig`, "utf8");
      };
      installCeremonyDocuments({
        repoRoot,
        documents,
        registrySignatureArmor: sign("key-registry", documents.registryMessage),
        preregistrationSignatureArmor: sign("preregistration", documents.preregistrationMessage),
        nowUtc: formatUtcSeconds(Date.now()),
      });
      console.log(`Done. Write this fingerprint down and keep it offline: ${ownerRootFingerprint(documents.ownerRoot)}`);
      console.log(`The keys can sign pages from ${documents.registry.keys[0]!.notBefore}. Check with:`);
      console.log("  node scripts/verify-stage0.mjs --verify-signatures");
    } finally {
      terminal.close();
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
}
