#!/usr/bin/env node
/**
 * Compares the site with the agencies' own publications (SPEC_AMENDMENT_2026-12-23 B2, 2026-12-24-NEWSROOM D1):
 *  1. every passage quoted in content/evidence.json and in the release briefs is still in its official document,
 *     and every PDF the ledger cites still has the same bytes;
 *  2. every figure of a brief that came from a release is still what that release says, read again by the same parser;
 *  3. every watched figure is what the BLS public API serves today. A difference is a revision, which belongs in a
 *     dated note and not in the old figure. The yearly CPI-U averages are final, so each run rereads one decade;
 *  4. no figure the site calls unpublished has been published.
 * An agency that changes a rule or a rate in the middle of a year changes its page, and this notices.
 *
 * Every request goes through safeFetchOfficial with the limits of the source registry (A6).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import type { BuildManifest } from "../packages/compiler/src/buildSite.ts";
import { passagesOf, type AwaitedFigure, type EvidenceLedger } from "../packages/compiler/src/evidence.ts";
import { BRIEFS_DIR, loadBriefs } from "../packages/compiler/src/content/newsCatalog.ts";
import { safeFetchOfficial, SafeFetchError } from "../packages/contracts/src/safeFetch.ts";
import { CPI_U_ANNUAL_AVERAGE, CPI_U_FIRST_YEAR, CPI_U_LAST_YEAR } from "../packages/federal-math/data/blsCpi.ts";
import type { BriefDocument } from "../packages/newsroom/src/claims.ts";
import { utcSeconds } from "../packages/newsroom/src/clock.ts";
import { documentLimits } from "../packages/newsroom/src/registry.ts";
import { laneATemplate } from "../packages/newsroom/src/releases/templates.ts";
import { releaseProblems, revisionsIn, seriesNeeded, withRevisions, type ServedSeries } from "../packages/newsroom/src/revisions.ts";
import { comparableText, containsPassage } from "../packages/newsroom/src/text.ts";
import { computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { flagValue, runCli, UsageError } from "./lib/cli.ts";

const ATTEMPTS = 4;
/** Between documents from one agency, and the first wait after a refusal. */
const SPACING_MS = 250;
const RETRY_MS = 5_000;

const USAGE = `Usage: node scripts/check-evidence.ts [--page <slug>]... [--changed-since <git ref>] [--live <build manifest>] [--revisions <dir>]

Each option adds pages to check: the ones named, the ones whose evidence differs from a commit, and the briefs whose
built page differs from the live one. Releases use the last two, so a source that moved under some other page cannot
hold them up. Without an option everything is checked. The daily run does that.
--revisions writes the briefs whose figures an agency has changed since, each with a dated note, for the content branch.
Exit code 0: everything matches. 1: something changed, or a source could not be read.`;

interface WantedPassage {
  readonly page: string;
  readonly starts: string;
  readonly quote: string;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Errors that another try cannot change. */
const PERMANENT: ReadonlySet<SafeFetchError["code"]> = new Set(["INVALID_URL", "PROTOCOL_NOT_HTTPS", "HOSTNAME_NOT_ALLOWED", "FORBIDDEN_IP", "UNSAFE_CONTENT_ENCODING", "RESPONSE_TOO_LARGE", "TOO_MANY_REDIRECTS"]);

type ReadResult = { readonly body: string; readonly bytes: Uint8Array } | { readonly failure: string };

/** The document, or the reason it could not be read. */
async function read(url: string, jsonBody?: string): Promise<ReadResult> {
  let failure = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await safeFetchOfficial(url, { ...documentLimits(url), ...(jsonBody === undefined ? {} : { jsonBody }) });
      if (response.statusCode === 200) return { body: response.body.toString("utf8"), bytes: response.body };
      failure = `HTTP ${response.statusCode}`;
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      if (err instanceof SafeFetchError && PERMANENT.has(err.code)) break;
    }
    if (attempt < ATTEMPTS) await pause(RETRY_MS * 2 ** (attempt - 1));
  }
  return { failure };
}

/**
 * The eCFR serves a title as it stood on a date, and has no address for "now". Without this the check would
 * reread the same old edition forever and miss every amendment.
 */
async function latestEcfrDates(): Promise<ReadonlyMap<string, string>> {
  const result = await read("https://www.ecfr.gov/api/versioner/v1/titles.json");
  if ("failure" in result) throw new Error(`The eCFR's list of current editions could not be read (${result.failure})`);
  const { titles } = JSON.parse(result.body) as { readonly titles: readonly { readonly number: number; readonly up_to_date_as_of: string | null }[] };
  return new Map(titles.flatMap((t) => (t.up_to_date_as_of === null ? [] : [[String(t.number), t.up_to_date_as_of]])));
}

/** Fills in {latest} with the newest edition of the CFR title named in the address. */
function currentUrl(url: string, ecfrDates: ReadonlyMap<string, string>): string {
  if (!url.includes("{latest}")) return url;
  const title = /\/title-(\d+)\.xml/.exec(url)?.[1] ?? "";
  const date = ecfrDates.get(title);
  if (date === undefined) throw new Error(`The eCFR lists no current edition for ${url}`);
  return url.replace("{latest}", date);
}

const BLS_API = "https://api.bls.gov/publicAPI/v2/timeseries/data/";
/** The API's limit for a request without a registration key. It also allows few requests a day from one address. */
const BLS_MAX_YEARS = 10;

/** Monthly values by series and "YYYY-MM". A month BLS did not publish is left out. */
async function readBls(seriesIds: readonly string[], fromYear: number, toYear: number): Promise<ServedSeries> {
  const key = process.env["BLS_API_KEY"];
  const body = JSON.stringify({ seriesid: seriesIds, startyear: String(fromYear), endyear: String(toYear), ...(key ? { registrationkey: key } : {}) });
  const result = await read(BLS_API, body);
  if ("failure" in result) throw new Error(`The BLS API could not be read (${result.failure})`);
  const answer = JSON.parse(result.body) as {
    readonly status: string;
    readonly Results?: { readonly series: readonly { readonly seriesID: string; readonly data: readonly { readonly year: string; readonly period: string; readonly value: string }[] }[] };
  };
  // The API's own message repeats the registration key, and this report goes into a public issue.
  if (answer.status !== "REQUEST_SUCCEEDED" || !answer.Results) throw new Error("The BLS API refused the request, so its figures were not compared. If its daily limit is used up, run this again tomorrow or set BLS_API_KEY");
  return new Map(
    answer.Results.series.map((s) => [
      s.seriesID,
      new Map(s.data.flatMap((d) => (/^M(0[1-9]|1[0-2])$/.test(d.period) && d.value !== "-" ? [[`${d.year}-${d.period.slice(1)}`, Number(d.value)] as const] : []))),
    ]),
  );
}

/** Averages the published months. BLS printed one decimal place through 2006 and three since. */
export function cpiAverageProblems(served: ServedSeries, fromYear: number, toYear: number): readonly string[] {
  const months = served.get("CUUR0000SA0") ?? new Map<string, number>();
  const problems: string[] = [];
  for (let year = fromYear; year <= toYear; year++) {
    const values = [...months].filter(([month]) => month.startsWith(`${year}-`)).map(([, value]) => value);
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const used = CPI_U_ANNUAL_AVERAGE.value[year]!;
    const halfUnit = year < 2007 ? 0.05 : 0.0005;
    if (!(Math.abs(average - used) <= halfUnit + 1e-9)) problems.push(`CPI-U for ${year} averages ${average.toFixed(3)}, and the site uses ${used}`);
  }
  return problems;
}

/** The years of CPI-U averages to reread on this day. */
export function cpiYearsFor(now: Date): readonly [number, number] {
  const decades = Math.ceil((CPI_U_LAST_YEAR - CPI_U_FIRST_YEAR + 1) / BLS_MAX_YEARS);
  const from = CPI_U_FIRST_YEAR + (Math.floor(now.getTime() / 86_400_000) % decades) * BLS_MAX_YEARS;
  return [from, Math.min(from + BLS_MAX_YEARS - 1, CPI_U_LAST_YEAR)];
}

/** Figures an agency has changed since a brief reported them, for the briefs that do not say so yet. */
export const revisionProblems = (briefs: readonly BriefDocument[], served: ServedSeries): readonly string[] =>
  briefs.flatMap((doc) => revisionsIn(doc, served).map((r) => `${doc.slug}: ${r.fact} was ${r.was} and is now ${r.now} (${r.class}). Add a dated revision note`));

function writeRevisions(briefs: readonly BriefDocument[], served: ServedSeries, now: Date, dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const revised = briefs.map((doc) => withRevisions(doc, revisionsIn(doc, served), utcSeconds(now))).filter((doc, i) => doc !== briefs[i]);
  for (const doc of revised) fs.writeFileSync(`${dir}/${doc.slug}.json`, `${JSON.stringify(doc, null, 1)}\n`);
  if (process.env["GITHUB_OUTPUT"]) fs.appendFileSync(process.env["GITHUB_OUTPUT"], `revised=${revised.length}\n`);
}

/** A refusal is one problem among the others, so it never hides what the rest of the check found. */
async function checkBls(briefs: readonly BriefDocument[], now: Date, revisionsDir: string | undefined): Promise<readonly string[]> {
  try {
    const wanted = seriesNeeded(briefs);
    // Months older than two years no longer change, and the API gives ten years at most.
    const lastYear = now.getUTCFullYear();
    const served = wanted.length === 0 ? new Map<string, ReadonlyMap<string, number>>() : await readBls(wanted, lastYear - 2, lastYear);
    const problems = revisionProblems(briefs, served);
    if (revisionsDir !== undefined) writeRevisions(briefs, served, now, revisionsDir);
    const [from, to] = cpiYearsFor(now);
    return [...problems, ...cpiAverageProblems(await readBls(["CUUR0000SA0"], from, to), from, to)];
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }
}

/** Reads each release again with the parser that wrote the brief. */
async function checkReleases(briefs: readonly BriefDocument[]): Promise<readonly string[]> {
  const problems: string[] = [];
  for (const doc of briefs) {
    const template = doc.template === null ? null : laneATemplate(doc.template.id);
    if (template === null) continue;
    const result = await read(doc.release.url);
    if ("failure" in result) problems.push(`${doc.slug}: its release could not be read (${result.failure}): ${doc.release.url}`);
    else problems.push(...releaseProblems(doc, template, result.body));
    await pause(SPACING_MS);
  }
  return problems;
}

/** What to say about an awaited figure, or null while it is still unpublished. `documentText` is null when no page can be watched. */
export function awaitedProblem(awaited: AwaitedFigure, documentText: string | null, todayUtc: string): string | null {
  if (documentText !== null && awaited.appears !== undefined && containsPassage(documentText, awaited.appears)) {
    return `${awaited.page}: ${awaited.figure} may be published now: ${awaited.url}`;
  }
  return todayUtc >= awaited.recheck_by ? `${awaited.page}: look again for ${awaited.figure}, then update recheck_by` : null;
}

/** A PDF is compared as a whole: any new edition has another hash, and has to be read again. */
async function checkFiles(files: EvidenceLedger["files"]): Promise<readonly string[]> {
  const problems = Object.entries(files).map(async ([name, { url, sha256 }]) => {
    const result = await read(url);
    if ("failure" in result) return `${name} could not be read (${result.failure}): ${url}`;
    const now = computeRawSha256Hex(result.bytes);
    return now === sha256 ? null : `${name} is a different file now (SHA-256 ${now}): ${url}`;
  });
  return (await Promise.all(problems)).filter((p) => p !== null);
}

async function checkAwaited(awaiting: readonly AwaitedFigure[]): Promise<readonly string[]> {
  const today = new Date().toISOString().slice(0, 10);
  const problems: string[] = [];
  for (const awaited of awaiting) {
    const result = awaited.url === undefined ? null : await read(awaited.url);
    if (result !== null && "failure" in result) problems.push(`${awaited.figure}: ${awaited.url} could not be read (${result.failure})`);
    const problem = awaitedProblem(awaited, result !== null && "body" in result ? comparableText(result.body) : null, today);
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

/** Calculator pages whose entry in the ledger differs from the given commit. */
function changedPages(ref: string, ledger: EvidenceLedger): readonly string[] {
  if (!/^[A-Za-z0-9_./-]{1,100}$/.test(ref) || ref.startsWith("-")) throw new UsageError(`'${ref}' is not a git reference`);
  const shown = spawnSync("git", ["show", `${ref}:content/evidence.json`], { encoding: "utf8", maxBuffer: 50_000_000 });
  // A commit that cannot be read must not look like one without changes.
  if (shown.status !== 0) throw new Error(`content/evidence.json at ${ref} could not be read: ${shown.stderr.trim()}`);
  const old = (JSON.parse(shown.stdout) as EvidenceLedger).pages;
  return Object.entries(ledger.pages).flatMap(([page, entries]) => (JSON.stringify(entries) === JSON.stringify(old[page]) ? [] : [page]));
}

/** Briefs that are new in dist/, or whose page has other bytes there than in the live release. */
export function changedBriefs(live: Pick<BuildManifest, "pages">, built: Pick<BuildManifest, "pages">): readonly string[] {
  const before = new Map(live.pages.map((p) => [p.urlPath, p.htmlSha256]));
  return built.pages.filter((p) => p.plane === "editorial_dispatch" && before.get(p.urlPath) !== p.htmlSha256).map((p) => p.urlPath.replace("/news/", ""));
}

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const ledger = JSON.parse(fs.readFileSync("content/evidence.json", "utf8")) as EvidenceLedger;
    const allBriefs = loadBriefs(BRIEFS_DIR);
    const known = new Set([...Object.keys(ledger.pages), ...allBriefs.map((b) => b.slug)]);
    const since = flagValue(args, "--changed-since");
    const named = args.flatMap((arg, i) => (arg === "--page" ? [args[i + 1] ?? ""] : []));
    const livePath = flagValue(args, "--live");
    const manifestAt = (file: string): BuildManifest => JSON.parse(fs.readFileSync(file, "utf8")) as BuildManifest;
    const only =
      since === undefined && livePath === undefined && named.length === 0
        ? null
        : [...named, ...(since === undefined ? [] : changedPages(since, ledger)), ...(livePath === undefined ? [] : changedBriefs(manifestAt(livePath), manifestAt("dist/build-manifest.json")))];
    const unknown = only?.find((page) => !known.has(page));
    if (unknown !== undefined) throw new UsageError(`No page '${unknown}' in content/evidence.json or content/briefs/`);
    if (only?.length === 0) return void console.log("No page changed, so there is nothing to compare.");
    const isWanted = (page: string): boolean => only === null || only.includes(page);
    const briefs = allBriefs.filter((b) => isWanted(b.slug));

    const wanted = new Map<string, WantedPassage[]>();
    const want = (url: string, passage: WantedPassage): void => void wanted.set(url, [...(wanted.get(url) ?? []), passage]);
    for (const [page, entries] of Object.entries(ledger.pages)) {
      if (!isWanted(page)) continue;
      for (const entry of entries) for (const { document, quote } of passagesOf(entry)) want(ledger.documents[document]!, { page, starts: entry.starts, quote });
    }
    for (const doc of briefs) for (const p of doc.passages) want(p.url, { page: doc.slug, starts: p.id, quote: p.text });

    const ecfrDates = [...wanted.keys()].some((url) => url.includes("{latest}")) ? await latestEcfrDates() : new Map<string, string>();
    const problems: string[] = [];
    let found = 0;
    // Agencies are read side by side, but each one gets a single request at a time.
    const byHost = Map.groupBy(wanted, ([url]) => new URL(url).host);
    const readHost = async (documents: readonly (readonly [string, WantedPassage[]])[]): Promise<void> => {
      for (const [address, passages] of documents) {
        const url = currentUrl(address, ecfrDates);
        const result = await read(url);
        await pause(SPACING_MS);
        if ("failure" in result) {
          problems.push(`A document could not be read (${result.failure}): ${url}`);
          continue;
        }
        const text = comparableText(result.body);
        for (const { page, starts, quote } of passages) {
          if (containsPassage(text, quote)) found++;
          else problems.push(`${page}, "${starts}…": no longer in ${url}\n      ${quote}`);
        }
      }
    };
    const passages = Promise.all([...byHost.values()].map(readHost));
    problems.push(...(await checkReleases(briefs)));
    if (only === null) problems.push(...(await checkBls(briefs, new Date(), flagValue(args, "--revisions"))), ...(await checkFiles(ledger.files)), ...(await checkAwaited(ledger.awaiting)));
    await passages;
    if (problems.length > 0) throw new Error(`${problems.length} problems, ${found} passages found:\n  ${problems.sort().join("\n  ")}`);
    console.log(`Found all ${found} passages in ${wanted.size} official documents, and every figure of ${briefs.length} release briefs.`);
    if (only === null) console.log(`${Object.keys(ledger.files).length} PDF files are unchanged. BLS figures match, and ${ledger.awaiting.length} awaited figures are still unpublished.`);
  });
}
