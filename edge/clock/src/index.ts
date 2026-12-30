/**
 * The newsroom's first clock (SPEC_AMENDMENT_2026-12-24-NEWSROOM D5). GitHub can delay or drop its own schedules, so
 * a Cloudflare cron starts the workflow, and GitHub's schedule is the backup. Both may start the same time slot: the
 * workflow claims it with a create-only write, so the second run stops.
 *
 * It ticks every five minutes and reads the owner's switches each time (packages/newsroom/src/control.ts), so a new
 * cadence or a pause holds from the next tick, without a deploy. When they cannot be read it starts nothing.
 *
 * Its token can start workflows of one repository and nothing else. In the newsroom's bucket it only reads control
 * records. It reads no page and has no public address.
 */
import { inForce, readControl, startsSlot, TICK_MINUTES, type ControlReader, type InForce } from "../../../packages/newsroom/src/control.ts";

/** The two calls it makes on its R2 binding. */
export interface ClockBucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  list(options: { readonly prefix: string; readonly cursor?: string }): Promise<{ readonly objects: readonly { readonly key: string }[]; readonly truncated: boolean; readonly cursor?: string }>;
}

export interface ClockEnv {
  /** owner/name */
  readonly REPO: string;
  readonly DISPATCH_TOKEN: string;
  readonly NEWSROOM_R2: ClockBucket;
  /** Tests only. */
  readonly FETCH?: typeof fetch;
}

const ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;
/** Up to 1,000 names each. Nobody turns a switch ten thousand times. */
const MAX_LIST_PAGES = 10;

/** The sources at the start of each slot, and once an hour the drafts of Lane B. */
export function workflowsFor(scheduledMs: number, now: InForce): readonly string[] {
  if (now.mode === "off") return [];
  const at = new Date(scheduledMs);
  return [...(startsSlot(at, now.cadence) ? ["newsroom-sense.yml"] : []), ...(at.getUTCMinutes() < TICK_MINUTES ? ["newsroom-draft.yml"] : [])];
}

const readerOf = (bucket: ClockBucket): ControlReader => ({
  async get(key) {
    const object = await bucket.get(key);
    return object === null ? null : new Uint8Array(await object.arrayBuffer());
  },
  async list(prefix) {
    const keys: string[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
      const found = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
      keys.push(...found.objects.map((o) => o.key));
      if (!found.truncated) return keys;
      cursor = found.cursor;
    }
    throw new Error(`${prefix} holds too many objects`);
  },
});

async function start(env: ClockEnv, workflow: string): Promise<void> {
  let failure = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await (env.FETCH ?? fetch)(`https://api.github.com/repos/${env.REPO}/actions/workflows/${workflow}/dispatches`, {
        method: "POST",
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${env.DISPATCH_TOKEN}`, "User-Agent": "latestbreaking-clock", "X-GitHub-Api-Version": "2022-11-28" },
        body: JSON.stringify({ ref: "main", inputs: { clock: "cloudflare" } }),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return;
      failure = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) break;
    } catch (err) {
      failure = err instanceof Error ? err.name : "unknown error";
    }
  }
  // Shows as a failed cron run in Cloudflare. The backup clock starts the slot.
  throw new Error(`${workflow} was not started: ${failure}`);
}

export default {
  async scheduled(event: { readonly scheduledTime: number }, env: ClockEnv): Promise<void> {
    // The workflow applies NEWSROOM_MODE, which is not known here.
    const now = inForce("live", await readControl(readerOf(env.NEWSROOM_R2)));
    const results = await Promise.allSettled(workflowsFor(event.scheduledTime, now).map((workflow) => start(env, workflow)));
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
  },
};
