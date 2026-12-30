/**
 * Edge control plane: signed kill-sheets, takedown tombstones and the edge manifest (R3.10 / T-59 / DATA-05).
 *
 * Records sit in CONTROL_R2 under create-only, sequence-keyed names (packages/contracts controlPlane.ts).
 * The Worker loads the newest few, verifies each signature with Web Crypto, and folds them into the state
 * in force. Failure modes:
 *   - kill-sheet or manifest unreadable, unsigned or missing: no ads;
 *   - tombstones unreadable or unsigned: last good state in this isolate, otherwise `unavailable` (503).
 */
import {
  CONTROL_RECORD_WINDOW,
  EDGE_MANIFEST,
  encodeControlRecordMessage,
  foldControlRecords,
  KILL_SHEET,
  sequenceFromControlObjectKey,
  TOMBSTONES,
  type ControlKind,
  type EdgeManifestPayload,
  type FoldableRecord,
  type KillSheetPayload,
  type TombstonesPayload,
} from "../../../packages/contracts/src/controlPlane.ts";
import type { ControlBucketLike, WorkerEnv } from "./types.ts";

export const CONTROL_STATE_TTL_MS = 60_000;

export type ControlState<T> =
  | {
      readonly kind: "in_force";
      readonly payload: T;
      /** Every payload in the loaded window, in force or not, newest first. Empty before the first record. */
      readonly signedPayloads: readonly T[];
    }
  | { readonly kind: "unavailable"; readonly reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importVerifyKey(pem: string | undefined): Promise<CryptoKey> {
  const body = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/.exec(pem ?? "")?.[1];
  if (!body) throw new Error("public key is not configured");
  return crypto.subtle.importKey("spki", base64ToBytes(body), { name: "Ed25519" }, false, ["verify"]);
}

async function readVerifiedRecord<T>(
  bucket: ControlBucketLike,
  kind: ControlKind<T>,
  key: string,
  sequence: number,
  verifyKey: CryptoKey,
): Promise<FoldableRecord<T>> {
  const object = await bucket.get(key);
  if (!object) throw new Error(`${key} disappeared while loading`);
  const record: unknown = JSON.parse(await object.text());
  if (
    !isRecord(record) ||
    record["schemaVersion"] !== 1 ||
    record["purpose"] !== kind.purpose ||
    record["sequence"] !== sequence ||
    typeof record["signedAt"] !== "string" ||
    typeof record["notBefore"] !== "string" ||
    (record["riskDirection"] !== "risk_increasing" && record["riskDirection"] !== "risk_decreasing") ||
    typeof record["signatureBase64"] !== "string"
  ) {
    throw new Error(`${key} is malformed or its sequence does not match its name`);
  }
  const { signedAt, notBefore, riskDirection, payload } = record;
  const message = encodeControlRecordMessage({
    purpose: kind.purpose,
    sequence,
    signedAt,
    notBefore,
    riskDirection,
    payloadJson: JSON.stringify(payload),
  });
  if (!(await crypto.subtle.verify("Ed25519", verifyKey, base64ToBytes(record["signatureBase64"]), message))) {
    throw new Error(`${key} has an invalid signature`);
  }
  if (!kind.isPayload(payload)) throw new Error(`${key} has an invalid payload`);
  const signedAtMs = Date.parse(signedAt);
  const notBeforeMs = Date.parse(notBefore);
  if (Number.isNaN(signedAtMs) || Number.isNaN(notBeforeMs)) throw new Error(`${key} has an invalid timestamp`);
  return { sequence, signedAtMs, notBeforeMs, riskDirection, payload };
}

/** Highest sequence this isolate has seen per prefix, so a deleted newest record cannot roll state back. */
const highestSeen = new Map<string, number>();
const cache = new Map<string, { readonly loadedAtMs: number; readonly state: ControlState<unknown> }>();
let lastGoodTombstones: ControlState<TombstonesPayload> | null = null;

export function clearEdgeControlCache(): void {
  highestSeen.clear();
  cache.clear();
  lastGoodTombstones = null;
}

async function loadControlState<T>(
  env: WorkerEnv,
  kind: ControlKind<T>,
  publicKeyPem: string | undefined,
  nowMs: number,
): Promise<ControlState<T>> {
  try {
    const listed = await env.CONTROL_R2.list({ prefix: kind.prefix, limit: CONTROL_RECORD_WINDOW });
    const entries = listed.objects.map(({ key }) => ({ key, sequence: sequenceFromControlObjectKey(kind.prefix, key) }));
    const newestFirst = entries.map(({ key, sequence }) => {
      if (sequence === null) throw new Error(`unexpected object ${key}`);
      return { key, sequence };
    });
    const newest = newestFirst[0]?.sequence ?? 0;
    if (newest < (highestSeen.get(kind.prefix) ?? 0)) throw new Error("newest record has disappeared");
    if (newestFirst.length === 0) return { kind: "in_force", payload: kind.baseline, signedPayloads: [] };
    if (newestFirst.some((e, i) => i > 0 && e.sequence !== newestFirst[i - 1]!.sequence - 1)) {
      throw new Error("sequence gap");
    }
    const verifyKey = await importVerifyKey(publicKeyPem);
    const records = await Promise.all(
      newestFirst.map((e) => readVerifiedRecord(env.CONTROL_R2, kind, e.key, e.sequence, verifyKey)),
    );
    highestSeen.set(kind.prefix, newest);
    const payload = foldControlRecords({
      recordsOldestFirst: records.toReversed(),
      baseline: kind.baseline,
      increasesRisk: kind.increasesRisk,
      nowMs,
    });
    if (payload === null) return { kind: "unavailable", reason: "state in force is outside the loaded window" };
    return { kind: "in_force", payload, signedPayloads: records.map((r) => r.payload) };
  } catch (err) {
    return { kind: "unavailable", reason: err instanceof Error ? err.message : String(err) };
  }
}

async function cachedControlState<T>(
  env: WorkerEnv,
  kind: ControlKind<T>,
  publicKeyPem: string | undefined,
  nowMs: number,
): Promise<ControlState<T>> {
  const hit = cache.get(kind.prefix);
  // Only this function writes the cache, and it writes ControlState<T> under T's own prefix.
  if (hit && nowMs - hit.loadedAtMs < CONTROL_STATE_TTL_MS) return hit.state as ControlState<T>;
  const state = await loadControlState(env, kind, publicKeyPem, nowMs);
  cache.set(kind.prefix, { loadedAtMs: nowMs, state });
  return state;
}

/** Unavailable means every page is killed. */
export async function loadKillSheet(env: WorkerEnv, nowMs: number): Promise<KillSheetPayload> {
  const state = await cachedControlState(env, KILL_SHEET, env.OWNER_ROOT_PUBLIC_KEY_PEM, nowMs);
  return state.kind === "in_force" ? state.payload : KILL_SHEET.baseline;
}

/** Unavailable means no page may carry ads. The CI manifest key verifies this kind and nothing else. */
export function loadEdgeManifest(env: WorkerEnv, nowMs: number): Promise<ControlState<EdgeManifestPayload>> {
  return cachedControlState(env, EDGE_MANIFEST, env.MANIFEST_PUBLIC_KEY_PEM, nowMs);
}

/** A takedown must never lapse because of an outage, so an unreadable list falls back to the last good one. */
export async function loadTombstones(env: WorkerEnv, nowMs: number): Promise<ControlState<TombstonesPayload>> {
  const state = await cachedControlState(env, TOMBSTONES, env.OWNER_ROOT_PUBLIC_KEY_PEM, nowMs);
  if (state.kind === "in_force") {
    lastGoodTombstones = state;
    return state;
  }
  return lastGoodTombstones ?? state;
}
