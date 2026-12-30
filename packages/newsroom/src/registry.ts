/**
 * The only addresses the newsroom reads (SPEC_AMENDMENT_2026-12-24-NEWSROOM D1, A6). Each source has its own limits and a
 * maximum age: an agency service can answer HTTP 200 with month-old data, and that counts as a failure.
 */
import { OFFICIAL_AGENCY_ALLOWED_HOSTNAMES } from "../../contracts/src/sourceRef.ts";

export interface SourceLimits {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly minIntervalS: number;
  readonly dailyRequests: number;
}

export type AdapterName = "feed" | "ics" | "fr_api" | "auctions" | "fiscal_data" | "html_list";

export interface SourceEntry {
  readonly id: string;
  readonly agency: string;
  readonly adapter: AdapterName;
  readonly url: string;
  /** Exact hosts, for the request, for its redirects, and for the links in its items. */
  readonly allowedHosts: readonly string[];
  readonly role: "trigger" | "calendar" | "figures";
  readonly limits: SourceLimits;
  readonly maxAgeHours: number;
  readonly rights: { readonly basis: string; readonly checkedOn: string };
  /** Whether it is read at all. What may be published is decided for each template and lane (promotion.ts). */
  readonly mode: "off" | "on";
  readonly note?: string;
  /** html_list only: the path of an item, and whether its date is printed before or after its link. */
  readonly list?: { readonly path: string; readonly dateIs: "before" | "after" };
}

const RIGHTS = { basis: "17 U.S.C. § 105, a work of the U.S. government", checkedOn: "2026-12-24" } as const;
const limits = (maxBytes: number, minIntervalS: number, dailyRequests: number, timeoutMs = 30_000): SourceLimits => ({ maxBytes, timeoutMs, minIntervalS, dailyRequests });
const FEED = limits(2_000_000, 600, 150);
const PAGE = limits(2_000_000, 1_800, 60);
const DAY_H = 24;

const FEDERAL_REGISTER = `https://www.federalregister.gov/api/v1/documents.json?per_page=100&order=newest${[
  "internal-revenue-service",
  "social-security-administration",
  "centers-for-medicare-medicaid-services",
  "veterans-affairs-department",
  "education-department",
  "housing-and-urban-development-department",
  "personnel-management-office",
  "federal-housing-finance-agency",
  "health-and-human-services-department",
]
  .map((agency) => `&conditions%5Bagencies%5D%5B%5D=${agency}`)
  .join("")}${["RULE", "NOTICE", "PRESDOCU"].map((t) => `&conditions%5Btype%5D%5B%5D=${t}`).join("")}${["document_number", "title", "type", "publication_date", "effective_on", "html_url"].map((f) => `&fields%5B%5D=${f}`).join("")}`;

export const SOURCES: readonly SourceEntry[] = [
  { id: "bls-cpi", agency: "BLS", adapter: "feed", url: "https://www.bls.gov/feed/cpi.rss", allowedHosts: ["www.bls.gov"], role: "trigger", limits: { ...FEED, timeoutMs: 60_000 }, maxAgeHours: 60 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "bls-jobs", agency: "BLS", adapter: "feed", url: "https://www.bls.gov/feed/empsit.rss", allowedHosts: ["www.bls.gov"], role: "trigger", limits: { ...FEED, timeoutMs: 60_000 }, maxAgeHours: 60 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "bls-calendar", agency: "BLS", adapter: "ics", url: "https://www.bls.gov/schedule/news_release/bls.ics", allowedHosts: ["www.bls.gov"], role: "calendar", limits: { ...PAGE, timeoutMs: 60_000, dailyRequests: 4, minIntervalS: 21_600 }, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "on", note: "On 2026-12-24 it ended on 2026-12-30. The OMB dates in releaseCalendar.ts cover 2027." },
  { id: "bea-releases", agency: "BEA", adapter: "feed", url: "https://apps.bea.gov/rss/rss.xml", allowedHosts: ["apps.bea.gov", "www.bea.gov"], role: "trigger", limits: FEED, maxAgeHours: 45 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "bea-calendar", agency: "BEA", adapter: "ics", url: "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics", allowedHosts: ["www.bea.gov"], role: "calendar", limits: { ...PAGE, dailyRequests: 4, minIntervalS: 21_600 }, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "fed-monetary", agency: "Federal Reserve Board", adapter: "feed", url: "https://www.federalreserve.gov/feeds/press_monetary.xml", allowedHosts: ["www.federalreserve.gov"], role: "trigger", limits: FEED, maxAgeHours: 60 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "federal-register", agency: "Federal Register", adapter: "fr_api", url: FEDERAL_REGISTER, allowedHosts: ["www.federalregister.gov"], role: "trigger", limits: { ...FEED, minIntervalS: 1_800, dailyRequests: 60 }, maxAgeHours: 6 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "govinfo-laws", agency: "U.S. Congress", adapter: "feed", url: "https://www.govinfo.gov/rss/plaw.xml", allowedHosts: ["www.govinfo.gov"], role: "trigger", limits: { ...FEED, minIntervalS: 1_800, dailyRequests: 60 }, maxAgeHours: 60 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "irs-news", agency: "IRS", adapter: "html_list", url: "https://www.irs.gov/newsroom/news-releases-for-current-month", allowedHosts: ["www.irs.gov"], role: "trigger", limits: PAGE, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "on", list: { path: "^/newsroom/(?!news-releases-|irs-guidance$|irs-tax-tips$|fact-sheets$|topics-in-the-news$|tax-relief-in|irs-statements-and|tax-articles|posters-to|working-families-tax-cuts$)[a-z0-9-]{20,}$", dateIs: "after" } },
  { id: "opm-news", agency: "OPM", adapter: "html_list", url: "https://www.opm.gov/news/news-releases/", allowedHosts: ["www.opm.gov"], role: "trigger", limits: PAGE, maxAgeHours: 45 * DAY_H, rights: RIGHTS, mode: "on", list: { path: "^/news/news-releases/[^/]+/$", dateIs: "after" } },
  { id: "fhfa-news", agency: "FHFA", adapter: "html_list", url: "https://www.fhfa.gov/news/news-release", allowedHosts: ["www.fhfa.gov"], role: "trigger", limits: PAGE, maxAgeHours: 60 * DAY_H, rights: RIGHTS, mode: "on", list: { path: "^/news/news-release/[^/]+$", dateIs: "before" } },
  { id: "cms-news", agency: "CMS", adapter: "feed", url: "https://www.cms.gov/newsroom/rss-feeds", allowedHosts: ["www.cms.gov"], role: "trigger", limits: FEED, maxAgeHours: 45 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "va-news", agency: "VA", adapter: "feed", url: "https://news.va.gov/feed/", allowedHosts: ["news.va.gov"], role: "trigger", limits: FEED, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "dol-news", agency: "DOL", adapter: "feed", url: "https://www.dol.gov/rss/releases.xml", allowedHosts: ["www.dol.gov"], role: "trigger", limits: FEED, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "white-house-actions", agency: "White House", adapter: "feed", url: "https://www.whitehouse.gov/presidential-actions/feed/", allowedHosts: ["www.whitehouse.gov"], role: "trigger", limits: FEED, maxAgeHours: 21 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "treasury-auctions", agency: "US Treasury (TreasuryDirect)", adapter: "auctions", url: "https://www.treasurydirect.gov/TA_WS/securities/announced?format=json&days=7", allowedHosts: ["www.treasurydirect.gov"], role: "figures", limits: { ...FEED, minIntervalS: 3_600, dailyRequests: 30 }, maxAgeHours: 9 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "treasury-debt", agency: "US Treasury (Fiscal Data)", adapter: "fiscal_data", url: "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page%5Bsize%5D=5", allowedHosts: ["api.fiscaldata.treasury.gov"], role: "figures", limits: { ...FEED, minIntervalS: 21_600, dailyRequests: 4 }, maxAgeHours: 6 * DAY_H, rights: RIGHTS, mode: "on" },
  { id: "ssa-press", agency: "SSA", adapter: "html_list", url: "https://www.ssa.gov/news/press/releases/", allowedHosts: ["www.ssa.gov"], role: "trigger", limits: PAGE, maxAgeHours: 45 * DAY_H, rights: RIGHTS, mode: "off", note: "HTTP 403 to this reader on 2026-12-24. The Federal Register entry covers SSA's notices, the yearly increase included.", list: { path: "^/news/press/releases/[0-9]{4}/", dateIs: "before" } },
  { id: "hhs-news", agency: "HHS", adapter: "feed", url: "https://www.hhs.gov/rss/news.xml", allowedHosts: ["www.hhs.gov"], role: "trigger", limits: FEED, maxAgeHours: 14 * DAY_H, rights: RIGHTS, mode: "off", note: "HTTP 403 to this reader on 2026-12-24. The poverty guidelines come through the Federal Register entry." },
];

export function sourceById(id: string): SourceEntry {
  const source = SOURCES.find((s) => s.id === id);
  if (!source) throw new Error(`No source '${id}' in the registry`);
  return source;
}

/** Hosts whose documents the site quotes, with room for the largest one seen on 2026-12-24 and nothing more. */
const DOCUMENT_LIMITS: Readonly<Record<string, { readonly maxBytes: number; readonly allowGzip?: true }>> = {
  "www.irs.gov": { maxBytes: 8_000_000 },
  "www.govinfo.gov": { maxBytes: 8_000_000 },
  "www.bls.gov": { maxBytes: 4_000_000 },
  // The eCFR service answers 406 to a reader that takes no compression.
  "www.ecfr.gov": { maxBytes: 8_000_000, allowGzip: true },
};
const DOCUMENT_HOSTS: ReadonlySet<string> = new Set([
  ...Object.values(OFFICIAL_AGENCY_ALLOWED_HOSTNAMES).flat(),
  ...SOURCES.flatMap((s) => s.allowedHosts),
  "uscode.house.gov",
  "www.census.gov",
  "myarmybenefits.us.army.mil",
]);

export interface DocumentLimits {
  readonly allowedHostnames: readonly string[];
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly allowGzip: boolean;
}

/** The limits for reading one official document. A host outside the registry is refused before any request. */
export function documentLimits(url: string): DocumentLimits {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error(`${url} must use https`);
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") throw new Error(`${url} must not carry credentials or a port`);
  const hostname = parsed.hostname.toLowerCase();
  if (!DOCUMENT_HOSTS.has(hostname)) throw new Error(`${hostname} is not in the source registry`);
  const own = Object.hasOwn(DOCUMENT_LIMITS, hostname) ? DOCUMENT_LIMITS[hostname] : undefined;
  return { allowedHostnames: [hostname], maxBytes: own?.maxBytes ?? 3_000_000, timeoutMs: 90_000, allowGzip: own?.allowGzip ?? false };
}
