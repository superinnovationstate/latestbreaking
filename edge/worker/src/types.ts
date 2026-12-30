/**
 * Minimal Web-Standard Cloudflare Workers Interface Types (zero external @cloudflare/workers-types dep, SUP-06).
 */

export interface R2ObjectBodyLike {
  readonly key: string;
  readonly etag: string;
  readonly size: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  /** Null when the object does not exist. */
  head(key: string): Promise<object | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { readonly httpMetadata?: { readonly contentType?: string } },
  ): Promise<void>;
}

export interface R2ListOptionsLike {
  readonly prefix: string;
  readonly limit: number;
}

/** Control records need a listing, so the newest sequence can be found. R2 lists keys in ascending order. */
export interface ControlBucketLike extends R2BucketLike {
  list(options: R2ListOptionsLike): Promise<{ readonly objects: readonly { readonly key: string }[] }>;
}

export interface CfPropertiesLike {
  readonly country?: string;
  readonly colo?: string;
  readonly asn?: number;
}

export type WorkerRequest = Request & {
  readonly cf?: CfPropertiesLike;
};

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface CacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

/** A Workers Analytics Engine dataset. Writing never blocks the response. */
export interface AnalyticsDatasetLike {
  writeDataPoint(point: { readonly indexes: readonly string[]; readonly blobs: readonly string[] }): void;
}

export interface WorkerEnv {
  readonly ENVIRONMENT?: string;
  readonly CANONICAL_ORIGIN?: string;
  /** Production-only Google AdSense publisher ID (ca-pub-\d{16}). MUST be absent in staging (T-35). */
  readonly ADSENSE_PUBLISHER_ID?: string;
  /** JSON map of uppercase unit names (e.g. RAIL_TOP_U) to numeric AdSense slot IDs. Missing units mean no ads. */
  readonly AD_SLOT_MAP_JSON?: string;
  /** Owner control key (SPKI PEM). Verifies kill-sheets and tombstones. */
  readonly OWNER_ROOT_PUBLIC_KEY_PEM?: string;
  /** CI release key (SPKI PEM). Verifies edge manifests only. */
  readonly MANIFEST_PUBLIC_KEY_PEM?: string;
  /** Every release, each under its own prefix, and current.json, which names the live one. */
  readonly SITE_R2: R2BucketLike;
  /** R2 bucket of signed, create-only control records under kill-sheet/, tombstones/ and edge-manifest/. */
  readonly CONTROL_R2: ControlBucketLike;
  /** Copies of ad-free pages near the reader (EDGE-05). The entry point sets it to Cloudflare's own cache. */
  readonly EDGE_CACHE?: CacheLike;
  /** Counts readers' pageviews for scripts/weekly-pageviews.ts. */
  readonly PAGEVIEWS?: AnalyticsDatasetLike;
  /** Optional custom logger sink for deterministic Logpush unit testing. */
  readonly LOG_SINK?: (line: string) => void;
}
