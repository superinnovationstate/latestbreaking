/**
 * R3.10 Control Record Verifier (T-59 / SIG-10)
 *
 * Enforces:
 *  - Owner-root cryptographic signature
 *  - Strict monotonic sequence numbers (rejects replay and out-of-sequence records)
 *  - Asymmetric activation delay:
 *      * risk_increasing (add key, lift kill-switch, clear sensitiveEvent, policy loosen): >= 600s delay
 *      * risk_decreasing (activate kill-switch, revoke key): 0s immediate effect
 */
import crypto from "node:crypto";
import { encodeControlRecordMessage, RISK_INCREASING_MIN_DELAY_MS } from "../../contracts/src/controlPlane.ts";
import { parseUtcTimestamp, type ControlRecordPurpose, type UtcTimestamp } from "../../contracts/src/types.ts";

export const RISK_INCREASING_MIN_DELAY_SECONDS = RISK_INCREASING_MIN_DELAY_MS / 1000;

export interface SignedControlRecord<TPayload = Record<string, unknown>> {
  readonly schemaVersion: 1;
  readonly purpose: ControlRecordPurpose;
  readonly sequence: number;
  readonly signedAt: UtcTimestamp;
  readonly notBefore: UtcTimestamp;
  readonly riskDirection: "risk_increasing" | "risk_decreasing";
  readonly payload: TPayload;
  readonly keyId: string;
  readonly signatureBase64: string;
}

export type ControlRecordFailureReason =
  | "unsigned"
  | "invalid_signature"
  | "replay_or_out_of_sequence"
  | "insufficient_activation_delay"
  | "not_yet_effective"
  | "invalid_timestamp";

export type ControlRecordVerificationResult<TPayload> =
  | { readonly status: "accepted"; readonly record: SignedControlRecord<TPayload> }
  | { readonly status: "rejected"; readonly reason: ControlRecordFailureReason; readonly detail: string };

export function verifyControlRecord<TPayload>(params: {
  readonly record: SignedControlRecord<TPayload> | null | undefined;
  readonly ownerPublicKeyPem: string;
  readonly lastAppliedSequence: number;
  readonly nowUtc: UtcTimestamp;
}): ControlRecordVerificationResult<TPayload> {
  const rec = params.record;
  if (!rec || !rec.signatureBase64) {
    return { status: "rejected", reason: "unsigned", detail: "Missing signed R3.10 control record" };
  }
  if (rec.schemaVersion !== 1 || (rec.riskDirection !== "risk_increasing" && rec.riskDirection !== "risk_decreasing")) {
    return { status: "rejected", reason: "invalid_signature", detail: "Invalid control record schemaVersion or riskDirection" };
  }

  // Strictly monotonic sequence check (rejects replay and skipped/out-of-sequence records)
  if (!Number.isInteger(rec.sequence) || rec.sequence !== params.lastAppliedSequence + 1) {
    return {
      status: "rejected",
      reason: "replay_or_out_of_sequence",
      detail: `Expected sequence ${params.lastAppliedSequence + 1}, got ${rec.sequence}`,
    };
  }

  let signedAtMs: number;
  let notBeforeMs: number;
  let nowMs: number;
  try {
    signedAtMs = Date.parse(parseUtcTimestamp(rec.signedAt));
    notBeforeMs = Date.parse(parseUtcTimestamp(rec.notBefore));
    nowMs = Date.parse(parseUtcTimestamp(params.nowUtc));
  } catch (err) {
    return {
      status: "rejected",
      reason: "invalid_timestamp",
      detail: err instanceof Error ? err.message : "Unparseable UTC timestamp",
    };
  }

  // Verify owner root Ed25519 signature first
  try {
    const message = encodeControlRecordMessage({
      purpose: rec.purpose,
      sequence: rec.sequence,
      signedAt: rec.signedAt,
      notBefore: rec.notBefore,
      riskDirection: rec.riskDirection,
      payloadJson: JSON.stringify(rec.payload),
    });
    const pubKey = crypto.createPublicKey(params.ownerPublicKeyPem);
    if (pubKey.asymmetricKeyType !== "ed25519") {
      return { status: "rejected", reason: "invalid_signature", detail: "Control record verification key is not Ed25519" };
    }
    const sigBytes = Buffer.from(rec.signatureBase64, "base64");
    if (sigBytes.byteLength !== 64 || !crypto.verify(null, message, pubKey, sigBytes)) {
      return { status: "rejected", reason: "invalid_signature", detail: "Owner root signature verification failed" };
    }
  } catch (err) {
    return {
      status: "rejected",
      reason: "invalid_signature",
      detail: err instanceof Error ? err.message : String(err),
    };
  }

  // Asymmetric delay rule (R3.10 / T-59)
  if (rec.riskDirection === "risk_increasing") {
    const minDelayMs = RISK_INCREASING_MIN_DELAY_SECONDS * 1000;
    if (notBeforeMs - signedAtMs < minDelayMs) {
      return {
        status: "rejected",
        reason: "insufficient_activation_delay",
        detail: `Risk-increasing record requires >= ${RISK_INCREASING_MIN_DELAY_SECONDS}s delay between signedAt and notBefore`,
      };
    }
    if (nowMs < notBeforeMs) {
      return {
        status: "rejected",
        reason: "not_yet_effective",
        detail: `Risk-increasing record not effective until ${rec.notBefore} (now=${params.nowUtc})`,
      };
    }
  }
  // risk_decreasing applies immediately (0s delay)

  return { status: "accepted", record: rec };
}

export function signControlRecordRfc8032<TPayload>(params: {
  readonly purpose: ControlRecordPurpose;
  readonly sequence: number;
  readonly signedAt: UtcTimestamp;
  readonly notBefore: UtcTimestamp;
  readonly riskDirection: "risk_increasing" | "risk_decreasing";
  readonly payload: TPayload;
  readonly keyId: string;
  readonly ownerPrivateKeyPem: string;
}): SignedControlRecord<TPayload> {
  const message = encodeControlRecordMessage({
    purpose: params.purpose,
    sequence: params.sequence,
    signedAt: params.signedAt,
    notBefore: params.notBefore,
    riskDirection: params.riskDirection,
    payloadJson: JSON.stringify(params.payload),
  });
  const priv = crypto.createPrivateKey(params.ownerPrivateKeyPem);
  const sig = crypto.sign(null, message, priv).toString("base64");
  return {
    schemaVersion: 1,
    purpose: params.purpose,
    sequence: params.sequence,
    signedAt: params.signedAt,
    notBefore: params.notBefore,
    riskDirection: params.riskDirection,
    payload: params.payload,
    keyId: params.keyId,
    signatureBase64: sig,
  };
}
