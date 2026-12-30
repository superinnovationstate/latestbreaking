/**
 * SINGLE CANONICAL R3.0 COMPOSITE HASHER (SIG-01)
 *
 * INVARIANT (SIG-01): This module is the SOLE location in the entire codebase permitted to
 * compute R3.0 composite hashes via node:crypto createHash('sha256'). Every caller (compiler,
 * verifier, T-41, T-53, edge manifest generator) MUST import from here.
 */
import crypto from "node:crypto";
import { stripClosedAdMarkers, type ParsedAdMarker } from "../contracts/src/adMarkup.ts";
import { canonicalJson } from "../contracts/src/canonicalJson.ts";
import type { AssetHashEntry, CohortTag, PageSignatureEnvelope, PublishPlane } from "../contracts/src/types.ts";
import { CANONICAL_SITE_ORIGIN, R3_0_PAGE_SIGN_PURPOSE } from "../contracts/src/types.ts";

export { AdMarkerGrammarError, stripClosedAdMarkers } from "../contracts/src/adMarkup.ts";
export type { ParsedAdMarker, StrippedHtmlResult } from "../contracts/src/adMarkup.ts";

/** Computes lowercase hex SHA-256 digest of raw bytes. */
export function computeRawSha256Hex(data: Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/** R2 names an object's bytes by their MD5 (its ETag). This compares an upload with a file, and is never a signature. */
export function computeMd5Etag(data: string | Uint8Array): string {
  return crypto.createHash("md5").update(data).digest("hex");
}

/** Computes RFC-compliant Subresource Integrity (SRI) sha384 attribute value. */
export function computeSriSha384(data: Uint8Array | string): string {
  const b64 = crypto.createHash("sha384").update(data).digest("base64");
  return `sha384-${b64}`;
}

export interface R30CompositeHashInput {
  readonly urlPath: string;
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  readonly renderedHtml: string;
  readonly sameOriginAssets: readonly AssetHashEntry[];
}

function updateLengthPrefixed(hash: crypto.Hash, value: string): void {
  const buf = Buffer.from(value, "utf8");
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(buf.byteLength, 0);
  hash.update(len);
  hash.update(buf);
}

/**
 * Computes the authoritative R3.0 composite SHA-256 hash over:
 *  - Domain separator + purpose + urlPath + plane + cohort
 *  - Rendered HTML bytes strictly outside closed ad-marker regions
 *  - Deterministic sorted list of every same-origin asset (path + sha256)
 */
export function computeR30CompositeHash(input: R30CompositeHashInput): {
  readonly compositeHashSha256: string;
  readonly htmlOutsideMarkers: string;
  readonly markers: readonly ParsedAdMarker[];
} {
  const stripped = stripClosedAdMarkers(input.renderedHtml);
  const hash = crypto.createHash("sha256");

  updateLengthPrefixed(hash, "LB-R3.0-COMPOSITE-V1");
  updateLengthPrefixed(hash, R3_0_PAGE_SIGN_PURPOSE);
  updateLengthPrefixed(hash, input.urlPath);
  updateLengthPrefixed(hash, input.plane);
  updateLengthPrefixed(hash, input.cohort);
  updateLengthPrefixed(hash, stripped.htmlOutsideMarkers);

  const sortedAssets = [...input.sameOriginAssets].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0,
  );

  const countBuf = Buffer.allocUnsafe(4);
  countBuf.writeUInt32BE(sortedAssets.length, 0);
  hash.update(countBuf);

  for (const asset of sortedAssets) {
    updateLengthPrefixed(hash, asset.path);
    updateLengthPrefixed(hash, asset.sha256.toLowerCase());
  }

  return {
    compositeHashSha256: hash.digest("hex"),
    htmlOutsideMarkers: stripped.htmlOutsideMarkers,
    markers: stripped.markers,
  };
}

export type PageSigningFields = Omit<PageSignatureEnvelope, "schemaVersion" | "algorithm" | "signature">;

/**
 * The R3.0 message an editor signs: UTF-8 JSON with sorted keys and no whitespace. It carries every
 * field R3.0 names, plus the cohort and the author and reviewer that R3.13 requires, so none of them
 * can be rewritten after signing.
 */
export function buildPageSigningMessage(fields: PageSigningFields): Buffer {
  return Buffer.from(
    canonicalJson({
      v: 1,
      purpose: fields.purpose,
      url: `${CANONICAL_SITE_ORIGIN}${fields.urlPath}`,
      plane: fields.plane,
      cohort: fields.cohort,
      contentHash: fields.compositeHashSha256.toLowerCase(),
      sensitiveEvent: fields.sensitiveEvent !== "none",
      editorId: fields.editorId,
      authorId: fields.authorId,
      reviewerId: fields.reviewerId,
      keyId: fields.keyId,
      signedAt: fields.signedAt,
      nonce: fields.nonce,
    }),
    "utf8",
  );
}

/** Bytes the owner signs for a whole governance document (key registry, pre-registration). */
export function buildOwnerDocumentMessage(purpose: string, document: unknown): Buffer {
  return Buffer.from(canonicalJson({ v: 1, purpose, document }), "utf8");
}
