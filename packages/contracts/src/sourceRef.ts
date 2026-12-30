/**
 * Typed Official Source Reference & Hostname Allowlist Validator
 * Enforces SEC-02, T-25, CMS-06, SPEC_AMENDMENT A6 (exact per-agency allowedHostnames; zero Regional Fed / FRED / rival news).
 */
import type { SourceRef } from "./types.ts";

/** Exact per-agency official hostname allowlist (no wildcard *.gov / *.mil). */
export const OFFICIAL_AGENCY_ALLOWED_HOSTNAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  IRS: ["www.irs.gov", "irs.gov", "apps.irs.gov"],
  "US Treasury": ["api.fiscaldata.treasury.gov", "home.treasury.gov", "www.treasurydirect.gov", "treasurydirect.gov"],
  "US Treasury (TreasuryDirect)": ["www.treasurydirect.gov", "treasurydirect.gov"],
  "US Treasury (Fiscal Data)": ["api.fiscaldata.treasury.gov", "fiscaldata.treasury.gov", "home.treasury.gov"],
  SSA: ["www.ssa.gov", "ssa.gov"],
  CMS: ["www.cms.gov", "cms.gov", "www.medicare.gov", "medicare.gov"],
  VA: ["www.va.gov", "va.gov", "www.benefits.va.gov", "www.ecfr.gov"],
  "VA (38 CFR § 4.25)": ["www.ecfr.gov", "www.va.gov", "va.gov", "www.benefits.va.gov"],
  BLS: ["api.bls.gov", "www.bls.gov", "bls.gov", "data.bls.gov"],
  BEA: ["apps.bea.gov", "www.bea.gov", "bea.gov"],
  "Federal Reserve Board": ["www.federalreserve.gov", "federalreserve.gov"],
  FHFA: ["www.fhfa.gov", "fhfa.gov"],
  HUD: ["www.hud.gov", "www.huduser.gov"],
  HHS: ["aspe.hhs.gov", "www.hhs.gov"],
  OPM: ["www.opm.gov", "opm.gov"],
  "DoD DTMO": ["www.travel.dod.mil", "www.dfas.mil"],
  "US Dept. of Education": ["studentaid.gov", "fsapartners.ed.gov", "financialaidtoolkit.ed.gov", "www.ed.gov"],
  "Federal Register": ["www.federalregister.gov", "www.ecfr.gov", "www.govinfo.gov"],
  "U.S. Congress": ["www.govinfo.gov", "www.congress.gov"],
  "IRS / SSA": ["www.irs.gov", "irs.gov", "www.ssa.gov", "ssa.gov"],
  "SSA / IRS": ["www.ssa.gov", "ssa.gov", "www.irs.gov", "irs.gov"],
  "FHFA / HUD": ["www.fhfa.gov", "fhfa.gov", "www.hud.gov", "www.huduser.gov"],
});

/**
 * Permanently forbidden hosts (T-25 / CMS-06):
 * - Regional Federal Reserve Banks & FRED (non-federal 17 U.S.C. § 105 copyright risk)
 * - Rival news publishers & wire services
 * - Image-generation / stock scraping endpoints
 */
export const FORBIDDEN_SOURCE_HOSTNAMES: ReadonlySet<string> = new Set([
  "fred.stlouisfed.org",
  "stlouisfed.org",
  "www.stlouisfed.org",
  "newyorkfed.org",
  "www.newyorkfed.org",
  "atlantafed.org",
  "www.atlantafed.org",
  "frbsf.org",
  "www.frbsf.org",
  "chicagofed.org",
  "www.chicagofed.org",
  "dallasfed.org",
  "www.dallasfed.org",
  "bostonfed.org",
  "clevelandfed.org",
  "kansascityfed.org",
  "minneapolisfed.org",
  "philadelphiafed.org",
  "richmondfed.org",
  "reuters.com",
  "www.reuters.com",
  "apnews.com",
  "www.apnews.com",
  "bloomberg.com",
  "www.bloomberg.com",
  "wsj.com",
  "www.wsj.com",
  "nytimes.com",
  "www.nytimes.com",
  "ft.com",
  "www.ft.com",
  "cnbc.com",
  "www.cnbc.com",
  "nerdwallet.com",
  "www.nerdwallet.com",
  "bankrate.com",
  "www.bankrate.com",
  "smartasset.com",
  "www.smartasset.com",
]);

export interface SourceRefValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export function getAllowedHostnamesForAgency(agency: string): readonly string[] {
  return OFFICIAL_AGENCY_ALLOWED_HOSTNAMES[agency] ?? [];
}

const OFFICIAL_HOSTNAMES: ReadonlySet<string> = new Set(Object.values(OFFICIAL_AGENCY_ALLOWED_HOSTNAMES).flat());

/** For a link that names no agency of its own, such as the record of a quotation. */
export function isOfficialUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, username, password, port, hostname } = new URL(url);
  return protocol === "https:" && username === "" && password === "" && port === "" && OFFICIAL_HOSTNAMES.has(hostname);
}

export function validateSourceRef(ref: SourceRef): SourceRefValidationResult {
  const errors: string[] = [];

  let parsed: URL;
  try {
    parsed = new URL(ref.url);
  } catch {
    return { ok: false, errors: [`Malformed SourceRef URL: ${ref.url}`] };
  }

  if (parsed.protocol !== "https:") {
    errors.push(`SourceRef URL must use https: protocol, got ${parsed.protocol}`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    errors.push(`SourceRef URL must not contain credentials`);
  }
  if (parsed.port !== "") {
    errors.push(`SourceRef URL must not specify a non-default port: ${parsed.port}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (FORBIDDEN_SOURCE_HOSTNAMES.has(host)) {
    errors.push(`Forbidden source hostname (Regional Fed/FRED or rival publisher): ${host}`);
  }

  const allowed = getAllowedHostnamesForAgency(ref.agency);
  if (allowed.length === 0) {
    errors.push(`Unknown or unapproved agency in SourceRef: ${ref.agency}`);
  } else if (!allowed.includes(host)) {
    errors.push(`Hostname '${host}' is not in exact allowlist for agency '${ref.agency}' (${allowed.join(", ")})`);
  }

  if (ref.documentTitle.trim().length < 3) {
    errors.push("SourceRef documentTitle must be at least 3 characters");
  }
  if (ref.authority.trim().length < 3) {
    errors.push("SourceRef authority citation is required");
  }

  return { ok: errors.length === 0, errors };
}
