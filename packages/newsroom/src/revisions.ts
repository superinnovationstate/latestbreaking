/**
 * R3.5: what changed after a brief was published, and whose change it was. The documents decide the class, so our
 * own error can never be filed as an agency's correction.
 */
import type { RevisionClass } from "../../contracts/src/types.ts";
import type { BriefDocument, Revision, SeriesWatch } from "./claims.ts";
import { combine, formatLevel, longDate, type Fact } from "./facts.ts";
import type { LaneATemplate } from "./releases/common.ts";

/** Values by series and month, as an agency's data service gives them now. */
export type ServedSeries = ReadonlyMap<string, ReadonlyMap<string, number>>;

export interface FoundRevision {
  readonly fact: string;
  readonly class: RevisionClass;
  readonly was: string;
  readonly now: string;
}

export const seriesNeeded = (briefs: readonly BriefDocument[]): readonly string[] => [...new Set(briefs.flatMap((b) => b.watch.map((w) => w.series)))].sort();

/** The value the service gives now, in the form the brief prints. Null when it does not serve the month. */
function servedValue(watch: SeriesWatch, fact: Fact, served: ServedSeries): string | null {
  const months = served.get(watch.series);
  const to = months?.get(watch.period);
  const from = watch.from === undefined ? undefined : months?.get(watch.from);
  if (to === undefined || (watch.measure !== "level" && from === undefined)) return null;
  const decimals = fact.value.split(".")[1]?.length ?? 0;
  if (watch.measure === "level") return to.toFixed(decimals).replace(/^-0(?:\.0+)?$/, (m) => m.slice(1));
  return watch.measure === "percent_change" ? combine("percent_change", [String(to), String(from)]) : String(Math.round((to - from!) * 1_000));
}

/** BLS never revises the unadjusted CPI in its routine, so a change there corrects an error. Everything else is routinely revised. */
const classOf = (series: string): RevisionClass => (series.startsWith("CUUR") ? "agency_correction" : "new_vintage");

/** The value readers see now: the last revision of the fact, or the first report. */
const currentValue = (doc: BriefDocument, fact: Fact): string => doc.revisions.findLast((r) => r.change?.fact === fact.id)?.change?.now ?? fact.value;

/** Watched figures that differ from what the service gives now, unless a note already says so. */
export function revisionsIn(doc: BriefDocument, served: ServedSeries): readonly FoundRevision[] {
  return doc.watch.flatMap((watch): readonly FoundRevision[] => {
    const fact = doc.facts.find((f) => f.id === watch.fact);
    if (!fact) throw new Error(`${doc.slug} watches '${watch.fact}', which it does not state`);
    const now = servedValue(watch, fact, served);
    const was = currentValue(doc, fact);
    return now === null || Number(now) === Number(was) ? [] : [{ fact: fact.id, class: classOf(watch.series), was, now }];
  });
}

/** Differences between a brief and its own release. The release is permanent, so any difference is our error. */
export function releaseProblems(doc: BriefDocument, template: LaneATemplate, html: string): readonly string[] {
  let release;
  try {
    release = template.parse(html, doc.release.url);
  } catch (err) {
    return [`${doc.slug}: its release can no longer be read: ${err instanceof Error ? err.message : String(err)}`];
  }
  return doc.facts
    .filter((f) => f.evidence.kind === "release")
    .flatMap((fact) => {
      const now = release.facts.find((f) => f.id === fact.id);
      if (now?.value === fact.value && now.unit === fact.unit && now.period === fact.period) return [];
      return [`${doc.slug}: ${fact.id} is ${fact.value}, and the release says ${now?.value ?? "nothing"} (our_bug)`];
    });
}

const WHO: Readonly<Record<RevisionClass, string>> = {
  our_bug: "Our error:",
  agency_correction: "The agency corrected a figure it had published:",
  new_vintage: "The agency has since revised its figures:",
  cancelled: "The agency withdrew a figure:",
};

/**
 * Adds one dated note for each changed figure. The brief keeps its first figures, so a reader who saw them still
 * finds them. Applying the same revisions twice adds nothing.
 */
export function withRevisions(doc: BriefDocument, found: readonly FoundRevision[], atUtc: string): BriefDocument {
  const seen = new Set<string>();
  const notes: Revision[] = [];
  for (const r of found) {
    const fact = doc.facts.find((f) => f.id === r.fact);
    if (!fact) throw new Error(`${doc.slug} does not state '${r.fact}'`);
    if (seen.has(r.fact) || Number(currentValue(doc, fact)) === Number(r.now)) continue;
    seen.add(r.fact);
    const print = (value: string): string => formatLevel({ unit: fact.unit, value });
    notes.push({ class: r.class, atUtc, note: `${WHO[r.class]} ${describe(fact)} was ${print(r.was)} and is now ${print(r.now)}.`, change: { fact: r.fact, was: r.was, now: r.now } });
  }
  return notes.length === 0 ? doc : { ...doc, updatedUtc: atUtc, revisions: [...doc.revisions, ...notes] };
}

const describe = (fact: Fact): string => `${fact.locator}, first published ${longDate(fact.vintage)},`;
