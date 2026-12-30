/**
 * Edge Privacy & Restricted Data Processing (RDP / GPC) Handler (D-05 / D47 / T-60 / SPEC_AMENDMENT A7)
 *
 * - Reads `Sec-GPC: 1` header and first-party `lb_rdp=1` cookie before first byte of HTML.
 * - Handles zero-JS `POST /privacy/rdp` form submission setting/clearing `lb_rdp=1` cookie.
 */
import { applyBaseSecurityHeaders } from "./headers.ts";

function unquoteCookieValue(value: string): string {
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
}

export function parseCookieValues(cookieHeader: string | null, name: string): readonly string[] {
  if (!cookieHeader) return [];
  const values: string[] = [];
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === name) {
      values.push(unquoteCookieValue(trimmed.slice(eq + 1).trim()));
    }
  }
  return values;
}

export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  return parseCookieValues(cookieHeader, name)[0] ?? null;
}

/**
 * Returns true if the request demands Restricted Data Processing via `Sec-GPC: 1` OR `lb_rdp=1` cookie.
 */
export function isRdpRequested(request: Request): boolean {
  const gpc = request.headers.get("Sec-GPC")?.trim();
  if (gpc === "1") return true;
  return parseCookieValues(request.headers.get("Cookie"), "lb_rdp").includes("1");
}

const MAX_FORM_BYTES = 1024;

/** Missing headers do not prove same origin, so they count as cross-site. */
function isSameOriginRequest(request: Request, canonicalOrigin: string): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  return site !== null ? site === "same-origin" : request.headers.get("Origin") === canonicalOrigin;
}

/**
 * Zero-JS `POST /privacy/rdp`. `rdp=1` opts out and is honored from anywhere, because it only adds
 * protection. `rdp=0` removes a visitor's opt-out, so it needs a same-origin request (CSRF).
 *
 * The cookie is a readable preference, not a credential: ad-boot repeats the check in the browser (D-05).
 */
export async function handlePrivacyRdpPost(request: Request, canonicalOrigin: string): Promise<Response> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  applyBaseSecurityHeaders(headers);
  if (request.method !== "POST") {
    headers.set("Allow", "POST");
    return new Response("Method Not Allowed", { status: 405, headers });
  }
  if (Number(request.headers.get("Content-Length") ?? "0") > MAX_FORM_BYTES) {
    return new Response("Payload Too Large", { status: 413, headers });
  }
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_FORM_BYTES) return new Response("Payload Too Large", { status: 413, headers });
  const clearOptOut = new URLSearchParams(new TextDecoder().decode(body)).get("rdp") === "0";
  if (clearOptOut && !isSameOriginRequest(request, canonicalOrigin)) {
    return new Response("Forbidden", { status: 403, headers });
  }

  headers.set("Location", "/privacy");
  headers.set(
    "Set-Cookie",
    clearOptOut
      ? "lb_rdp=; Path=/; Secure; SameSite=Lax; Max-Age=0"
      : "lb_rdp=1; Path=/; Secure; SameSite=Lax; Max-Age=31536000",
  );
  return new Response(null, { status: 303, headers });
}
