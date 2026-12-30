/**
 * Owner-signed key registry (R3.0 "Key registry" / R3.10 / SIG-03 / T-59 / T-62).
 *
 * A registry is usable only after `verifyKeyRegistry()` proves the pinned owner root signed the whole
 * document. The returned object is minted: a copy, spread or hand-built registry is refused at run time.
 */
import crypto from "node:crypto";
import type {
  KeyRegistryDocument,
  KeyRegistryEntry,
  OwnerDocumentSignature,
  OwnerRootKey,
  SigningMode,
  UtcTimestamp,
} from "../../contracts/src/types.ts";
import { parseUtcTimestamp, R3_10_CONTROL_NAMESPACE } from "../../contracts/src/types.ts";
import { buildOwnerDocumentMessage, computeRawSha256Hex } from "../canonical.ts";
import { RISK_INCREASING_MIN_DELAY_SECONDS } from "./controlRecord.ts";
import { verifySkSshSignature, type SshKeygenVerifyFn } from "./sshsig.ts";

export const KEY_REGISTRY_PURPOSE = "latestbreaking/r3.10/key-registry" as const;

const registryBrand: unique symbol = Symbol("LatestBreaking.VerifiedKeyRegistry");
const minted = new WeakSet<object>();

export interface VerifiedKeyRegistry {
  readonly [registryBrand]: true;
  readonly sequence: number;
  readonly signingMode: SigningMode;
  readonly keys: readonly KeyRegistryEntry[];
}

export function isVerifiedKeyRegistry(value: VerifiedKeyRegistry): boolean {
  return minted.has(value);
}

export type KeyRegistryOutcome =
  | { readonly status: "verified"; readonly registry: VerifiedKeyRegistry }
  | { readonly status: "rejected"; readonly detail: string };

/** SHA-256 fingerprint in OpenSSH notation, over the raw key blob or the SPKI DER. */
export function ownerRootFingerprint(root: OwnerRootKey): string {
  const blob =
    root.algorithm === "ed25519-sk-fido-up-uv"
      ? Buffer.from(root.publicKey.split(" ")[1] ?? "", "base64")
      : crypto.createPublicKey(root.publicKey).export({ type: "spki", format: "der" });
  return `SHA256:${Buffer.from(computeRawSha256Hex(blob), "hex").toString("base64").replace(/=+$/, "")}`;
}

/** Verifies an owner signature over a governance document. Never throws. */
export function verifyOwnerDocumentSignature(params: {
  readonly purpose: string;
  readonly document: unknown;
  readonly signature: OwnerDocumentSignature;
  readonly ownerRoot: OwnerRootKey;
  readonly sshKeygenVerify?: SshKeygenVerifyFn;
}): { readonly kind: "ok" } | { readonly kind: "failed"; readonly detail: string } {
  try {
    const { signature, ownerRoot } = params;
    if (signature.schemaVersion !== 1 || signature.algorithm !== ownerRoot.algorithm) {
      return { kind: "failed", detail: `Owner signature algorithm '${signature.algorithm}' does not match the pinned root` };
    }
    const message = buildOwnerDocumentMessage(params.purpose, params.document);
    if (ownerRoot.algorithm === "ed25519-sk-fido-up-uv") {
      const check = verifySkSshSignature({
        messageBytes: message,
        signatureArmor: signature.signature,
        namespace: R3_10_CONTROL_NAMESPACE,
        principal: ownerRoot.principal,
        publicKeyLine: ownerRoot.publicKey,
        ...(params.sshKeygenVerify ? { sshKeygenVerify: params.sshKeygenVerify } : {}),
      });
      return check.kind === "ok" ? check : { kind: "failed", detail: `${check.reason}: ${check.detail}` };
    }
    const sig = Buffer.from(signature.signature, "base64");
    const pubKey = crypto.createPublicKey(ownerRoot.publicKey);
    const keyType = pubKey.asymmetricKeyType;
    if (keyType !== "ed25519") {
      return { kind: "failed", detail: "Owner root key is not an Ed25519 key" };
    }
    if (sig.byteLength !== 64 || !crypto.verify(null, message, pubKey, sig)) {
      return { kind: "failed", detail: "Owner Ed25519 signature verification failed" };
    }
    return { kind: "ok" };
  } catch (err) {
    return { kind: "failed", detail: err instanceof Error ? err.message : String(err) };
  }
}

function checkEntry(entry: KeyRegistryEntry, mode: SigningMode): string | null {
  for (const field of ["keyId", "editorId", "principal", "publicKey"] as const) {
    if (typeof entry[field] !== "string" || entry[field].trim() === "") return `key has no ${field}`;
  }
  if (entry.algorithm !== mode) {
    return `key ${entry.keyId} uses '${entry.algorithm}' while the registry signing_mode is '${mode}'`;
  }
  // Node's verify() takes any kind of key. RFC 8032 mode means Ed25519 and nothing else.
  if (mode === "ed25519-rfc8032" && crypto.createPublicKey(entry.publicKey).asymmetricKeyType !== "ed25519") {
    return `key ${entry.keyId} is not an Ed25519 key`;
  }
  const added = Date.parse(parseUtcTimestamp(entry.addedAt));
  const notBefore = Date.parse(parseUtcTimestamp(entry.notBefore));
  if (entry.revokedAt !== null) parseUtcTimestamp(entry.revokedAt);
  if (notBefore - added < RISK_INCREASING_MIN_DELAY_SECONDS * 1000) {
    return `key ${entry.keyId} violates the R3.10 ${RISK_INCREASING_MIN_DELAY_SECONDS}s activation delay`;
  }
  return null;
}

export function verifyKeyRegistry(params: {
  readonly document: KeyRegistryDocument;
  readonly signature: OwnerDocumentSignature;
  readonly ownerRoot: OwnerRootKey;
  /** Anti-rollback floor pinned beside the owner root. */
  readonly minimumSequence: number;
  readonly nowUtc: UtcTimestamp;
  readonly sshKeygenVerify?: SshKeygenVerifyFn;
}): KeyRegistryOutcome {
  const reject = (detail: string): KeyRegistryOutcome => ({ status: "rejected", detail });
  try {
    const doc = params.document;
    if (doc.schema_version !== 1 || doc.purpose !== KEY_REGISTRY_PURPOSE) return reject("wrong registry schema or purpose");
    if (doc.status !== "ACTIVE") return reject(`registry status is '${doc.status}'`);
    if (!Number.isInteger(doc.sequence) || doc.sequence < Math.max(1, params.minimumSequence)) {
      return reject(`registry sequence ${doc.sequence} is below the pinned floor ${params.minimumSequence}`);
    }
    if (doc.owner_root_key_fingerprint !== ownerRootFingerprint(params.ownerRoot)) {
      return reject("registry names a different owner root key");
    }
    const authenticity = verifyOwnerDocumentSignature({
      purpose: KEY_REGISTRY_PURPOSE,
      document: doc,
      signature: params.signature,
      ownerRoot: params.ownerRoot,
      ...(params.sshKeygenVerify ? { sshKeygenVerify: params.sshKeygenVerify } : {}),
    });
    if (authenticity.kind === "failed") return reject(authenticity.detail);
    if (Date.parse(parseUtcTimestamp(doc.updated_at)) > Date.parse(parseUtcTimestamp(params.nowUtc))) {
      return reject("registry is dated in the future");
    }
    const ids = new Set<string>();
    for (const entry of doc.keys) {
      const problem = checkEntry(entry, doc.signing_mode);
      if (problem) return reject(problem);
      if (ids.has(entry.keyId)) return reject(`duplicate keyId ${entry.keyId}`);
      ids.add(entry.keyId);
    }
    const registry: VerifiedKeyRegistry = Object.freeze({
      [registryBrand]: true as const,
      sequence: doc.sequence,
      signingMode: doc.signing_mode,
      keys: Object.freeze(doc.keys.map((k) => Object.freeze({ ...k }))),
    });
    minted.add(registry);
    return { status: "verified", registry };
  } catch (err) {
    return reject(err instanceof Error ? err.message : String(err));
  }
}

/** Signs a governance document with an in-memory Ed25519 owner key (tests and offline tooling, SIG-03). */
export function signOwnerDocumentRfc8032(purpose: string, document: unknown, ownerPrivateKeyPem: string): OwnerDocumentSignature {
  const message = buildOwnerDocumentMessage(purpose, document);
  return {
    schemaVersion: 1,
    algorithm: "ed25519-rfc8032",
    signature: crypto.sign(null, message, crypto.createPrivateKey(ownerPrivateKeyPem)).toString("base64"),
  };
}
