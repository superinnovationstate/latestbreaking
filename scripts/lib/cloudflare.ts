/** The few Cloudflare REST calls the deploy tools make. They are repeated on a temporary failure, unless `attempts` says no. */
const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 60_000;
const ATTEMPTS = 4;

export interface CloudflareAccess {
  readonly accountId: string;
  readonly apiToken: string;
  /** 1 for a call that must not run twice: an answer can get lost after Cloudflare has done the work. */
  readonly attempts?: number;
  readonly fetchFn?: typeof fetch;
  readonly pause?: (ms: number) => Promise<void>;
}

export class CloudflareError extends Error {
  readonly status: number;
  constructor(what: string, status: number, detail: string) {
    super(`${what}: HTTP ${status} ${detail}`);
    this.name = "CloudflareError";
    this.status = status;
  }
}

interface ApiAnswer {
  readonly success?: boolean;
  readonly result?: unknown;
  readonly errors?: readonly { readonly code: number; readonly message: string }[] | null;
}

function parseAnswer(text: string): ApiAnswer | null {
  try {
    return JSON.parse(text) as ApiAnswer;
  } catch {
    // A proxy's HTML error page. The caller reports the HTTP status.
    return null;
  }
}

/** Resolves to the `result` of Cloudflare's answer, which the caller has to check. */
export type CloudflareCall = (method: string, route: string, body?: FormData | { readonly json: unknown }) => Promise<unknown>;

export function cloudflareApi(access: CloudflareAccess): CloudflareCall {
  const doFetch = access.fetchFn ?? fetch;
  const pause = access.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  return async (method, route, body) => {
    const payload = body === undefined || body instanceof FormData ? body : JSON.stringify(body.json);
    for (let attempt = 1; ; attempt++) {
      let failure: CloudflareError;
      try {
        const response = await doFetch(`${API}/accounts/${access.accountId}${route}`, {
          method,
          headers: { Authorization: `Bearer ${access.apiToken}`, ...(typeof payload === "string" ? { "Content-Type": "application/json" } : {}) },
          ...(payload === undefined ? {} : { body: payload }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const answer = parseAnswer(await response.text());
        if (response.ok && answer?.success === true) return answer.result;
        failure = new CloudflareError(`${method} ${route}`, response.status, answer?.errors?.map((e) => `${e.code} ${e.message}`).join("; ") || "unexpected answer");
      } catch (err) {
        failure = new CloudflareError(`${method} ${route}`, 0, err instanceof Error ? err.message : String(err));
      }
      const temporary = failure.status === 0 || failure.status === 429 || failure.status >= 500;
      if (!temporary || attempt >= (access.attempts ?? ATTEMPTS)) throw failure;
      await pause(1_000 * 2 ** (attempt - 1));
    }
  };
}
