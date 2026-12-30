/**
 * What runs on Cloudflare (SPEC_AMENDMENT_2026-12-20 A2, A8; SPEC_AMENDMENT_2026-12-23 B8).
 * scripts/deploy-edge.ts is the only reader.
 *
 *  - There are no Workers Static Assets. Every file comes from R2 through the Worker, from the one release that
 *    current.json names, so pages, scripts, feeds and the sitemap change together (2026-12-24-NEWSROOM D4).
 *  - No AdSense publisher ID is bound in any environment. Without one the Worker serves no ads at all.
 */
export interface EdgeDeployment {
  readonly scriptName: string;
  readonly hostname: string;
  /** Every release under its own prefix. */
  readonly siteBucket: string;
  readonly controlBucket: string;
  /** Written by the owner and by Logpush. The Worker has no binding to it. */
  readonly journalBucket: string;
  /** Lets a Logpush job read the Worker's log. Nothing is stored until scripts/pageview-archive.ts makes that job. */
  readonly logpush: boolean;
  /** Workers Analytics Engine creates it with the first pageview, and keeps three months. */
  readonly pageviewDataset: string;
}

export const EDGE_DEPLOYMENTS = {
  staging: {
    scriptName: "latestbreaking-edge-staging",
    hostname: "staging.latestbreaking.com",
    siteBucket: "latestbreaking-site-staging",
    controlBucket: "latestbreaking-control-staging",
    journalBucket: "latestbreaking-worm-journal-staging",
    logpush: false,
    pageviewDataset: "lb_pageviews_staging",
  },
  production: {
    scriptName: "latestbreaking-edge",
    hostname: "latestbreaking.com",
    siteBucket: "latestbreaking-site",
    controlBucket: "latestbreaking-control",
    journalBucket: "latestbreaking-worm-journal",
    logpush: true,
    pageviewDataset: "lb_pageviews",
  },
} as const satisfies Readonly<Record<string, EdgeDeployment>>;

/**
 * Bucket locks of the journal: nobody can overwrite or delete an object while its rule holds, whatever key they have.
 * Takedowns stay for good, because a restored backup has to replay them (T-63). Everything else, such as an archive of
 * pageview logs, stays 180 days (SPEC_AMENDMENT_2026-12-20 A8). When rules overlap, R2 applies the longest.
 */
export const JOURNAL_LOCKS = [
  { id: "takedowns-for-good", enabled: true, prefix: "journal/", condition: { type: "Indefinite" } },
  { id: "everything-180-days", enabled: true, prefix: "", condition: { type: "Age", maxAgeSeconds: 180 * 86_400 } },
] as const;

/**
 * A signed kill-sheet, takedown or edge manifest is written once. Without this lock, somebody with a key to the bucket
 * could delete the newest record, and a Worker that starts afterwards would believe the one before it (R3.10).
 */
export const CONTROL_LOCKS = [{ id: "records-for-good", enabled: true, prefix: "", condition: { type: "Indefinite" } }] as const;

/** Where Cloudflare writes the pageview log in the journal bucket (scripts/pageview-archive.ts). */
export const PAGEVIEW_LOG_PREFIX = "pageviews/";

/** The newsroom's private memory. The Worker has no binding to it. */
export const NEWSROOM_BUCKET = "latestbreaking-newsroom";
/** Its tick, and not the newsroom's cadence, which the owner sets without a deploy (packages/newsroom/src/control.ts). */
export const CLOCK = { scriptName: "latestbreaking-newsroom-clock", cron: "*/5 * * * *" } as const;

export type EdgeEnvironment = keyof typeof EDGE_DEPLOYMENTS;

export const WORKER_COMPATIBILITY_DATE = "2026-12-01";

export interface WorkerPublicKeys {
  /** Verifies kill-sheets and takedowns. */
  readonly ownerControl: string | null;
  /** Verifies edge manifests. */
  readonly releaseManifest: string | null;
}

/** The `metadata` part of Cloudflare's Worker upload. */
export function workerMetadata(params: {
  readonly environment: EdgeEnvironment;
  readonly keys: WorkerPublicKeys;
}): Readonly<Record<string, unknown>> {
  const target = EDGE_DEPLOYMENTS[params.environment];
  const text = (name: string, value: string) => ({ type: "plain_text", name, text: value });
  const bucket = (name: string, bucketName: string) => ({ type: "r2_bucket", name, bucket_name: bucketName });
  return {
    main_module: "index.js",
    compatibility_date: WORKER_COMPATIBILITY_DATE,
    logpush: target.logpush,
    bindings: [
      bucket("SITE_R2", target.siteBucket),
      bucket("CONTROL_R2", target.controlBucket),
      { type: "analytics_engine", name: "PAGEVIEWS", dataset: target.pageviewDataset },
      text("ENVIRONMENT", params.environment),
      text("CANONICAL_ORIGIN", `https://${target.hostname}`),
      ...(params.keys.ownerControl === null ? [] : [text("OWNER_ROOT_PUBLIC_KEY_PEM", params.keys.ownerControl)]),
      ...(params.keys.releaseManifest === null ? [] : [text("MANIFEST_PUBLIC_KEY_PEM", params.keys.releaseManifest)]),
    ],
  };
}
