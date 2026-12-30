/** R2's S3 address in memory: conditions, checksums as ETags and lists in pages. The real client talks to it. */
import { computeMd5Etag as md5 } from "../../packages/signing/canonical.ts";
import { openBucket, type Bucket } from "../../scripts/lib/r2.ts";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const ACCESS = { accountId: ACCOUNT, accessKeyId: "a".repeat(32), secretAccessKey: "b".repeat(64) };
const escapeXml = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

export interface FakeR2 {
  readonly bucket: Bucket;
  readonly objects: Map<string, Uint8Array<ArrayBuffer>>;
  /** Method and key of each request, in order. */
  readonly requests: string[];
  /** Runs before each request. It may throw, answer in place of R2, or change the bucket. */
  intercept: (request: { readonly method: string; readonly key: string; readonly apply: () => Promise<Response> }) => Promise<Response | null>;
  readonly text: (key: string) => string;
}

export function createFakeR2(name = "test-bucket", listPage = 7): FakeR2 {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const requests: string[] = [];

  const answer = async (url: URL, method: string, key: string, headers: Headers, body: unknown): Promise<Response> => {
    const there = objects.get(key);
    if (method === "GET" && key === "") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const from = Number(url.searchParams.get("continuation-token")?.replace("next/", "") ?? 0);
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const entries = keys.slice(from, from + listPage).map((k) => `<Contents><Key>${escapeXml(k)}</Key><ETag>&quot;${md5(objects.get(k)!)}&quot;</ETag></Contents>`);
      const more = from + listPage < keys.length;
      return new Response(`<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${entries.join("")}${more ? `<NextContinuationToken>next/${from + listPage}</NextContinuationToken>` : ""}</ListBucketResult>`);
    }
    if (method === "GET") return there ? new Response(there, { headers: { ETag: `"${md5(there)}"` } }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    if (method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    const [none, match] = [headers.get("if-none-match"), headers.get("if-match")];
    if ((none === "*" && there) || (match !== null && (!there || match !== `"${md5(there)}"`))) return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
    objects.set(key, new Uint8Array(await new Response(body as Uint8Array<ArrayBuffer>).arrayBuffer()));
    return new Response(null);
  };

  const fake: FakeR2 = {
    objects,
    requests,
    intercept: async () => null,
    text: (key) => new TextDecoder().decode(objects.get(key)),
    bucket: openBucket({
      ...ACCESS,
      bucket: name,
      pause: async () => {},
      fetchFn: async (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        const method = init?.method ?? "GET";
        if (url.origin !== `https://${ACCOUNT}.r2.cloudflarestorage.com` || !headers.get("authorization")?.startsWith(`AWS4-HMAC-SHA256 Credential=${ACCESS.accessKeyId}/`)) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
        const key = url.pathname.slice(`/${name}/`.length).split("/").map(decodeURIComponent).join("/");
        requests.push(`${method} ${key}`);
        const apply = (): Promise<Response> => answer(url, method, key, headers, init?.body);
        return (await fake.intercept({ method, key, apply })) ?? apply();
      },
    }),
  };
  return fake;
}
