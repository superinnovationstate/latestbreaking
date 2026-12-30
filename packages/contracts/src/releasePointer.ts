/**
 * Atomic releases (SPEC_AMENDMENT_2026-12-24-NEWSROOM D4). Every file of a release sits under its own prefix and never changes.
 * One small object says which release is live. Shared by the Worker, the deploy tools and their tests.
 *
 *   current.json                       the pointer
 *   releases/{id}/release.json         what the release holds, written last
 *   releases/{id}/html/{object key}    pages and calculator frames
 *   releases/{id}/files/{path}         scripts, styles, feeds, the sitemap, calendars and icons
 */
export const POINTER_KEY = "current.json";
const RELEASE_ID_RE = /^[0-9a-f]{32}$/;
const PATH_RE = /^\/[a-z0-9][a-z0-9/-]{0,199}$/;

export interface ReleasePointer {
  readonly schemaVersion: 1;
  readonly releaseId: string;
  /** The release that was live before. Rollback returns to it, and its scripts stay available to pages in caches. */
  readonly previousReleaseId: string | null;
  readonly switchedAtUtc: string;
  /** Pages taken down without the owner key. They answer 410 whatever a release holds, so no rollback brings one back. */
  readonly removedPaths: readonly string[];
}

export interface ReleaseRecord {
  readonly schemaVersion: 1;
  readonly releaseId: string;
  readonly createdAtUtc: string;
  readonly commit: string | null;
  /** SHA-256 by object key, without the release prefix. */
  readonly files: Readonly<Record<string, string>>;
  /** SHA-256 of each page by address, to find what changed between two releases. */
  readonly pages: Readonly<Record<string, string>>;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isReleaseId = (v: unknown): v is string => typeof v === "string" && RELEASE_ID_RE.test(v);

export function parseReleasePointer(text: string): ReleasePointer {
  const v: unknown = JSON.parse(text);
  if (!isRecord(v) || v["schemaVersion"] !== 1) throw new Error("The release pointer has an unknown form");
  const { releaseId, previousReleaseId, switchedAtUtc, removedPaths } = v;
  if (!isReleaseId(releaseId) || !(previousReleaseId === null || isReleaseId(previousReleaseId))) throw new Error("The release pointer names no valid release");
  if (typeof switchedAtUtc !== "string" || !Array.isArray(removedPaths) || !removedPaths.every((p): p is string => typeof p === "string" && PATH_RE.test(p))) throw new Error("The release pointer is malformed");
  return { schemaVersion: 1, releaseId, previousReleaseId, switchedAtUtc, removedPaths };
}

export function parseReleaseRecord(text: string): ReleaseRecord {
  const v: unknown = JSON.parse(text);
  if (!isRecord(v) || v["schemaVersion"] !== 1) throw new Error("The release record has an unknown form");
  const { releaseId, createdAtUtc, commit, files, pages } = v;
  const hashes = (map: unknown): map is Readonly<Record<string, string>> => isRecord(map) && Object.values(map).every((h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h));
  if (!isReleaseId(releaseId) || typeof createdAtUtc !== "string" || !(commit === null || typeof commit === "string") || !hashes(files) || !hashes(pages)) throw new Error("The release record is malformed");
  return { schemaVersion: 1, releaseId, createdAtUtc, commit, files, pages };
}

export const releasePrefix = (releaseId: string): string => `releases/${releaseId}/`;
export const htmlObject = (releaseId: string, htmlKey: string): string => `${releasePrefix(releaseId)}html/${htmlKey}`;
export const fileObject = (releaseId: string, urlPath: string): string => `${releasePrefix(releaseId)}files${urlPath}`;
export const recordObject = (releaseId: string): string => `${releasePrefix(releaseId)}release.json`;

export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  atom: "application/atom+xml; charset=utf-8",
  css: "text/css; charset=utf-8",
  html: "text/html; charset=utf-8",
  ico: "image/x-icon",
  ics: "text/calendar; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8",
};

export const contentTypeOf = (name: string): string | null => CONTENT_TYPES[/\.([a-z0-9]+)$/.exec(name)?.[1] ?? ""] ?? null;

/** Files whose name holds a hash of their bytes. */
export const isImmutableFile = (urlPath: string): boolean => /^\/(?:tools\/calc|assets)\//.test(urlPath);

/**
 * Addresses that changed. Each brief had a slug from the Step 0 plan before it had one of its own, and a slug never
 * dies: the Worker sends the old address to the new one.
 */
export const MOVED_PATHS: Readonly<Record<string, string>> = {
  "/news/release-01-cpi-monthly-update": "/news/cpi-november-2026",
  "/news/release-02-employment-situation-report": "/news/jobs-november-2026",
  "/news/release-03-treasury-quarterly-refunding": "/news/treasury-refunding-november-2026",
};
