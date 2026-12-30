/**
 * Edge Security Headers & Exact Content-Security-Policy Builders
 * Enforces SPEC_AMENDMENT A3 (CRIT-01), A5 (CRIT-06 / WebKit Bug 326340), A7 (HIGH-02), and SEC-04/SEC-05.
 */

export const VALID_PUBLISHER_ID_RE = /^ca-pub-\d{16}$/;
export const VALID_CALC_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const VALID_CSP_NONCE_RE = /^[A-Za-z0-9+/=]{22,24}$/;

export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()",
});

/**
 * Generates a fresh 128-bit cryptographic CSP nonce (base64, 24 chars matching [A-Za-z0-9+/=]{22,24}).
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

/**
 * Google's published strict CSP for AdSense (answer/16283098), plus directives that do not limit ad code.
 * Google supports no host allowlist because its ad domains change, so this policy has no frame-src,
 * connect-src, img-src or default-src. Browsers that honor the nonce ignore 'unsafe-inline', https: and http:.
 */
export function buildMonetizedUsCsp(nonce: string): string {
  if (!VALID_CSP_NONCE_RE.test(nonce)) {
    throw new Error("Invalid CSP nonce format");
  }
  return [
    "object-src 'none'",
    `script-src 'nonce-${nonce}' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

/**
 * Strict zero-script CSP for non-US, kill-switched, staging, neutral, unsigned, and Fact Sheet pages (SPEC_AMENDMENT A3/A7).
 */
export function buildAdFreeCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "frame-src 'self'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

/**
 * Exact SPEC_AMENDMENT A5 Calculator Iframe Sandbox CSP:
 *  - No `'self'` (eliminates Chromium W3C CSP3 §2.2.2 self-origin leak)
 *  - No `img-src`, no `connect-src`, no origin-wide `script-src`
 *  - NO `Integrity-Policy` header (WebKit Bug 326340)
 */
export function buildCalculatorFrameHeaders(slug: string, canonicalOrigin = "https://latestbreaking.com"): Headers {
  if (!VALID_CALC_SLUG_RE.test(slug)) {
    throw new Error(`Invalid calculator slug: ${slug}`);
  }
  const origin = canonicalOrigin.replace(/\/$/, "");
  const headers = new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Strict-Transport-Security", BASE_SECURITY_HEADERS["Strict-Transport-Security"]!);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Content-Security-Policy",
    `sandbox allow-scripts; default-src 'none'; script-src ${origin}/tools/calc/${slug}/; style-src ${origin}/tools/calc/${slug}/; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${origin}`,
  );
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cache-Control", "public, max-age=3600, no-transform");
  // Integrity-Policy is intentionally OMITTED per SPEC_AMENDMENT A5 (WebKit Bug 326340)
  return headers;
}

export function applyBaseSecurityHeaders(headers: Headers): void {
  for (const [k, v] of Object.entries(BASE_SECURITY_HEADERS)) {
    if (!headers.has(k)) {
      headers.set(k, v);
    }
  }
}
