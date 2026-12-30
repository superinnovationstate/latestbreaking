/**
 * R2 over its S3 address, with no npm package (SUP-06). It is used wherever an object must be created only once or
 * replaced only if nobody else has: R2 evaluates If-None-Match and If-Match atomically.
 * developers.cloudflare.com/r2/api/s3/api, read 2026-12-24. Signing: AWS Signature Version 4, region "auto".
 */
import crypto from "node:crypto";
import { computeRawSha256Hex } from "../../packages/signing/canonical.ts";
import type { ObjectStore } from "../../packages/newsroom/src/ledger.ts";

const TIMEOUT_MS = 60_000;
const ATTEMPTS = 4;
/** 100,000 objects. A longer listing is not one of our buckets. */
const MAX_LIST_PAGES = 100;

export interface BucketAccess {
  readonly accountId: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => Date;
  readonly pause?: (ms: number) => Promise<void>;
}

export interface StoredObject {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Without quotes. For an object written in one part it is the MD5 of its bytes. */
  readonly etag: string;
}

export interface ListedObject {
  readonly key: string;
  readonly etag: string;
}

export interface PutOptions {
  readonly contentType?: string;
  /** "absent" creates and never overwrites. An ETag replaces exactly that version. */
  readonly when?: "absent" | { readonly etag: string };
}

export interface Bucket {
  readonly get: (key: string) => Promise<StoredObject | null>;
  /** False when the condition did not hold. Nothing was written then. */
  readonly put: (key: string, bytes: Uint8Array<ArrayBuffer>, options?: PutOptions) => Promise<boolean>;
  readonly list: (prefix: string) => Promise<readonly ListedObject[]>;
  readonly delete: (key: string) => Promise<void>;
}

const hmac = (key: crypto.BinaryLike, data: string): Buffer => crypto.createHmac("sha256", key).update(data).digest();
const amzStamp = (at: Date): string => at.toISOString().replace(/[-:]|\.\d{3}/g, "");
/** RFC 3986, which SigV4 needs. encodeURIComponent leaves five characters alone that must be escaped. */
const encode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const queryString = (query: Readonly<Record<string, string>>): string =>
  Object.entries(query)
    .map(([k, v]) => `${encode(k)}=${encode(v)}`)
    .sort()
    .join("&");

export interface SignableRequest {
  readonly method: string;
  readonly host: string;
  /** Already escaped. */
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly bodySha256: string;
  readonly region: string;
}

/** The Authorization header for a request (AWS Signature Version 4). Pure, so it is tested against AWS's own example. */
export function authorization(request: SignableRequest, access: Pick<BucketAccess, "accessKeyId" | "secretAccessKey">, now: Date): string {
  const stamp = amzStamp(now);
  const day = stamp.slice(0, 8);
  const headers = Object.entries({ ...request.headers, host: request.host, "x-amz-content-sha256": request.bodySha256, "x-amz-date": stamp })
    .map(([name, value]) => [name.toLowerCase(), value.trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signed = headers.map(([name]) => name).join(";");
  const canonical = [request.method, request.path, queryString(request.query), ...headers.map(([k, v]) => `${k}:${v}`), "", signed, request.bodySha256].join("\n");
  const scope = `${day}/${request.region}/s3/aws4_request`;
  const key = [request.region, "s3", "aws4_request"].reduce<Buffer>((k, part) => hmac(k, part), hmac(`AWS4${access.secretAccessKey}`, day));
  const signature = hmac(key, ["AWS4-HMAC-SHA256", stamp, scope, computeRawSha256Hex(canonical)].join("\n")).toString("hex");
  return `AWS4-HMAC-SHA256 Credential=${access.accessKeyId}/${scope},SignedHeaders=${signed},Signature=${signature}`;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (text: string): string => text.replace(/&(amp|lt|gt|quot|apos);/g, (whole, name: string) => ENTITIES[name] ?? whole);
const unquote = (etag: string): string => etag.replaceAll('"', "");

interface CallOptions {
  readonly query?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Uint8Array<ArrayBuffer>;
}

export function openBucket(access: BucketAccess): Bucket {
  const doFetch = access.fetchFn ?? fetch;
  const now = access.now ?? (() => new Date());
  const pause = access.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const host = `${access.accountId}.r2.cloudflarestorage.com`;

  /** `retried` is true when an earlier try may have reached R2 although its answer was lost. */
  const call = async (method: string, key: string, options: CallOptions = {}): Promise<{ readonly response: Response; readonly retried: boolean }> => {
    const path = `/${access.bucket}${key === "" ? "" : `/${key.split("/").map(encode).join("/")}`}`;
    const query = options.query ?? {};
    const headers = options.headers ?? {};
    const bodySha256 = computeRawSha256Hex(options.body ?? "");
    const search = queryString(query);
    for (let attempt = 1; ; attempt++) {
      const at = now();
      let failure: string;
      try {
        const response = await doFetch(`https://${host}${path}${search === "" ? "" : `?${search}`}`, {
          method,
          headers: {
            ...headers,
            "x-amz-content-sha256": bodySha256,
            "x-amz-date": amzStamp(at),
            authorization: authorization({ method, host, path, query, headers, bodySha256, region: "auto" }, access, at),
          },
          ...(options.body === undefined ? {} : { body: options.body }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status < 500 && response.status !== 429) return { response, retried: attempt > 1 };
        failure = `HTTP ${response.status}`;
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
      }
      if (attempt === ATTEMPTS) throw new Error(`R2 ${method} ${access.bucket}/${key}: ${failure}`);
      await pause(1_000 * 2 ** (attempt - 1));
    }
  };
  const refuse = async (response: Response, what: string): Promise<never> => {
    const code = /<Code>([A-Za-z0-9]{1,60})<\/Code>/.exec(await response.text())?.[1] ?? "no code";
    throw new Error(`R2 ${what}: HTTP ${response.status} ${code}`);
  };
  const get = async (key: string): Promise<StoredObject | null> => {
    const { response } = await call("GET", key);
    if (response.status === 404) return null;
    if (!response.ok) return refuse(response, `GET ${key}`);
    return { bytes: new Uint8Array(await response.arrayBuffer()), etag: unquote(response.headers.get("ETag") ?? "") };
  };

  return {
    get,
    async put(key, bytes, { contentType = "application/octet-stream", when } = {}) {
      const condition: Readonly<Record<string, string>> = when === undefined ? {} : when === "absent" ? { "if-none-match": "*" } : { "if-match": `"${when.etag}"` };
      const { response, retried } = await call("PUT", key, { body: bytes, headers: { "content-type": contentType, ...condition } });
      if (when !== undefined && response.status === 412) {
        // The try whose answer was lost may be the one that won. Its bytes are then in the bucket.
        const there = retried ? await get(key) : null;
        return there !== null && Buffer.from(there.bytes).equals(bytes);
      }
      if (!response.ok) return refuse(response, `PUT ${key}`);
      return true;
    },
    async list(prefix) {
      const found: ListedObject[] = [];
      let token = "";
      for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        const { response } = await call("GET", "", { query: { "list-type": "2", "max-keys": "1000", prefix, ...(token === "" ? {} : { "continuation-token": token }) } });
        if (!response.ok) return refuse(response, `LIST ${prefix}`);
        const xml = await response.text();
        for (const [entry] of xml.matchAll(/<Contents>[\s\S]*?<\/Contents>/g)) {
          const key = /<Key>([^<]+)<\/Key>/.exec(entry)?.[1];
          if (key === undefined) throw new Error(`R2 LIST ${prefix}: an entry has no key`);
          found.push({ key: unescapeXml(key), etag: unquote(unescapeXml(/<ETag>([^<]*)<\/ETag>/.exec(entry)?.[1] ?? "")) });
        }
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) return found.sort((a, b) => (a.key < b.key ? -1 : 1));
        token = unescapeXml(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "");
        if (token === "") throw new Error(`R2 LIST ${prefix}: the list was cut short without a token`);
      }
      throw new Error(`R2 LIST ${prefix}: more than ${MAX_LIST_PAGES * 1_000} objects`);
    },
    async delete(key) {
      const { response } = await call("DELETE", key);
      if (!response.ok && response.status !== 404) await refuse(response, `DELETE ${key}`);
    },
  };
}

/** The newsroom's view of a bucket. It has no way to overwrite or delete. */
export const createOnlyStore = (bucket: Bucket): ObjectStore => ({
  get: async (key) => (await bucket.get(key))?.bytes ?? null,
  createOnly: (key, bytes) => bucket.put(key, new Uint8Array(bytes), { when: "absent" }),
  list: async (prefix) => (await bucket.list(prefix)).map((o) => o.key),
});

/** Reads one bucket's credentials from the environment. Messages name the variable and never its value. */
export function bucketFromEnv(bucket: string, prefix: string, env: NodeJS.ProcessEnv = process.env): Bucket {
  const read = (name: string, form: RegExp): string => {
    const value = env[name];
    if (!value || !form.test(value)) throw new Error(`${name} is not set, or not in the right form`);
    return value;
  };
  return openBucket({
    bucket,
    accountId: read("CLOUDFLARE_ACCOUNT_ID", /^[0-9a-f]{32}$/),
    accessKeyId: read(`${prefix}_ACCESS_KEY_ID`, /^[0-9a-f]{32}$/),
    secretAccessKey: read(`${prefix}_SECRET_ACCESS_KEY`, /^[0-9a-f]{64}$/),
  });
}
