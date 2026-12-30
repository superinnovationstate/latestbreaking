/**
 * File-system shell for signatures, the key registry and page attributions.
 * Everything read here is untrusted until it has been parsed and, for keys, verified against the owner root.
 */
import fs from "node:fs";
import path from "node:path";
import {
  parseUtcTimestamp,
  R3_0_PAGE_SIGN_PURPOSE,
  type KeyRegistryDocument,
  type KeyRegistryEntry,
  type OwnerDocumentSignature,
  type OwnerRootKey,
  type PageAttribution,
  type PageSignatureEnvelope,
  type PageSourceDocument,
  type UtcTimestamp,
} from "../../contracts/src/types.ts";
import { verifyKeyRegistry, verifyOwnerDocumentSignature, type VerifiedKeyRegistry } from "../../signing/src/keyRegistry.ts";

export function readJsonFile(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} must be a JSON object`);
  return value as Record<string, unknown>;
}

function requireString(record: Record<string, unknown>, key: string, what: string): string {
  const v = record[key];
  if (typeof v !== "string" || v.trim() === "") throw new Error(`${what} is missing '${key}'`);
  return v;
}

/** Signed documents are verified byte for byte, so a field nobody reads is an error, not a detail. */
function rejectUnknownKeys(record: Record<string, unknown>, known: readonly string[], what: string): void {
  const unknown = Object.keys(record).filter((k) => !known.includes(k));
  if (unknown.length > 0) throw new Error(`${what} has unknown fields: ${unknown.join(", ")}`);
}

function requireOneOf<const T extends string | number>(record: Record<string, unknown>, key: string, allowed: readonly T[], what: string): T {
  const found = allowed.find((a) => a === record[key]);
  if (found === undefined) throw new Error(`${what} has an invalid '${key}'`);
  return found;
}

function requireInteger(record: Record<string, unknown>, key: string, what: string): number {
  const v = record[key];
  if (typeof v !== "number" || !Number.isInteger(v)) throw new Error(`${what} needs an integer '${key}'`);
  return v;
}

const requireUtc = (record: Record<string, unknown>, key: string, what: string): UtcTimestamp =>
  parseUtcTimestamp(requireString(record, key, what));

const SIGNING_MODES = ["ed25519-sk-fido-up-uv", "ed25519-rfc8032"] as const;

export function parsePageSignatureEnvelope(input: unknown): PageSignatureEnvelope {
  const what = "Signature record";
  const r = asRecord(input, what);
  if (r["schemaVersion"] !== 1 || r["purpose"] !== R3_0_PAGE_SIGN_PURPOSE) {
    throw new Error("Signature record has the wrong schema version or purpose");
  }
  const envelope: PageSignatureEnvelope = {
    schemaVersion: 1,
    algorithm: requireOneOf(r, "algorithm", SIGNING_MODES, what),
    purpose: R3_0_PAGE_SIGN_PURPOSE,
    urlPath: requireString(r, "urlPath", what),
    plane: requireOneOf(r, "plane", ["utility_reference", "editorial_dispatch"], what),
    cohort: requireOneOf(r, "cohort", ["utility", "news"], what),
    compositeHashSha256: requireString(r, "compositeHashSha256", what),
    sensitiveEvent: requireOneOf(r, "sensitiveEvent", ["none", "active"], what),
    editorId: requireString(r, "editorId", what),
    authorId: requireString(r, "authorId", what),
    reviewerId: requireString(r, "reviewerId", what),
    keyId: requireString(r, "keyId", what),
    signedAt: requireUtc(r, "signedAt", what),
    nonce: requireString(r, "nonce", what),
    signature: requireString(r, "signature", what),
  };
  rejectUnknownKeys(r, Object.keys(envelope), what);
  return envelope;
}

function parseOwnerSignature(input: unknown, what: string): OwnerDocumentSignature {
  const r = asRecord(input, what);
  const signature: OwnerDocumentSignature = {
    schemaVersion: requireOneOf(r, "schemaVersion", [1], what),
    algorithm: requireOneOf(r, "algorithm", SIGNING_MODES, what),
    signature: requireString(r, "signature", what),
  };
  rejectUnknownKeys(r, Object.keys(signature), what);
  return signature;
}

function parseKeyRegistryEntry(input: unknown): KeyRegistryEntry {
  const what = "Key registry entry";
  const r = asRecord(input, what);
  const entry: KeyRegistryEntry = {
    keyId: requireString(r, "keyId", what),
    editorId: requireString(r, "editorId", what),
    principal: requireString(r, "principal", what),
    role: requireOneOf(r, "role", ["owner", "editor", "ymyl-reviewer"], what),
    algorithm: requireOneOf(r, "algorithm", SIGNING_MODES, what),
    publicKey: requireString(r, "publicKey", what),
    addedAt: requireUtc(r, "addedAt", what),
    notBefore: requireUtc(r, "notBefore", what),
    // Missing is not the same as "not revoked".
    revokedAt: r["revokedAt"] === null ? null : requireUtc(r, "revokedAt", what),
  };
  rejectUnknownKeys(r, Object.keys(entry), what);
  return entry;
}

export function parseKeyRegistryDocument(input: unknown): KeyRegistryDocument {
  const what = "trust/key_registry.json";
  const r = asRecord(input, what);
  if (!Array.isArray(r["keys"])) throw new Error(`${what} needs a 'keys' list`);
  const document: KeyRegistryDocument = {
    schema_version: requireOneOf(r, "schema_version", [1], what),
    purpose: requireOneOf(r, "purpose", ["latestbreaking/r3.10/key-registry"], what),
    sequence: requireInteger(r, "sequence", what),
    activation_delay_seconds: requireInteger(r, "activation_delay_seconds", what),
    signing_mode: requireOneOf(r, "signing_mode", SIGNING_MODES, what),
    fido_required_flags_mask: requireOneOf(r, "fido_required_flags_mask", [5], what),
    owner_root_key_fingerprint: r["owner_root_key_fingerprint"] === null ? null : requireString(r, "owner_root_key_fingerprint", what),
    status: requireOneOf(r, "status", ["AWAITING_OWNER_HARDWARE_CEREMONY", "ACTIVE"], what),
    updated_at: requireUtc(r, "updated_at", what),
    keys: r["keys"].map(parseKeyRegistryEntry),
  };
  rejectUnknownKeys(r, Object.keys(document), what);
  return document;
}

export function urlPathToSignatureFilename(urlPath: string): string {
  const safe = urlPath.replace(/^\/+/, "").replace(/\/+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "__");
  return `${safe || "index"}.sig.json`;
}

export function loadPageSignaturesFromDir(sigDir: string): ReadonlyMap<string, PageSignatureEnvelope> {
  const map = new Map<string, PageSignatureEnvelope>();
  if (!fs.existsSync(sigDir)) return map;
  for (const file of fs.readdirSync(sigDir).filter((f) => f.endsWith(".sig.json")).sort()) {
    const envelope = parsePageSignatureEnvelope(readJsonFile(path.join(sigDir, file)));
    if (map.has(envelope.urlPath)) throw new Error(`Two signature records name ${envelope.urlPath}`);
    map.set(envelope.urlPath, envelope);
  }
  return map;
}

export type RegistryLoadOutcome =
  | { readonly status: "verified"; readonly registry: VerifiedKeyRegistry }
  | { readonly status: "unavailable"; readonly detail: string };

export interface OwnerRootPin {
  readonly ownerRoot: OwnerRootKey | null;
  readonly minimumRegistrySequence: number;
}

export function parseOwnerRootPin(input: unknown): OwnerRootPin {
  const r = asRecord(input, "trust/owner_root.json");
  if (r["purpose"] !== "latestbreaking/r3.10/owner-root") throw new Error("trust/owner_root.json has the wrong purpose");
  const minimum = r["minimum_registry_sequence"];
  if (typeof minimum !== "number" || !Number.isInteger(minimum) || minimum < 0) {
    throw new Error("trust/owner_root.json needs an integer minimum_registry_sequence");
  }
  if (r["owner_root"] === null) return { ownerRoot: null, minimumRegistrySequence: minimum };
  const root = asRecord(r["owner_root"], "owner_root");
  const publicKey = requireString(root, "publicKey", "owner_root");
  switch (root["algorithm"]) {
    case "ed25519-rfc8032":
      return { ownerRoot: { algorithm: "ed25519-rfc8032", publicKey }, minimumRegistrySequence: minimum };
    case "ed25519-sk-fido-up-uv":
      return {
        ownerRoot: { algorithm: "ed25519-sk-fido-up-uv", publicKey, principal: requireString(root, "principal", "owner_root") },
        minimumRegistrySequence: minimum,
      };
    default:
      throw new Error("owner_root has an unsupported algorithm");
  }
}

/** Loads `trust/` and returns a registry only if the pinned owner root signed it (SIG-03). */
export function loadVerifiedKeyRegistry(trustDir: string, nowUtc: UtcTimestamp): RegistryLoadOutcome {
  try {
    const pin = parseOwnerRootPin(readJsonFile(path.join(trustDir, "owner_root.json")));
    if (!pin.ownerRoot) return { status: "unavailable", detail: "no owner root key is pinned yet (hardware ceremony pending)" };
    const signatureFile = path.join(trustDir, "key_registry.sig.json");
    if (!fs.existsSync(signatureFile)) return { status: "unavailable", detail: "trust/key_registry.sig.json is missing" };
    const outcome = verifyKeyRegistry({
      document: parseKeyRegistryDocument(readJsonFile(path.join(trustDir, "key_registry.json"))),
      signature: parseOwnerSignature(readJsonFile(signatureFile), "trust/key_registry.sig.json"),
      ownerRoot: pin.ownerRoot,
      minimumSequence: pin.minimumRegistrySequence,
      nowUtc,
    });
    return outcome.status === "verified" ? outcome : { status: "unavailable", detail: outcome.detail };
  } catch (err) {
    return { status: "unavailable", detail: err instanceof Error ? err.message : String(err) };
  }
}

export const PREREGISTRATION_PURPOSE = "latestbreaking/r3.10/step0-preregistration";

/** Returns what is wrong with the owner's signature over step0/PREREGISTRATION.json, or null when it is valid. */
export function findPreregistrationProblem(repoRoot: string): string | null {
  try {
    const pin = parseOwnerRootPin(readJsonFile(path.join(repoRoot, "trust", "owner_root.json")));
    if (!pin.ownerRoot) return "no owner root key is pinned yet";
    const check = verifyOwnerDocumentSignature({
      purpose: PREREGISTRATION_PURPOSE,
      document: readJsonFile(path.join(repoRoot, "step0", "PREREGISTRATION.json")),
      signature: parseOwnerSignature(readJsonFile(path.join(repoRoot, "step0", "PREREGISTRATION.sig.json")), "PREREGISTRATION.sig.json"),
      ownerRoot: pin.ownerRoot,
    });
    return check.kind === "ok" ? null : check.detail;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Reads content/attributions.json and refuses any reviewer the owner has not registered (R3.13). */
export function loadAttributions(repoRoot: string): ReadonlyMap<string, PageAttribution> {
  const doc = asRecord(readJsonFile(path.join(repoRoot, "content", "attributions.json")), "content/attributions.json");
  const pages = asRecord(doc["pages"], "content/attributions.json pages");
  const registered = new Set<string>();
  const reviewersFile = path.join(repoRoot, "ops", "compliance", "R3.13-ymyl-reviewers.json");
  const reviewers = asRecord(readJsonFile(reviewersFile), "reviewer registry");
  if (reviewers["status"] === "ACTIVE" && Array.isArray(reviewers["reviewers"])) {
    for (const entry of reviewers["reviewers"]) {
      const r = asRecord(entry, "reviewer");
      if (typeof r["registered_at"] === "string") {
        parseUtcTimestamp(r["registered_at"]);
        registered.add(requireString(r, "reviewer_id", "reviewer"));
      }
    }
  }
  const map = new Map<string, PageAttribution>();
  for (const [urlPath, value] of Object.entries(pages)) {
    const what = `Attribution for ${urlPath}`;
    const r = asRecord(value, what);
    const authorId = requireString(r, "author_id", what);
    const authorName = requireString(r, "author_name", what);
    const reviewerId = requireString(r, "reviewer_id", what);
    const reviewerName = requireString(r, "reviewer_name", what);
    if (!registered.has(reviewerId)) throw new Error(`${what} names unregistered reviewer '${reviewerId}'`);
    if (authorId === reviewerId || authorName.trim().toLowerCase() === reviewerName.trim().toLowerCase()) {
      throw new Error(`${what} violates R3.13 invariant: reviewer must not equal author`);
    }
    map.set(urlPath, {
      kind: "named",
      authorId,
      authorName,
      reviewerId,
      reviewerName,
      reviewerCredentials: requireString(r, "reviewer_credentials", what),
    });
  }
  return map;
}

export function applyAttributions(
  pages: readonly PageSourceDocument[],
  attributions: ReadonlyMap<string, PageAttribution>,
): readonly PageSourceDocument[] {
  const known = new Set(pages.map((p) => p.urlPath));
  for (const urlPath of attributions.keys()) {
    if (!known.has(urlPath)) throw new Error(`content/attributions.json names unknown page ${urlPath}`);
  }
  return pages.map((p) => {
    const attribution = attributions.get(p.urlPath);
    return attribution && p.attribution.kind === "pending" ? { ...p, attribution } : p;
  });
}
