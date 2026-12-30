/**
 * Core Closed Types, Discriminated Unions, and Time Contracts
 * Enforces STY-01, STY-02, STY-03, CMS-01, SIG-02, SIG-06.
 */

declare const utcTimestampBrand: unique symbol;
declare const dayInAdsenseTzBrand: unique symbol;
declare const deskLocalDateBrand: unique symbol;

/** RFC 3339 UTC timestamp string (strictly Z-suffixed, STY-03). */
export type UtcTimestamp = string & { readonly [utcTimestampBrand]: true };

/** Calendar day YYYY-MM-DD explicitly bucketed in Google AdSense reporting timezone (America/Los_Angeles). */
export type DayInAdsenseTz = string & { readonly [dayInAdsenseTzBrand]: true };

/** Calendar day YYYY-MM-DD explicitly bucketed in the editorial desk's local timezone (America/New_York). */
export type DeskLocalDate = string & { readonly [deskLocalDateBrand]: true };

const RFC3339_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day;
}

/** Exhaustiveness helper required at every closed union branch (STY-02). */
export function assertNever(value: never, context = "Unhandled discriminated union member"): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

export function parseUtcTimestamp(input: string): UtcTimestamp {
  const m = RFC3339_UTC_RE.exec(input);
  if (!m) {
    throw new Error(`Invalid RFC 3339 UTC timestamp (must end in Z): ${input}`);
  }
  const [, y, mo, d, hh, mm, ss] = m;
  if (!isValidCalendarDate(Number(y), Number(mo), Number(d)) || Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) {
    throw new Error(`Invalid calendar date or time in UTC timestamp: ${input}`);
  }
  const ms = Date.parse(input);
  if (Number.isNaN(ms)) {
    throw new Error(`Unparseable UTC timestamp: ${input}`);
  }
  return input as UtcTimestamp;
}

export function parseDayInAdsenseTz(input: string): DayInAdsenseTz {
  const m = ISO_DATE_RE.exec(input);
  if (!m || !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
    throw new Error(`Invalid DayInAdsenseTz (expected valid YYYY-MM-DD): ${input}`);
  }
  return input as DayInAdsenseTz;
}

export function parseDeskLocalDate(input: string): DeskLocalDate {
  const m = ISO_DATE_RE.exec(input);
  if (!m || !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
    throw new Error(`Invalid DeskLocalDate (expected valid YYYY-MM-DD): ${input}`);
  }
  return input as DeskLocalDate;
}

/** Closed publish plane union (STY-02). Fact sheets and neutral pages can NEVER carry ads. */
export type PublishPlane =
  | "utility_reference"
  | "editorial_dispatch"
  | "fact_sheet"
  | "neutral_site";

/** Closed Step 0 cohort tag union (R3.13 / T-61 / STY-02). */
export type CohortTag = "utility" | "news" | "neutral";

/** Closed AdSense custom channel identifiers for Step 0 (SPEC_AMENDMENT A8). */
export type Step0CustomChannel = "step0_tools" | "step0_news";

/** Closed signing mode union (SPEC_AMENDMENT A4 / CRIT-03). */
export type SigningMode = "ed25519-sk-fido-up-uv" | "ed25519-rfc8032";

/** Closed R3.10 control record purposes (T-59 / SIG-10). */
export type ControlRecordPurpose =
  | "latestbreaking/r3.10/key-registry"
  | "latestbreaking/r3.10/kill-sheet"
  | "latestbreaking/r3.10/tombstones"
  | "latestbreaking/r3.10/edge-manifest"
  | "latestbreaking/r3.10/step0-preregistration"
  | "latestbreaking/r3.10/sensitive-event-clear"
  | "latestbreaking/r3.10/policy-update";

/** IndexNow: 8-128 characters from a-z, A-Z, 0-9 and hyphen. */
export const INDEXNOW_KEY_RE = /^[a-zA-Z0-9-]{8,128}$/;

export const FEED_PATHS = { news: "/feeds/news.atom", tools: "/feeds/tools.atom" } as const;
/** Google's public hub. Both feeds name it (W3C WebSub), and scripts/ping-websub.ts notifies it after each release. */
export const WEBSUB_HUB = "https://pubsubhubbub.appspot.com/" as const;

export const R3_0_PAGE_SIGN_PURPOSE = "latestbreaking/r3.0/sign" as const;
export const R3_10_CONTROL_NAMESPACE = "latestbreaking/r3.10/control" as const;
/** Production origin. Canonical URLs and signed messages always use it, whatever origin serves the page. */
export const CANONICAL_SITE_ORIGIN = "https://latestbreaking.com" as const;

/** Closed monetization state (STY-01 / STY-02 — replaces forbidden boolean flags). */
export type MonetizationState =
  | {
      readonly kind: "monetized";
      readonly cohort: "utility" | "news";
      readonly channel: Step0CustomChannel;
      readonly unitSuffix: "_u" | "_n";
    }
  | {
      readonly kind: "ad_free";
      readonly reason:
        | "unsigned"
        | "fact_sheet"
        | "neutral_page"
        | "sensitive_event"
        | "kill_switched"
        | "non_us_geo"
        | "verification_failed";
    };

/** Closed verification failure reasons (SIG-06 fail-closed). */
export type VerificationFailureReason =
  | "missing_signature"
  | "invalid_signature"
  | "wrong_purpose"
  | "wrong_url"
  | "wrong_plane"
  | "wrong_cohort"
  | "hash_mismatch"
  | "unknown_key"
  | "key_not_yet_active"
  | "key_revoked"
  | "fido_uv_missing"
  | "fido_up_missing"
  | "sensitive_event_active"
  | "missing_sensitive_event_declaration"
  | "non_monetizable_plane"
  | "kill_switch_active"
  | "attribution_pending"
  | "attribution_mismatch"
  | "self_review_forbidden"
  | "added_value_incomplete"
  | "signed_in_future"
  | "registry_error";

export type VerificationOutcome<TVerified> =
  | { readonly status: "verified"; readonly artifact: TVerified }
  | { readonly status: "rejected"; readonly reason: VerificationFailureReason; readonly detail: string };

/** Typed official source reference (SEC-02 / T-25 / CMS-06). */
export interface SourceRef {
  readonly agency: string;
  readonly authority: string;
  readonly documentTitle: string;
  readonly url: string;
  readonly accessedUtc: UtcTimestamp;
  readonly locator?: string;
}

/** Same-site link. `href` is a root-relative path checked by the renderer (SEC-02 / T-61). */
export interface InternalLink {
  readonly href: string;
  readonly label: string;
  readonly note?: string;
}

/**
 * Typed plain-text content block model (CMS-01 / SEC-01).
 * Raw HTML strings are structurally impossible in content inputs; all text is HTML-escaped on render.
 */
export type ContentBlock =
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "heading"; readonly level: 2 | 3; readonly id: string; readonly text: string }
  | {
      readonly kind: "table";
      readonly caption: string;
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly footnote?: string;
    }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: "link_list"; readonly ordered: boolean; readonly items: readonly InternalLink[] }
  /** Links to both cohorts in the day's order (R3.13). Neutral pages only. Highlights come in equal numbers. */
  | { readonly kind: "cohort_links"; readonly highlights?: Readonly<Record<"utility" | "news", readonly InternalLink[]>> }
  | { readonly kind: "formula"; readonly label: string; readonly expression: string; readonly notes: string }
  | { readonly kind: "callout"; readonly title: string; readonly body: string }
  | { readonly kind: "quote"; readonly speaker: string; readonly role: string; readonly text: string; readonly sourceUrl: string };

export interface CalculatorEmbedSpec {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** Fixed frame heights by minimum page width, narrowest first. */
  readonly frameHeightsPx: readonly { readonly minWidthPx: number; readonly heightPx: number }[];
  readonly fallbackTableCaption: string;
  readonly fallbackHeaders: readonly string[];
  readonly fallbackRows: readonly (readonly string[])[];
}

/**
 * Who wrote and who reviewed a page (R3.13 YMYL / R3.12). Real people only: a page stays `pending`,
 * and can never carry ads, until the owner registers both.
 */
export type PageAttribution =
  | { readonly kind: "pending" }
  | {
      readonly kind: "named";
      readonly authorId: string;
      readonly authorName: string;
      readonly reviewerId: string;
      readonly reviewerName: string;
      readonly reviewerCredentials: string;
    }
  /** Neutral pages and Fact Sheets: no byline, permanently ad-free. */
  | { readonly kind: "not_applicable" };

/** R3.13 "added value": the change from last year, or why there is none. */
export type YearOverYear =
  | { readonly kind: "pending" }
  | { readonly kind: "not_indexed"; readonly explanation: string }
  | {
      readonly kind: "table";
      readonly caption: string;
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

/** A worked example whose figures come from the page's own calculator. */
export interface WorkedExample {
  readonly scenario: string;
  readonly inputs: readonly (readonly [label: string, value: string])[];
  readonly outputs: readonly (readonly [label: string, value: string])[];
}

/** The scheduled release a news brief covers. `pending` briefs describe the series and cannot be signed. */
export type ReleaseFacts =
  | { readonly kind: "pending" }
  | {
      readonly kind: "published";
      /** The agency's publication date in Washington, D.C. */
      readonly releasedOn: DeskLocalDate;
      readonly referencePeriod: string;
      readonly releaseUrl: string;
    };

/** R3.5 revision classes. */
export const REVISION_CLASSES = ["our_bug", "agency_correction", "new_vintage", "cancelled"] as const;
export type RevisionClass = (typeof REVISION_CLASSES)[number];

export interface RevisionNote {
  readonly class: RevisionClass;
  readonly note: string;
  readonly atUtc: UtcTimestamp;
}

export interface PageSourceDocument {
  readonly urlPath: string;
  readonly slug: string;
  readonly title: string;
  readonly metaDescription: string;
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  readonly agency: string;
  readonly publishedUtc: UtcTimestamp;
  readonly updatedUtc: UtcTimestamp;
  readonly deskLocalDate: DeskLocalDate;
  readonly attribution: PageAttribution;
  /** Mandatory explicit declaration for every page; undefined fails closed in verifier (T-62). */
  readonly sensitiveEvent: "none" | "active";
  readonly sources: readonly SourceRef[];
  readonly leadSummary: string;
  readonly blocks: readonly ContentBlock[];
  /** Pages of the same cohort that a reader is likely to need next (T-61). */
  readonly relatedLinks?: readonly InternalLink[];
  /**
   * Pages of the other cohort. The renderer shows them only while no key registry exists, which means while no page
   * can carry ads. With a registry, Step 0 needs separate cohorts and they disappear (T-61).
   */
  readonly crossCohortLinks?: readonly InternalLink[];
  readonly calculator?: CalculatorEmbedSpec;
  /** Utility pages only (R3.13 added value). */
  readonly workedExamples?: readonly WorkedExample[];
  readonly yearOverYear?: YearOverYear;
  /** News pages only. */
  readonly release?: ReleaseFacts;
  readonly revisionNotes?: readonly RevisionNote[];
}

export interface AssetHashEntry {
  readonly path: string;
  readonly sha256: string;
}

export interface KeyRegistryEntry {
  readonly keyId: string;
  /** Named human bound to the key (SIG-03: keyId -> editorId). */
  readonly editorId: string;
  /** Principal used in the OpenSSH allowed_signers line. */
  readonly principal: string;
  readonly role: "owner" | "editor" | "ymyl-reviewer";
  readonly algorithm: SigningMode;
  /** SPKI PEM for ed25519-rfc8032, or an OpenSSH public key line for ed25519-sk-fido-up-uv. */
  readonly publicKey: string;
  readonly addedAt: UtcTimestamp;
  readonly notBefore: UtcTimestamp;
  readonly revokedAt: UtcTimestamp | null;
}

export interface KeyRegistryDocument {
  readonly schema_version: 1;
  readonly purpose: "latestbreaking/r3.10/key-registry";
  /** Strictly increasing; the pinned owner root can raise the floor so an old registry cannot return. */
  readonly sequence: number;
  readonly activation_delay_seconds: number;
  readonly signing_mode: SigningMode;
  readonly fido_required_flags_mask: 5;
  readonly owner_root_key_fingerprint: string | null;
  readonly status: "AWAITING_OWNER_HARDWARE_CEREMONY" | "ACTIVE";
  readonly updated_at: UtcTimestamp;
  readonly keys: readonly KeyRegistryEntry[];
}

/** The pinned root of trust (`trust/owner_root.json`, protected path). */
export type OwnerRootKey =
  | { readonly algorithm: "ed25519-rfc8032"; readonly publicKey: string }
  | { readonly algorithm: "ed25519-sk-fido-up-uv"; readonly principal: string; readonly publicKey: string };

/** Detached owner signature over the canonical JSON of a document. */
export interface OwnerDocumentSignature {
  readonly schemaVersion: 1;
  readonly algorithm: SigningMode;
  /** Base64 Ed25519 signature or OpenSSH SSHSIG armor. */
  readonly signature: string;
}

/**
 * A stored page signature: the signed message fields plus the signature (R3.0 / SIG-02).
 * Every field except `schemaVersion`, `algorithm` and `signature` is inside the signed message.
 */
export interface PageSignatureEnvelope {
  readonly schemaVersion: 1;
  readonly algorithm: SigningMode;
  readonly purpose: typeof R3_0_PAGE_SIGN_PURPOSE;
  readonly urlPath: string;
  readonly plane: PublishPlane;
  readonly cohort: CohortTag;
  readonly compositeHashSha256: string;
  readonly sensitiveEvent: "none" | "active";
  readonly editorId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly keyId: string;
  readonly signedAt: UtcTimestamp;
  /** At least 16 random bytes, base64url. */
  readonly nonce: string;
  /** Base64 raw Ed25519 signature or OpenSSH SSHSIG PEM armor. */
  readonly signature: string;
}
