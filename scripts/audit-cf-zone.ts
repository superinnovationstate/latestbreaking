#!/usr/bin/env node
/**
 * Cloudflare zone audit (EDGE-03 / APS D-20): every feature that rewrites HTML or makes browsers prefetch pages must
 * be off. Once pages carry ads, Google's ad crawlers must also pass the WAF and the bot rules. It only reads, and an
 * answer that is missing or has another form counts as a failure.
 *
 * API, read 2026-12-25 on developers.cloudflare.com: /api/resources/zones/subresources/settings, /bot_management,
 * /rum/subresources/site_info, /waf/custom-rules/skip/options and /speed/optimization/content/speed-brain.
 */
import { runCli, UsageError } from "./lib/cli.ts";

export const EDGE_03_FORBIDDEN_ON_SETTINGS = [
  "email_obfuscation",
  "rocket_loader",
  "automatic_https_rewrites",
  "polish",
  "mirage",
  // Adds a Speculation-Rules header, which T-61 forbids. Free zones have it on by default.
  "speed_brain",
] as const;

const API = "https://api.cloudflare.com/client/v4";
const RUM_SITES_PER_PAGE = 50;
const MAX_RUM_PAGES = 20;

type JsonObject = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);
const objectsIn = (v: unknown): readonly JsonObject[] => (Array.isArray(v) ? v.filter(isObject) : []);

export interface CloudflareZoneAuditResult {
  readonly ok: boolean;
  readonly checkedSettings: Readonly<Record<string, string>>;
  readonly errors: readonly string[];
}

/** One condition that matches all of Google's crawlers: their network, or every bot Cloudflare has verified. */
const CRAWLER_CONDITION_RE = /^(?:ip\.(?:src|geoip)\.asnum (?:(?:eq|==) 15169|in \{ ?(?:\d+ )*15169(?: \d+)* ?\})|cf\.client\.bot)$/;

/** True for such a condition alone or joined with `or`. With `and` or `not` a rule can miss a crawler, so those are refused. */
export function matchesAllGoogleCrawlers(expression: string): boolean {
  const plain = expression.trim().replace(/\s+/g, " ").toLowerCase();
  if (/\b(?:and|not|xor)\b|&&|!|\^\^/.test(plain)) return false;
  return plain.split(/ or | ?\|\| ?/).some((condition) => CRAWLER_CONDITION_RE.test(condition.replace(/^[( ]+|[) ]+$/g, "")));
}

const STOPPING_ACTIONS: ReadonlySet<unknown> = new Set(["block", "challenge", "js_challenge", "managed_challenge"]);

/** Why Google's crawlers may be stopped, or null (HIGH-02 / D-20). Rules run in order, so the first that matches decides. */
export function findCrawlerRuleProblem(rules: readonly JsonObject[], phasesToSkip: readonly string[]): string | null {
  const enabled = rules.filter((r) => r["enabled"] !== false);
  const at = enabled.findIndex((r) => r["action"] === "skip" && typeof r["expression"] === "string" && matchesAllGoogleCrawlers(r["expression"]));
  if (at < 0) return "no enabled WAF 'skip' rule lets every crawler of Google's AS15169 through";
  if (enabled.slice(0, at).some((r) => STOPPING_ACTIONS.has(r["action"]))) return "a rule that blocks or challenges runs before the 'skip' rule for AS15169";
  const parameters = enabled[at]!["action_parameters"];
  const skips = isObject(parameters) ? parameters : {};
  if (skips["ruleset"] !== "current" && skips["phase"] !== "current") return "the 'skip' rule for AS15169 does not skip the remaining custom rules";
  const skipped = Array.isArray(skips["phases"]) ? (skips["phases"] as readonly unknown[]) : [];
  const missing = phasesToSkip.filter((phase) => !skipped.includes(phase));
  return missing.length === 0 ? null : `the 'skip' rule for AS15169 does not skip ${missing.join(" and ")}`;
}

export async function auditCloudflareZone(params: {
  readonly zoneId: string;
  readonly accountId: string;
  readonly apiToken: string;
  readonly requireGoogleCrawlerRule?: boolean;
  readonly fetchFn?: typeof fetch;
}): Promise<CloudflareZoneAuditResult> {
  const doFetch = params.fetchFn ?? fetch;
  const errors: string[] = [];
  const checkedSettings: Record<string, string> = {};

  /** The whole answer, or null after recording why there is none. */
  const read = async (route: string, what: string): Promise<JsonObject | null> => {
    try {
      const response = await doFetch(`${API}${route}`, { headers: { Authorization: `Bearer ${params.apiToken}` }, signal: AbortSignal.timeout(15_000) });
      const body: unknown = response.ok ? await response.json() : null;
      if (isObject(body) && body["success"] === true) return body;
      errors.push(`Cloudflare could not be asked about ${what}: HTTP ${response.status}`);
    } catch (err) {
      errors.push(`Cloudflare could not be asked about ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return null;
  };
  const expect = (name: string, value: unknown, wanted: string): void => {
    checkedSettings[name] = String(value ?? "unknown");
    if (checkedSettings[name] !== wanted) errors.push(`EDGE-03 FAIL: '${name}' is '${checkedSettings[name]}' (must be '${wanted}')`);
  };

  for (const setting of EDGE_03_FORBIDDEN_ON_SETTINGS) {
    const answer = await read(`/zones/${params.zoneId}/settings/${setting}`, `the setting '${setting}'`);
    if (answer) expect(setting, isObject(answer["result"]) ? answer["result"]["value"] : undefined, "off");
  }

  // JavaScript detections put a script into every page, and AI Labyrinth puts links into it.
  const answer = await read(`/zones/${params.zoneId}/bot_management`, "the bot settings");
  const bots = isObject(answer?.["result"]) ? answer["result"] : {};
  if (answer) {
    expect("bot_management.enable_js", bots["enable_js"], "false");
    expect("bot_management.crawler_protection", bots["crawler_protection"], "disabled");
  }

  // The Web Analytics beacon belongs to the account. Its sites say for which zone they inject it.
  const injecting: JsonObject[] = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const sites = await read(`/accounts/${params.accountId}/rum/site_info/list?per_page=${RUM_SITES_PER_PAGE}&page=${page}`, "Web Analytics");
    if (!sites) break;
    const total = isObject(sites["result_info"]) ? sites["result_info"]["total_count"] : undefined;
    const validTotal = typeof total === "number" && Number.isInteger(total) && total >= 0;
    pages = validTotal ? Math.ceil(total / RUM_SITES_PER_PAGE) : Number.NaN;
    if (!Array.isArray(sites["result"]) || !validTotal || !(pages <= MAX_RUM_PAGES)) {
      errors.push("Cloudflare's list of Web Analytics sites has another form, or is too long");
      break;
    }
    injecting.push(...objectsIn(sites["result"]).filter((s) => s["auto_install"] !== false && isObject(s["ruleset"]) && s["ruleset"]["zone_tag"] === params.zoneId && s["ruleset"]["enabled"] !== false));
    if (page >= pages) expect("web_analytics.auto_install", injecting.length > 0 ? "on" : "off", "off");
  }

  if (params.requireGoogleCrawlerRule) {
    // developers.cloudflare.com/waf/custom-rules/skip/options: no rule can skip Bot Fight Mode, only its Super variant.
    if (bots["fight_mode"] === true) errors.push("HIGH-02 / D-20 FAIL: Bot Fight Mode is on, and no rule can let Google's crawlers past it");
    else if (bots["fight_mode"] !== undefined && bots["fight_mode"] !== false) {
      errors.push(`HIGH-02 / D-20 FAIL: Bot Fight Mode has unexpected value '${String(bots["fight_mode"])}'`);
    }
    const superBotFightMode = Object.keys(bots).some((name) => name.startsWith("sbfm_"));
    const waf = await read(`/zones/${params.zoneId}/rulesets/phases/http_request_firewall_custom/entrypoint`, "the custom WAF rules");
    if (waf) {
      const rules = objectsIn(isObject(waf["result"]) ? waf["result"]["rules"] : undefined);
      const problem = findCrawlerRuleProblem(rules, ["http_request_firewall_managed", ...(superBotFightMode ? ["http_request_sbfm"] : [])]);
      if (problem !== null) errors.push(`HIGH-02 / D-20 FAIL: ${problem}`);
    }
  }

  return { ok: errors.length === 0, checkedSettings, errors };
}

const USAGE = `Usage: CF_ZONE_ID=<id> CLOUDFLARE_ACCOUNT_ID=<id> CF_AUDIT_TOKEN=<token> [REQUIRE_GOOGLE_CRAWLER_WAF_SKIP=true]
         node scripts/audit-cf-zone.ts

The token only reads: Zone Settings Read, Bot Management Read, Zone WAF Read and Account Settings Read.`;

if (import.meta.main) {
  await runCli(USAGE, async () => {
    const { CF_ZONE_ID: zoneId, CLOUDFLARE_ACCOUNT_ID: accountId, CF_AUDIT_TOKEN: apiToken } = process.env;
    if (!zoneId || !accountId || !apiToken) throw new UsageError("CF_ZONE_ID, CLOUDFLARE_ACCOUNT_ID and CF_AUDIT_TOKEN must be set");
    const requireGoogleCrawlerRule = process.env["REQUIRE_GOOGLE_CRAWLER_WAF_SKIP"] === "true";
    const result = await auditCloudflareZone({ zoneId, accountId, apiToken, requireGoogleCrawlerRule });
    for (const [setting, value] of Object.entries(result.checkedSettings)) console.log(`${setting} = ${value}`);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    console.log(`Cloudflare zone audit passed${requireGoogleCrawlerRule ? ", Google's ad crawlers included" : ""}`);
  });
}
