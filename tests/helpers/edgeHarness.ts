/** An in-memory edge: R2 buckets, signed control records and Worker requests. */
import { clearEdgeControlCache } from "../../edge/worker/src/killSwitch.ts";
import { clearReleaseCache } from "../../edge/worker/src/release.ts";
import type { ControlBucketLike, R2BucketLike, R2ObjectBodyLike, WorkerEnv, WorkerRequest } from "../../edge/worker/src/types.ts";
import type { AdBootReference } from "../../packages/contracts/src/adMarkup.ts";
import {
  controlObjectKey,
  EDGE_MANIFEST,
  KILL_SHEET,
  TOMBSTONES,
  type ControlKind,
  type EdgeManifestPayload,
  type KillSheetPayload,
  type TombstonesPayload,
} from "../../packages/contracts/src/controlPlane.ts";
import { fileObject, htmlObject, POINTER_KEY, type ReleasePointer } from "../../packages/contracts/src/releasePointer.ts";
import { parseUtcTimestamp, type UtcTimestamp } from "../../packages/contracts/src/types.ts";
import type { SignedControlRecord } from "../../packages/signing/src/controlRecord.ts";
import { signNextControlRecord, type ControlHistory } from "../../scripts/lib/controlHistory.ts";
import type { EphemeralSigningContext, PemKeyPair } from "./signingFixture.ts";

export const PUBLISHER_ID = "ca-pub-1234567890123456";
export const HUMAN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36";
export const SLOT_MAP: Readonly<Record<string, string>> = {
  MOB_MID_1_U: "1111111111",
  RAIL_TOP_U: "2222222222",
  MOB_MID_1_N: "3333333333",
  RAIL_TOP_N: "4444444444",
};

export class MemoryBucket implements ControlBucketLike {
  readonly objects = new Map<string, string>();
  failing = false;

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    if (this.failing) throw new Error("R2 is unavailable");
    const text = this.objects.get(key);
    if (text === undefined) return null;
    const bytes = new TextEncoder().encode(text);
    return {
      key,
      etag: "",
      size: bytes.byteLength,
      text: async () => text,
      arrayBuffer: async () => bytes.buffer,
    };
  }

  async head(key: string): Promise<object | null> {
    return this.get(key);
  }

  async put(key: string, value: string | ArrayBuffer | ArrayBufferView): Promise<void> {
    if (typeof value !== "string") throw new TypeError("This test bucket stores text only");
    this.objects.set(key, value);
  }

  async list(options: { readonly prefix: string; readonly limit: number }) {
    if (this.failing) throw new Error("R2 is unavailable");
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(options.prefix)).sort();
    return { objects: keys.slice(0, options.limit).map((key) => ({ key })) };
  }
}

export const utcMinutesFromNow = (minutes: number): UtcTimestamp =>
  parseUtcTimestamp(new Date(Date.now() + minutes * 60_000).toISOString());

/** Signs consecutive records of one kind with the real CLI code and stores them the way an upload does. */
export class ControlSeries<T> {
  private history: ControlHistory<T>;
  private readonly bucket: MemoryBucket;
  private readonly kind: ControlKind<T>;
  private readonly keys: PemKeyPair;

  constructor(bucket: MemoryBucket, kind: ControlKind<T>, keys: PemKeyPair) {
    this.bucket = bucket;
    this.kind = kind;
    this.keys = keys;
    this.history = { lastSequence: 0, latest: kind.baseline, inForce: kind.baseline };
  }

  /** `minutesAgo` sets the signing time, so a delayed record can already be in force. */
  add(payload: T, minutesAgo = 0): SignedControlRecord<T> {
    const record = signNextControlRecord({
      kind: this.kind,
      history: this.history,
      payload,
      nowUtc: utcMinutesFromNow(-minutesAgo),
      keyId: "test-control",
      privateKeyPem: this.keys.privateKey,
      publicKeyPem: this.keys.publicKey,
    });
    this.store(record);
    this.history = { lastSequence: record.sequence, latest: payload, inForce: payload };
    return record;
  }

  store(record: SignedControlRecord<T>): void {
    this.bucket.objects.set(controlObjectKey(this.kind.prefix, record.sequence), JSON.stringify(record));
    clearEdgeControlCache();
  }
}

export const RELEASE_ID = "0123456789abcdef0123456789abcdef";
export const POINTER: ReleasePointer = { schemaVersion: 1, releaseId: RELEASE_ID, previousReleaseId: null, switchedAtUtc: "2026-12-24T10:00:00Z", removedPaths: [] };

/** The live release as two plain buckets, so a test sets a page by its key and never by its release. */
export function releaseBucket(html: MemoryBucket, files: MemoryBucket, pointer: () => ReleasePointer = () => POINTER): R2BucketLike {
  const views = [
    [htmlObject(RELEASE_ID, ""), html],
    [fileObject(RELEASE_ID, ""), files],
  ] as const;
  const read = async (key: string): Promise<R2ObjectBodyLike | null> => {
    if (key === POINTER_KEY) {
      if (html.failing) throw new Error("R2 is unavailable");
      const single = new MemoryBucket();
      single.objects.set(key, JSON.stringify(pointer()));
      return single.get(key);
    }
    const view = views.find(([prefix]) => key.startsWith(prefix));
    return view ? view[1].get(key.slice(view[0].length)) : null;
  };
  return { get: read, head: read, put: async () => assertReadOnly() };
}
const assertReadOnly = (): never => {
  throw new Error("The Worker never writes a release");
};

export interface EdgeHarness {
  readonly env: WorkerEnv;
  readonly html: MemoryBucket;
  /** Scripts, feeds and other files by their path. */
  readonly files: MemoryBucket;
  /** Pages the release pointer lists as removed. */
  readonly removedPaths: string[];
  readonly control: MemoryBucket;
  readonly killSheets: ControlSeries<KillSheetPayload>;
  readonly tombstones: ControlSeries<TombstonesPayload>;
  readonly manifests: ControlSeries<EdgeManifestPayload>;
  readonly logs: string[];
}

export const KILL_NOTHING: KillSheetPayload = { globalKilled: false, killedPaths: [], reason: "open" };

/** A production edge whose kill-switch is open. Callers add HTML and an edge manifest. */
export function createEdge(ctx: EphemeralSigningContext): EdgeHarness {
  const control = new MemoryBucket();
  const html = new MemoryBucket();
  const files = new MemoryBucket();
  const removedPaths: string[] = [];
  clearReleaseCache();
  const logs: string[] = [];
  const killSheets = new ControlSeries(control, KILL_SHEET, ctx.owner);
  killSheets.add(KILL_NOTHING, 60);
  return {
    html,
    files,
    removedPaths,
    control,
    logs,
    killSheets,
    tombstones: new ControlSeries(control, TOMBSTONES, ctx.owner),
    manifests: new ControlSeries(control, EDGE_MANIFEST, ctx.manifest),
    env: {
      ENVIRONMENT: "production",
      CANONICAL_ORIGIN: "https://latestbreaking.com",
      ADSENSE_PUBLISHER_ID: PUBLISHER_ID,
      AD_SLOT_MAP_JSON: JSON.stringify(SLOT_MAP),
      OWNER_ROOT_PUBLIC_KEY_PEM: ctx.owner.publicKey,
      MANIFEST_PUBLIC_KEY_PEM: ctx.manifest.publicKey,
      SITE_R2: releaseBucket(html, files, () => ({ ...POINTER, removedPaths: [...removedPaths] })),
      CONTROL_R2: control,
      LOG_SINK: (line) => logs.push(line),
    },
  };
}

export function manifestPayload(
  boot: AdBootReference,
  pages: EdgeManifestPayload["pages"],
  calculatorFrames: EdgeManifestPayload["calculatorFrames"] = {},
): EdgeManifestPayload {
  return { builtAtUtc: "2026-12-21T10:00:00Z", adBootPath: boot.publicPath, adBootSriSha384: boot.sriSha384, pages, calculatorFrames };
}

export function edgeRequest(
  pathAndQuery: string,
  init: RequestInit & { readonly country?: string; readonly origin?: string } = {},
): WorkerRequest {
  const { country = "US", origin = "https://latestbreaking.com", ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has("User-Agent")) headers.set("User-Agent", HUMAN_UA);
  return Object.assign(new Request(`${origin}${pathAndQuery}`, { ...rest, headers }), { cf: { country } });
}
