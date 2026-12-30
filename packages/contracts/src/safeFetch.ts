/**
 * T-04 / SEC-06 / SPEC_AMENDMENT A6 (limits per source since 2026-12-24-NEWSROOM D1) Hardened Live .gov Fetcher
 *
 * Security invariants enforced:
 *  1. Uses undici.request() with `Accept-Encoding: identity`
 *  2. Rejects any non-identity `Content-Encoding` header UNREAD (body destroyed before decompression — CRIT-05).
 *     A caller may allow gzip for a host that serves nothing else (the eCFR API answers 406 otherwise). The body
 *     cap then holds twice: for the bytes on the wire, and inside zlib for the bytes that come out.
 *  3. Exact per-agency `allowedHostnames` (never *.gov / *.mil wildcards)
 *  4. DNS resolution + public-IP pinning rejecting RFC 1918, loopback, link-local, CGNAT, ULA, multicast, metadata (169.254.169.254)
 *  5. Manual redirect loop capped at max 3 hops, each re-validated for HTTPS, hostname allowlist, and public IP
 *  6. Hard body cap enforced while streaming chunks. 1 MB unless the source registry sets another
 *  7. Hard AbortSignal timeout. 5 s unless the source registry sets another
 *  8. A POST never follows a redirect, so a body goes only to the address the caller named
 */
import dns from "node:dns/promises";
import net from "node:net";
import { gunzipSync } from "node:zlib";
import { Agent, request as undiciRequest } from "undici";

export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB
export const DEFAULT_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_REDIRECTS = 3;
/** BLS and SEC refuse robots that do not say how to reach their owner. */
export const CONTACT_USER_AGENT = "LatestBreaking-OfficialDataIngestor/1.0 (+https://latestbreaking.com/contact)";

export class SafeFetchError extends Error {
  readonly code:
    | "INVALID_URL"
    | "PROTOCOL_NOT_HTTPS"
    | "HOSTNAME_NOT_ALLOWED"
    | "FORBIDDEN_IP"
    | "DNS_RESOLUTION_FAILED"
    | "UNSAFE_CONTENT_ENCODING"
    | "TOO_MANY_REDIRECTS"
    | "RESPONSE_TOO_LARGE"
    | "REQUEST_TIMEOUT"
    | "HTTP_ERROR";

  constructor(code: SafeFetchError["code"], message: string) {
    super(message);
    this.name = "SafeFetchError";
    this.code = code;
  }
}

export interface DnsLookupResult {
  readonly address: string;
  readonly family: 4 | 6;
}

export type DnsResolver = (hostname: string) => Promise<readonly DnsLookupResult[]>;

export interface SafeFetchOptions {
  readonly allowedHostnames: readonly string[];
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
  readonly userAgent?: string;
  /** Sends a POST with this JSON text. */
  readonly jsonBody?: string;
  /** Only for a host in the source registry that serves nothing but gzip. */
  readonly allowGzip?: boolean;
  /** Test-only override for hermetic unit/gate testing (T-04). Never enabled in production calls. */
  readonly allowInsecureLocalhostForTest?: boolean;
  readonly dnsResolver?: DnsResolver;
}

export interface SafeFetchResponse {
  readonly finalUrl: string;
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: Buffer;
  readonly pinnedIp: string;
  readonly redirectCount: number;
}

/**
 * Returns true if the given IPv4 or IPv6 address is non-public (private, loopback, link-local,
 * CGNAT, metadata, multicast, ULA, or IPv4-mapped non-public).
 */
export function isForbiddenIp(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase();
  const family = net.isIP(trimmed);
  if (family === 0) return true;

  if (family === 4) {
    const parts = trimmed.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts as [number, number, number, number];
    if (a === 0) return true; // 0.0.0.0/8 "this network"
    if (a === 10) return true; // 10.0.0.0/8 RFC 1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC 1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC 1918
    // 192.0.0.0/24 and 192.0.2.0/24 only. The rest of 192.0.0.0/16 is public, and whitehouse.gov is in it.
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relays
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return true; // documentation
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // IPv6: only 2000::/3 holds public addresses. Everything else is refused without a list: loopback, ULA, link-local,
  // multicast, and the ranges that carry an IPv4 address inside (::ffff:0:0/96, 64:ff9b::/96), in any spelling.
  const [first = "", second = ""] = trimmed.split(":");
  if (!/^[23][0-9a-f]{3}$/.test(first)) return true;
  if (first === "2002") return true; // 2002::/16 6to4, which carries an IPv4 address
  // 2001::/23 is special (Teredo, ORCHID), and 2001:db8::/32 is documentation. "2001::" has an empty second group.
  if (first === "2001" && (Number.parseInt(second || "0", 16) < 0x200 || second === "db8" || second === "0db8")) return true;
  if (first === "3fff" && Number.parseInt(second || "0", 16) < 0x1000) return true; // 3fff::/20 documentation
  return false;
}

async function defaultDnsResolver(hostname: string): Promise<readonly DnsLookupResult[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
}

export async function safeFetchOfficial(
  initialUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResponse> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const resolver = options.dnsResolver ?? defaultDnsResolver;
  const allowedSet = new Set(options.allowedHostnames.map((h) => h.toLowerCase()));

  let currentUrl = initialUrl;
  let redirectCount = 0;

  while (true) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new SafeFetchError("INVALID_URL", `Invalid URL: ${currentUrl}`);
    }

    const isTestHttp = options.allowInsecureLocalhostForTest === true && parsed.protocol === "http:";
    if (parsed.protocol !== "https:" && !isTestHttp) {
      throw new SafeFetchError("PROTOCOL_NOT_HTTPS", `Only https: is allowed, got ${parsed.protocol}`);
    }
    if (parsed.username !== "" || parsed.password !== "") {
      throw new SafeFetchError("INVALID_URL", "URL credentials are forbidden");
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!allowedSet.has(hostname)) {
      throw new SafeFetchError(
        "HOSTNAME_NOT_ALLOWED",
        `Hostname '${hostname}' is not in exact allowedHostnames list`,
      );
    }

    // Resolve and validate ALL IPs before connecting, then pin the validated IP on the Agent socket
    let addresses: readonly DnsLookupResult[];
    try {
      addresses = await resolver(hostname);
    } catch (err) {
      throw new SafeFetchError(
        "DNS_RESOLUTION_FAILED",
        `DNS lookup failed for ${hostname}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (addresses.length === 0) {
      throw new SafeFetchError("DNS_RESOLUTION_FAILED", `DNS returned zero addresses for ${hostname}`);
    }

    for (const entry of addresses) {
      if (!options.allowInsecureLocalhostForTest && isForbiddenIp(entry.address)) {
        throw new SafeFetchError(
          "FORBIDDEN_IP",
          `Hostname '${hostname}' resolved to forbidden non-public IP ${entry.address}`,
        );
      }
    }

    const pinned = addresses[0]!;
    const agent = new Agent({
      connect: {
        lookup: (_host, _opts, cb) => {
          cb(null, [{ address: pinned.address, family: pinned.family }]);
        },
      },
    });

    try {
      const response = await undiciRequest(parsed, {
        method: options.jsonBody === undefined ? "GET" : "POST",
        dispatcher: agent,
        headers: {
          "accept-encoding": options.allowGzip ? "gzip" : "identity",
          "user-agent": options.userAgent ?? CONTACT_USER_AGENT,
          ...(options.jsonBody === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(options.jsonBody === undefined ? {} : { body: options.jsonBody }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const statusCode = response.statusCode;

      // Manual redirect handling (re-validates every hop against HTTPS, hostname allowlist, and DNS/IP)
      if (statusCode === 301 || statusCode === 302 || statusCode === 303 || statusCode === 307 || statusCode === 308) {
        response.body.destroy();
        const locHeader = response.headers["location"];
        const location = Array.isArray(locHeader) ? locHeader[0] : locHeader;
        if (!location) {
          throw new SafeFetchError("HTTP_ERROR", `Redirect ${statusCode} missing Location header`);
        }
        redirectCount++;
        if (redirectCount > (options.jsonBody === undefined ? maxRedirects : 0)) {
          throw new SafeFetchError("TOO_MANY_REDIRECTS", `Exceeded the allowed number of redirects (${redirectCount - 1})`);
        }
        currentUrl = new URL(location, parsed).toString();
        continue;
      }

      // CRIT-05: Check Content-Encoding BEFORE reading any body bytes
      const rawEncoding = response.headers["content-encoding"];
      const encoding = (Array.isArray(rawEncoding) ? rawEncoding.join(",") : rawEncoding ?? "")
        .trim()
        .toLowerCase();
      const zipped = options.allowGzip === true && encoding === "gzip";
      if (encoding !== "" && encoding !== "identity" && !zipped) {
        response.body.destroy();
        throw new SafeFetchError(
          "UNSAFE_CONTENT_ENCODING",
          `Rejected non-identity Content-Encoding '${encoding}' unread (CRIT-05 / SEC-06)`,
        );
      }

      // Enforce Content-Length pre-check if present
      const rawLen = response.headers["content-length"];
      const declaredLen = typeof rawLen === "string" ? Number.parseInt(rawLen, 10) : Number.NaN;
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
        response.body.destroy();
        throw new SafeFetchError("RESPONSE_TOO_LARGE", `Content-Length ${declaredLen} exceeds maxBytes ${maxBytes}`);
      }

      // Stream body with hard byte cap
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of response.body) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > maxBytes) {
          response.body.destroy();
          throw new SafeFetchError("RESPONSE_TOO_LARGE", `Streamed body exceeded maxBytes ${maxBytes}`);
        }
        chunks.push(buf);
      }

      const received = Buffer.concat(chunks, totalBytes);
      let body = received;
      if (zipped) {
        try {
          body = gunzipSync(received, { maxOutputLength: maxBytes });
        } catch (err) {
          throw new SafeFetchError("RESPONSE_TOO_LARGE", `The gzip body is broken or unpacks to more than ${maxBytes} bytes: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const rawCt = response.headers["content-type"];
      const contentType = Array.isArray(rawCt) ? (rawCt[0] ?? "") : (rawCt ?? "");
      return {
        finalUrl: parsed.toString(),
        statusCode,
        contentType,
        body,
        pinnedIp: pinned.address,
        redirectCount,
      };
    } catch (err) {
      if (err instanceof SafeFetchError) throw err;
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new SafeFetchError("REQUEST_TIMEOUT", `Request timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      await agent.close();
    }
  }
}
