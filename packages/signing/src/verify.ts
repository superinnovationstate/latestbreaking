/**
 * Branded R3.0 page-signature verifier and fail-closed monetization gate.
 *
 * STY-01: only `verifyPageSignature()` mints a `VerifiedSignature`, and the ad emitter refuses copies.
 * SIG-02 / SIG-06: every signed field must match the page, and any failure yields zero ads.
 * R3.13: a utility page needs a named author, a different named reviewer, and both are signed.
 */
import crypto from "node:crypto";
import type {
  AssetHashEntry,
  CohortTag,
  PageAttribution,
  PageSignatureEnvelope,
  PublishPlane,
  Step0CustomChannel,
  UtcTimestamp,
  VerificationFailureReason,
  VerificationOutcome,
} from "../../contracts/src/types.ts";
import { parseUtcTimestamp, R3_0_PAGE_SIGN_PURPOSE } from "../../contracts/src/types.ts";
import { buildPageSigningMessage, computeR30CompositeHash, type PageSigningFields } from "../canonical.ts";
import { isVerifiedKeyRegistry, type VerifiedKeyRegistry } from "./keyRegistry.ts";
import { verifySkSshSignature, type SshKeygenVerifyFn } from "./sshsig.ts";

const verifiedSignatureBrand: unique symbol = Symbol("LatestBreaking.VerifiedSignature");
const minted = new WeakSet<object>();

/** Cryptographic capability required by the ad emitter (STY-01). */
export interface VerifiedSignature {
  readonly [verifiedSignatureBrand]: true;
  readonly urlPath: string;
  readonly plane: "utility_reference" | "editorial_dispatch";
  readonly cohort: "utility" | "news";
  readonly channel: Step0CustomChannel;
  readonly compositeHashSha256: string;
  readonly keyId: string;
  readonly signedAt: UtcTimestamp;
  readonly verifiedAt: UtcTimestamp;
}

/** Throws unless `value` is the very object `verifyPageSignature()` minted. */
export function assertMintedSignature(value: VerifiedSignature): void {
  if (!minted.has(value)) {
    throw new Error("STY-01: ad emission requires a VerifiedSignature minted by verifyPageSignature()");
  }
}

export interface KillSwitchSnapshot {
  readonly globalKill: boolean;
  readonly suppressedUrlPaths: readonly string[];
}

export interface VerifyPageSignatureParams {
  readonly urlPath: string;
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  /** Must be "none" for monetization; undefined or "active" fails closed (T-62). */
  readonly sensitiveEvent: "none" | "active" | undefined;
  readonly attribution: PageAttribution;
  readonly renderedHtml: string;
  readonly sameOriginAssets: readonly AssetHashEntry[];
  readonly envelope: PageSignatureEnvelope | null | undefined;
  readonly keyRegistry: VerifiedKeyRegistry | null | undefined;
  readonly nowUtc: UtcTimestamp;
  readonly killSwitch?: KillSwitchSnapshot;
  /** T-41 currentRevisionHash. It may only suppress ads, never enable them. */
  readonly expectedRevisionHash?: string;
  readonly sshKeygenVerify?: SshKeygenVerifyFn;
}

class Rejection extends Error {
  readonly reason: VerificationFailureReason;
  constructor(reason: VerificationFailureReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a.toLowerCase(), "utf8");
  const y = Buffer.from(b.toLowerCase(), "utf8");
  return x.byteLength === y.byteLength && crypto.timingSafeEqual(x, y);
}

const sameId = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function requireMonetizable(plane: PublishPlane, cohort: CohortTag): Pick<VerifiedSignature, "plane" | "cohort" | "channel"> {
  if (plane !== "utility_reference" && plane !== "editorial_dispatch") {
    throw new Rejection("non_monetizable_plane", `Publish plane '${plane}' is permanently ad-free`);
  }
  if (plane === "utility_reference" && cohort === "utility") return { plane, cohort, channel: "step0_tools" };
  if (plane === "editorial_dispatch" && cohort === "news") return { plane, cohort, channel: "step0_news" };
  throw new Rejection("wrong_cohort", `Plane '${plane}' does not belong to cohort '${cohort}'`);
}

function requireSignedAttribution(attribution: PageAttribution, env: PageSignatureEnvelope): void {
  if (attribution.kind !== "named") {
    throw new Rejection("attribution_pending", "The page has no named author and reviewer yet (R3.13)");
  }
  if (sameId(attribution.authorId, attribution.reviewerId) || sameId(attribution.authorName, attribution.reviewerName)) {
    throw new Rejection("self_review_forbidden", `Reviewer '${attribution.reviewerId}' must differ from the author (R3.13)`);
  }
  if (env.authorId !== attribution.authorId || env.reviewerId !== attribution.reviewerId) {
    throw new Rejection("attribution_mismatch", "Signed author or reviewer differs from the page byline");
  }
}

function requireActiveKey(params: VerifyPageSignatureParams, env: PageSignatureEnvelope) {
  const registry = params.keyRegistry;
  if (!registry || !isVerifiedKeyRegistry(registry)) {
    throw new Rejection("registry_error", "Missing or unverified R3.10 key registry");
  }
  const key = registry.keys.find((k) => k.keyId === env.keyId);
  if (!key) throw new Rejection("unknown_key", `Unknown signing keyId: ${env.keyId}`);
  if (key.algorithm !== env.algorithm) {
    throw new Rejection("invalid_signature", `Envelope algorithm '${env.algorithm}' does not match the registered key`);
  }
  if (key.editorId !== env.editorId) {
    throw new Rejection("invalid_signature", `Key ${env.keyId} belongs to editor '${key.editorId}', not '${env.editorId}'`);
  }
  const now = Date.parse(parseUtcTimestamp(params.nowUtc));
  const signedAt = Date.parse(parseUtcTimestamp(env.signedAt));
  if (key.revokedAt !== null && now >= Date.parse(key.revokedAt)) {
    throw new Rejection("key_revoked", `Key ${env.keyId} was revoked at ${key.revokedAt}`);
  }
  const notBefore = Date.parse(key.notBefore);
  if (now < notBefore || signedAt < notBefore) {
    throw new Rejection("key_not_yet_active", `Key ${env.keyId} is not active until ${key.notBefore}`);
  }
  if (signedAt > now) {
    throw new Rejection("signed_in_future", `Signature is dated ${env.signedAt}, after ${params.nowUtc}`);
  }
  return key;
}

function requireValidSignature(params: VerifyPageSignatureParams, env: PageSignatureEnvelope): void {
  const key = requireActiveKey(params, env);
  const message = buildPageSigningMessage(env);
  switch (env.algorithm) {
    case "ed25519-rfc8032": {
      const sig = Buffer.from(env.signature, "base64");
      if (sig.byteLength !== 64 || !crypto.verify(null, message, crypto.createPublicKey(key.publicKey), sig)) {
        throw new Rejection("invalid_signature", "Ed25519 signature verification failed");
      }
      return;
    }
    case "ed25519-sk-fido-up-uv": {
      const check = verifySkSshSignature({
        messageBytes: message,
        signatureArmor: env.signature,
        namespace: R3_0_PAGE_SIGN_PURPOSE,
        principal: key.principal,
        publicKeyLine: key.publicKey,
        ...(params.sshKeygenVerify ? { sshKeygenVerify: params.sshKeygenVerify } : {}),
      });
      if (check.kind === "failed") throw new Rejection(check.reason, check.detail);
      return;
    }
    default:
      throw new Rejection("invalid_signature", "Unsupported signing algorithm");
  }
}

/** The single authority that can turn a page into an ad-bearing page. Never throws. */
export function verifyPageSignature(params: VerifyPageSignatureParams): VerificationOutcome<VerifiedSignature> {
  try {
    const target = requireMonetizable(params.plane, params.cohort);
    if (params.sensitiveEvent === undefined) {
      throw new Rejection("missing_sensitive_event_declaration", "Missing explicit sensitiveEvent declaration (T-62)");
    }
    if (params.sensitiveEvent !== "none") throw new Rejection("sensitive_event_active", "sensitiveEvent is active");
    if (params.killSwitch && (params.killSwitch.globalKill || params.killSwitch.suppressedUrlPaths.includes(params.urlPath))) {
      throw new Rejection("kill_switch_active", `Kill-switch active for ${params.urlPath}`);
    }
    const env = params.envelope;
    if (!env) throw new Rejection("missing_signature", "No R3.0 signature supplied");
    if (env.schemaVersion !== 1 || env.purpose !== R3_0_PAGE_SIGN_PURPOSE) {
      throw new Rejection("wrong_purpose", `Unexpected signature purpose: ${String(env.purpose)}`);
    }
    if (env.urlPath !== params.urlPath) throw new Rejection("wrong_url", `Signed '${env.urlPath}', serving '${params.urlPath}'`);
    if (env.plane !== params.plane) throw new Rejection("wrong_plane", `Signed plane '${env.plane}' != '${params.plane}'`);
    if (env.cohort !== params.cohort) throw new Rejection("wrong_cohort", `Signed cohort '${env.cohort}' != '${params.cohort}'`);
    if (env.sensitiveEvent !== "none") {
      throw new Rejection(
        env.sensitiveEvent === "active" ? "sensitive_event_active" : "missing_sensitive_event_declaration",
        "The signed message does not declare sensitiveEvent=false",
      );
    }
    if (typeof env.nonce !== "string" || Buffer.from(env.nonce, "base64url").byteLength < 16) {
      throw new Rejection("invalid_signature", "Signed nonce must hold at least 16 bytes (SIG-02)");
    }
    requireSignedAttribution(params.attribution, env);

    const computed = computeR30CompositeHash({
      urlPath: params.urlPath,
      plane: params.plane,
      cohort: params.cohort,
      renderedHtml: params.renderedHtml,
      sameOriginAssets: params.sameOriginAssets,
    }).compositeHashSha256;
    if (!sameHex(computed, env.compositeHashSha256)) {
      throw new Rejection("hash_mismatch", `Composite hash mismatch: computed=${computed} signed=${env.compositeHashSha256}`);
    }
    if (params.expectedRevisionHash !== undefined && !sameHex(computed, params.expectedRevisionHash)) {
      throw new Rejection("hash_mismatch", "T-41 expectedRevisionHash does not match the canonical R3.0 hash");
    }
    requireValidSignature(params, env);

    const artifact: VerifiedSignature = Object.freeze({
      [verifiedSignatureBrand]: true as const,
      urlPath: params.urlPath,
      ...target,
      compositeHashSha256: computed,
      keyId: env.keyId,
      signedAt: env.signedAt,
      verifiedAt: params.nowUtc,
    });
    minted.add(artifact);
    return { status: "verified", artifact };
  } catch (err) {
    // SIG-06: every failure, expected or not, is a rejection.
    return {
      status: "rejected",
      reason: err instanceof Rejection ? err.reason : "invalid_signature",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface UnsignedPageInput {
  readonly urlPath: string;
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  readonly renderedHtml: string;
  readonly sameOriginAssets: readonly AssetHashEntry[];
  readonly keyId: string;
  readonly editorId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly signedAt: UtcTimestamp;
}

/** Builds the fields an editor is about to sign, with a fresh 128-bit nonce. */
export function preparePageSigningFields(input: UnsignedPageInput): PageSigningFields {
  return {
    purpose: R3_0_PAGE_SIGN_PURPOSE,
    urlPath: input.urlPath,
    plane: input.plane,
    cohort: input.cohort,
    compositeHashSha256: computeR30CompositeHash(input).compositeHashSha256,
    sensitiveEvent: "none",
    editorId: input.editorId,
    authorId: input.authorId,
    reviewerId: input.reviewerId,
    keyId: input.keyId,
    signedAt: input.signedAt,
    nonce: crypto.randomBytes(16).toString("base64url"),
  };
}

/** Signs prepared fields with an in-memory RFC 8032 key (tests and offline tooling, SIG-03). */
export function signPageFieldsRfc8032(fields: PageSigningFields, privateKeyPem: string): PageSignatureEnvelope {
  const signature = crypto.sign(null, buildPageSigningMessage(fields), crypto.createPrivateKey(privateKeyPem));
  return { schemaVersion: 1, algorithm: "ed25519-rfc8032", ...fields, signature: signature.toString("base64") };
}
