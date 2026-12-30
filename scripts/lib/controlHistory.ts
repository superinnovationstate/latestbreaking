/**
 * Reads and extends a local copy of the CONTROL_R2 bucket (R3.10 / T-59).
 *
 * The next sequence, the state it builds on and its risk direction all come from records whose signatures
 * verify here. None of them is typed by hand, so a new record cannot silently drop earlier kills or takedowns.
 */
import fs from "node:fs";
import path from "node:path";
import {
  controlObjectKey,
  foldControlRecords,
  RISK_INCREASING_MIN_DELAY_MS,
  sequenceFromControlObjectKey,
  type ControlKind,
} from "../../packages/contracts/src/controlPlane.ts";
import { parseUtcTimestamp, type UtcTimestamp } from "../../packages/contracts/src/types.ts";
import {
  signControlRecordRfc8032,
  verifyControlRecord,
  type SignedControlRecord,
} from "../../packages/signing/src/controlRecord.ts";

export interface ControlHistory<T> {
  readonly lastSequence: number;
  /** Payload of the newest record, which may still be waiting out its delay. New records build on it. */
  readonly latest: T;
  /** Payload the edge applies right now. */
  readonly inForce: T;
}

function verified<T>(record: SignedControlRecord<T>, publicKeyPem: string, name: string): SignedControlRecord<T> {
  const check = verifyControlRecord({
    record,
    ownerPublicKeyPem: publicKeyPem,
    lastAppliedSequence: record.sequence - 1,
    nowUtc: record.notBefore,
  });
  if (check.status === "rejected") throw new Error(`${name}: ${check.reason}: ${check.detail}`);
  return check.record;
}

export function loadControlHistory<T>(params: {
  readonly kind: ControlKind<T>;
  readonly stateDir: string;
  readonly publicKeyPem: string;
  readonly nowUtc: UtcTimestamp;
  /** Must be true for the first record ever, and false once one exists. */
  readonly genesis: boolean;
}): ControlHistory<T> {
  const { kind } = params;
  const dir = path.join(params.stateDir, kind.prefix);
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  if (names.length === 0) {
    if (!params.genesis) {
      throw new Error(`No records in ${dir}. Download the bucket first, or pass --genesis for the first record ever`);
    }
    return { lastSequence: 0, latest: kind.baseline, inForce: kind.baseline };
  }
  if (params.genesis) throw new Error(`--genesis was passed, but ${dir} already holds ${names.length} record(s)`);

  // Key order is newest first.
  const records = names.toReversed().map((name) => {
    const sequence = sequenceFromControlObjectKey(kind.prefix, `${kind.prefix}${name}`);
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    if (typeof parsed !== "object" || parsed === null) throw new Error(`${name} is not a JSON object`);
    const record = verified(parsed as SignedControlRecord<unknown>, params.publicKeyPem, name);
    const { payload } = record;
    if (record.sequence !== sequence || record.purpose !== kind.purpose || !kind.isPayload(payload)) {
      throw new Error(`${name} does not match its name, purpose or payload shape`);
    }
    return {
      sequence,
      signedAtMs: Date.parse(record.signedAt),
      notBeforeMs: Date.parse(record.notBefore),
      riskDirection: record.riskDirection,
      payload,
    };
  });
  records.forEach((r, i) => {
    if (i > 0 && r.sequence !== records[i - 1]!.sequence + 1) throw new Error(`Sequence gap before ${r.sequence} in ${dir}`);
  });
  const inForce = foldControlRecords({
    recordsOldestFirst: records,
    baseline: kind.baseline,
    increasesRisk: kind.increasesRisk,
    nowMs: Date.parse(params.nowUtc),
  });
  if (inForce === null) throw new Error(`${dir} is incomplete: download every record, not only the newest ones`);
  const last = records.at(-1)!;
  return { lastSequence: last.sequence, latest: last.payload, inForce };
}

/** Signs the next record. It waits 10 minutes if it raises risk against the live or the pending state. */
export function signNextControlRecord<T>(params: {
  readonly kind: ControlKind<T>;
  readonly history: ControlHistory<T>;
  readonly payload: T;
  readonly nowUtc: UtcTimestamp;
  readonly keyId: string;
  readonly privateKeyPem: string;
  readonly publicKeyPem: string;
}): SignedControlRecord<T> {
  const { kind, history, payload, nowUtc } = params;
  const raisesRisk = kind.increasesRisk(history.inForce, payload) || kind.increasesRisk(history.latest, payload);
  const record = signControlRecordRfc8032({
    purpose: kind.purpose,
    sequence: history.lastSequence + 1,
    signedAt: nowUtc,
    notBefore: raisesRisk
      ? parseUtcTimestamp(new Date(Date.parse(nowUtc) + RISK_INCREASING_MIN_DELAY_MS).toISOString())
      : nowUtc,
    riskDirection: raisesRisk ? "risk_increasing" : "risk_decreasing",
    payload,
    keyId: params.keyId,
    ownerPrivateKeyPem: params.privateKeyPem,
  });
  return verified(record, params.publicKeyPem, "new record");
}

/** Writes the record under its create-only name and returns that name. An existing file is never replaced. */
export function writeControlRecord<T>(stateDir: string, kind: ControlKind<T>, record: SignedControlRecord<T>): string {
  const key = controlObjectKey(kind.prefix, record.sequence);
  const file = path.join(stateDir, key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return key;
}
