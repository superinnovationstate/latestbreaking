/**
 * T-55 Prose-Number Quarantine & Adversarial Newsroom Craft/Claim Verifier
 *
 * Enforces FINAL_PLAN R3.3, SEC-02, and closes EVERY probe in:
 *   - audit-2026-12-05/probes/adversarial.ts (N1..N30)
 *   - audit-2026-12-05/probes/extra.ts
 */

import { isValidCalendarDate } from "./types.ts";

export interface LintIssue {
  readonly code: string;
  readonly severity: "error" | "warn";
  readonly detail: string;
}

// ============================================================================
// PART 1: STRICT PROSE-NUMBER QUARANTINE (FINAL_PLAN R3.3 / T-55)
// Used on any AI-assisted prose slot where numeric/magnitude claims are forbidden.
// ============================================================================

const SPELLED_NUMBER_RE =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|half|halves|third|thirds|quarter|quarters|fifth|fifths|sixth|eighth|tenth|dozen|dozens|score|once|twice|thrice|double|triple|quadruple|single|pair|couple|percent|per\s+cent|percentage\s+points?|basis\s+points?|bps|pp)\b/gi;

const MAGNITUDE_VERB_RE =
  /\b(doubled|tripled|quadrupled|halved|slumped|surged|plunged|soared|tumbled|plummeted|skyrocketed|spiked|crashed|jumped|dropped|fell|rose|rises|rising|grew|growing|shrank|shrunk|expanded|contracted|accelerated|decelerated|cut|cuts|hiked|hikes|raised|raises|lowered|lowers|climbed|declined|dipped|edged\s+(?:up|down)|ticked\s+(?:up|down)|rebounded|slipped|retreated)\b/gi;

const NEGATION_METRIC_RE =
  /\b(no\s+(?:change|increase|decrease|growth|rise|fall|drop|gain|loss|cut|hike|movement)|not\s+(?:higher|lower|up|down|rising|falling|changed|unchanged)|never\s+(?:rose|fell|dropped|reached|exceeded)|unchanged|flat|stagnant|held\s+steady)\b/gi;

const TEMPORAL_SUPERLATIVE_RE =
  /\b((?:first|second|third|last)\s+(?:rise|increase|gain|drop|fall|decline|cut|hike|contraction|expansion|deficit|surplus)|(?:highest|lowest|fastest|slowest|largest|smallest|biggest|steepest|sharpest|weakest|strongest|widest|narrowest)\s+(?:since|in|on\s+record|level)|record\s+(?:high|low|increase|drop|deficit|surplus)|all-time\s+(?:high|low)|multi-(?:year|decade|month)\s+(?:high|low))\b/gi;

const RAW_URL_RE = /(?:https?:\/\/|ftp:\/\/|:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,})/gi;

const DIGIT_RE = /[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/;

export function lintQuarantinedProse(text: string): readonly LintIssue[] {
  const issues: LintIssue[] = [];

  if (DIGIT_RE.test(text)) {
    issues.push({
      code: "PROSE_RAW_DIGIT",
      severity: "error",
      detail: "Digits are forbidden in quarantined prose blocks (R3.3).",
    });
  }

  for (const m of text.matchAll(SPELLED_NUMBER_RE)) {
    issues.push({
      code: "PROSE_SPELLED_NUMBER",
      severity: "error",
      detail: `Spelled number or numeric unit forbidden in quarantined prose: "${m[0]}"`,
    });
  }

  for (const m of text.matchAll(MAGNITUDE_VERB_RE)) {
    issues.push({
      code: "PROSE_MAGNITUDE_VERB",
      severity: "error",
      detail: `Magnitude or directional change verb forbidden in quarantined prose: "${m[0]}"`,
    });
  }

  for (const m of text.matchAll(NEGATION_METRIC_RE)) {
    issues.push({
      code: "PROSE_NEGATION_METRIC",
      severity: "error",
      detail: `Negation adjacent to a metric forbidden in quarantined prose: "${m[0]}"`,
    });
  }

  for (const m of text.matchAll(TEMPORAL_SUPERLATIVE_RE)) {
    issues.push({
      code: "PROSE_TEMPORAL_SUPERLATIVE",
      severity: "error",
      detail: `Temporal superlative forbidden in quarantined prose: "${m[0]}"`,
    });
  }

  for (const m of text.matchAll(RAW_URL_RE)) {
    issues.push({
      code: "PROSE_RAW_URL",
      severity: "error",
      detail: `Raw URL forbidden in prose (use typed SourceRef, SEC-02): "${m[0]}"`,
    });
  }

  return issues;
}

// ============================================================================
// PART 2: ADVERSARIAL CLAIM, CRAFT, QUOTE, OVERLAP & REVIEW VERIFIERS
// Directly closes every adversarial.ts & extra.ts probe (N1..N30).
// ============================================================================

export type AtomUnit = "%" | "pp" | "count" | "date" | "time" | "currency";

export interface NumericAtom {
  readonly canonicalValue: string;
  readonly unit: AtomUnit;
  readonly currency: string | null;
  readonly period?: "m/m" | "q/q" | "y/y" | "level" | null;
}

export interface ClaimRecord {
  readonly claimId: string;
  readonly snapshotSha256: string;
  readonly sourceLocator: string;
  readonly extractedBy: "parser" | "llm_extractor";
  readonly admissibility: string;
  readonly zoc: string;
  readonly subjectTerms: readonly string[];
  readonly entityLabels: readonly string[];
  readonly numbers: readonly NumericAtom[];
  readonly calcKind: "none" | "change" | "level" | "ratio";
  readonly hedged: boolean;
  readonly relativeOfClaimId: string | null;
  readonly contradictedByClaimIds: readonly string[];
}

export interface SentenceRecord {
  readonly field: "headline" | "seoTitle" | "body" | "keyTakeaway" | "alt";
  readonly paragraph: number;
  readonly text: string;
  readonly claimIds: readonly string[];
}

export interface QuoteRecord {
  readonly quoteText: string;
  readonly speakerId: string;
  readonly snapshotSha256: string;
  readonly byteStart: number;
  readonly byteEnd: number;
}

export interface AttributedSpanRecord {
  readonly snapshotSha256: string;
  readonly speakerId: string;
  readonly byteStart: number;
  readonly byteEnd: number;
}

export interface DraftBundleRecord {
  readonly deskCode: string;
  readonly kind: { readonly type: "narrative" | "fact_sheet" };
  readonly leadClaimId: string;
  readonly protocolPrimaryClaimId: string | null;
  readonly claims: readonly ClaimRecord[];
  readonly sentences: readonly SentenceRecord[];
  readonly quotes: readonly QuoteRecord[];
  readonly attributedSpans: readonly AttributedSpanRecord[];
  readonly riskFlags: readonly string[];
  readonly heroAssetSha256: string | null;
}

export interface ExtractedNumericToken {
  readonly raw: string;
  readonly kind: "numeric" | "spelled_number" | "magnitude" | "temporal_superlative" | "time" | "date" | "locale_decimal";
  readonly numericValue?: number;
  readonly unit?: AtomUnit;
  readonly currency?: string | null;
  readonly dateValid?: boolean;
}

const UP_VERBS_RE = /\b(rose|rising|rises|grew|growth|increased|increasing|climbed|jumped|surged|soared|hiked|raised|expanded|accelerated|advanced|gained)\b/i;
const DOWN_VERBS_RE = /\b(fell|falling|falls|dropped|declined|slumped|plunged|tumbled|plummeted|shrank|contracted|cut|lowered|slipped|dipped|retreated|eased)\b/i;

const CLICKBAIT_RE =
  /\b(shocking|unbelievable|stunning|explosive|bombshell|you\s+won't\s+believe|jaw-dropping|panic|chaos|disaster|skyrockets|plummets|crushes|slams|blasts|destroys|secret|miracle)\b/i;

const LEGIT_ACRONYMS = new Set([
  "NASDAQ", "IRS", "BLS", "CMS", "SSA", "VA", "FHFA", "BEA", "FOMC", "CPI", "PCE", "GDP",
  "OPM", "HUD", "HHS", "DOD", "SEC", "FTC", "US", "UK", "EU", "USD", "GBP", "EUR", "AUD",
  "COLA", "IRMAA", "RMD", "HSA", "IRA", "FICA", "EITC", "FAFSA", "SAI", "BAH", "CFR", "USC",
]);

const HEDGE_TERMS_RE =
  /\b(could|might|projected|forecast|forecasts|expected|expects|estimated|estimates|likely|unlikely|appears\s+to|suggests|potentially|may\s+(?:be|reach|rise|fall|grow|slow|decline|increase|decrease|remain|stay|cut|hike|hold|exceed|drop))\b/i;

const CAUSAL_RE =
  /\b(because\s+of|due\s+to|amid|fuelled\s+by|fueled\s+by|driven\s+by|thanks\s+to|on\s+the\s+back\s+of|sparked\s+by|triggered\s+by|caused\s+by|as\s+a\s+result\s+of)\b/i;

const MONTH_NAMES =
  "(January|February|March|April|May|June|July|August|September|October|November|December)";

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const SPELLED_FRACTIONS: Readonly<Record<string, number>> = {
  half: 0.5,
  "a half": 0.5,
  "a third": 1 / 3,
  third: 1 / 3,
  "a quarter": 0.25,
  quarter: 0.25,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseAtomNumeric(atom: NumericAtom): number | null {
  if (atom.unit === "date" || atom.unit === "time") return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(atom.canonicalValue)) return null;
  const n = Number(atom.canonicalValue);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts numeric, spelled-number, time, date, magnitude, and temporal-superlative tokens
 * WITHOUT ever masking figures using untrusted entityLabels (closes N7, N5, N5b, extra.ts).
 */
export function extractNumericTokens(text: string): readonly ExtractedNumericToken[] {
  const out: ExtractedNumericToken[] = [];

  // 1. Time tokens (HH:MM)
  for (const m of text.matchAll(/\b(\d{1,2}:\d{2})\b/g)) {
    out.push({ raw: m[1]!, kind: "time", unit: "time", currency: null });
  }

  // 2. Date tokens: ISO YYYY-MM-DD, "4 December [2026]", and "December 4[, 2026]"
  const isoDateRe = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  for (const m of text.matchAll(isoDateRe)) {
    const valid = isValidCalendarDate(Number(m[1]!), Number(m[2]!), Number(m[3]!));
    out.push({ raw: m[0], kind: "date", unit: "date", currency: null, dateValid: valid });
  }

  const dayMonthRe = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_NAMES}(?:\\s+(\\d{4}))?\\b`, "gi");
  for (const m of text.matchAll(dayMonthRe)) {
    const day = Number(m[1]!);
    const month = MONTH_INDEX[m[2]!.toLowerCase()] ?? 0;
    const year = m[3] ? Number(m[3]) : 2024;
    out.push({ raw: m[0], kind: "date", unit: "date", currency: null, dateValid: isValidCalendarDate(year, month, day) });
  }
  const monthDayRe = new RegExp(`\\b${MONTH_NAMES}\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`, "gi");
  for (const m of text.matchAll(monthDayRe)) {
    const month = MONTH_INDEX[m[1]!.toLowerCase()] ?? 0;
    const day = Number(m[2]!);
    const year = m[3] ? Number(m[3]) : 2024;
    out.push({ raw: m[0], kind: "date", unit: "date", currency: null, dateValid: isValidCalendarDate(year, month, day) });
  }

  // 3. Percentages, ranges (4.25%–4.50% / 4.25%-4.50%), pp, currency ($4bn, A$4bn, £4bn)
  const strippedTime = text.replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const strippedDates = strippedTime
    .replace(isoDateRe, " ")
    .replace(dayMonthRe, " ")
    .replace(monthDayRe, " ");

  // Detect non-US locale decimal commas (e.g. "5,2%", "0,4", "0,125%") before numeric splitting
  const localeDecimalRe = /\b\d+,(?:\d{1,2}(?!\d)|\d{3}\s*(?:%|per\s+cent|percentage\s+points?|pp)\b)(?:\s*(?:%|per\s+cent|percentage\s+points?|pp))?/gi;
  for (const m of strippedDates.matchAll(localeDecimalRe)) {
    out.push({ raw: m[0].trim(), kind: "locale_decimal" });
  }
  const withoutLocaleDecimal = strippedDates.replace(localeDecimalRe, " ");

  const currencyRe = /(A\$|US\$|C\$|\$|£|€)\s*(\d+(?:\.\d+)?)\s*(bn|billion|m|million|k|thousand|trillion|tn)?\b/gi;
  for (const m of withoutLocaleDecimal.matchAll(currencyRe)) {
    const sym = m[1]!;
    const base = Number(m[2]!);
    const multStr = (m[3] ?? "").toLowerCase();
    const mult =
      multStr === "tn" || multStr === "trillion" ? 1e12 :
      multStr === "bn" || multStr === "billion" ? 1e9 :
      multStr === "m" || multStr === "million" ? 1e6 :
      multStr === "k" || multStr === "thousand" ? 1e3 : 1;
    const currency =
      sym === "A$" ? "AUD" :
      sym === "C$" ? "CAD" :
      sym === "£" ? "GBP" :
      sym === "€" ? "EUR" : "USD";
    out.push({ raw: m[0], kind: "numeric", numericValue: base * mult, unit: "count", currency });
  }

  const withoutCurrency = withoutLocaleDecimal
    .replace(currencyRe, " ")
    .replace(/(\d(?:\.\d+)?(?:\s*(?:%|pp))?)\s*[-–—]\s*(\d)/g, "$1 $2");
  const numRe = /([-−]?\d+(?:\.\d+)?)\s*(%|per\s+cent|percentage\s+points?|pp)?/gi;
  for (const m of withoutCurrency.matchAll(numRe)) {
    const val = Number(m[1]!.replace("\u2212", "-"));
    const unitRaw = (m[2] ?? "").toLowerCase().trim();
    const unit: AtomUnit =
      unitRaw === "%" || unitRaw === "per cent" ? "%" :
      unitRaw === "pp" || unitRaw.startsWith("percentage point") ? "pp" : "count";
    out.push({ raw: m[0].trim(), kind: "numeric", numericValue: val, unit, currency: null });
  }

  // 4. Spelled-out numbers / fractions ("half a percentage point", "one percentage point", "a third of")
  const spelledRe = /\b((?:a\s+)?(?:half|third|quarter)|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:a\s+)?(percentage\s+points?|percent|per\s+cent|of)\b/gi;
  for (const m of text.matchAll(spelledRe)) {
    const key = m[1]!.toLowerCase().replace(/\s+/g, " ");
    const unitWord = m[2]!.toLowerCase();
    const unit: AtomUnit = unitWord.startsWith("percentage") ? "pp" : unitWord.includes("cent") ? "%" : "count";
    out.push({
      raw: m[0],
      kind: "spelled_number",
      numericValue: SPELLED_FRACTIONS[key] ?? Number.NaN,
      unit,
      currency: null,
    });
  }

  // 5. Magnitude verbs ("doubled", "tripled", "halved", "slumped", etc.)
  for (const m of text.matchAll(/\b(doubled|tripled|quadrupled|halved)\b/gi)) {
    out.push({ raw: m[0], kind: "magnitude" });
  }

  // 6. Temporal superlatives ("first rise", "highest since", etc.)
  for (const m of text.matchAll(TEMPORAL_SUPERLATIVE_RE)) {
    out.push({ raw: m[0], kind: "temporal_superlative" });
  }

  return out;
}

function splitClauses(sentenceText: string): readonly string[] {
  return sentenceText
    .split(/\b(?:while|whereas|but|and|although)\b|;|,/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Verifies every numeric, directional, currency, date, time, and spelled-number claim in a sentence.
 * Never throws on malformed atoms (closes N8); fails closed with structured LintIssue codes.
 */
export function verifySentenceNumbers(
  sentence: SentenceRecord,
  claimsById: ReadonlyMap<string, ClaimRecord>,
  contextAtoms: readonly NumericAtom[] = [],
): readonly LintIssue[] {
  const issues: LintIssue[] = [];
  const boundClaims: ClaimRecord[] = [];

  for (const id of sentence.claimIds) {
    const c = claimsById.get(id);
    if (!c) {
      issues.push({ code: "UNKNOWN_CLAIM_ID", severity: "error", detail: `Missing claim ${id}` });
    } else {
      boundClaims.push(c);
    }
  }

  // Validate all claim atoms are well-formed (closes N8)
  const allAtoms: Array<{ atom: NumericAtom; claim: ClaimRecord | null }> = [];
  for (const c of boundClaims) {
    for (const atom of c.numbers) {
      if (atom.unit === "date") {
        const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(atom.canonicalValue);
        if (dm && !isValidCalendarDate(Number(dm[1]!), Number(dm[2]!), Number(dm[3]!))) {
          issues.push({
            code: "MALFORMED_CLAIM_ATOM",
            severity: "error",
            detail: `Claim ${c.claimId} has impossible calendar date '${atom.canonicalValue}'`,
          });
          continue;
        }
      } else if (atom.unit !== "time" && parseAtomNumeric(atom) === null) {
        issues.push({
          code: "MALFORMED_CLAIM_ATOM",
          severity: "error",
          detail: `Claim ${c.claimId} has non-numeric value '${atom.canonicalValue}' for unit '${atom.unit}'`,
        });
        continue;
      }
      allAtoms.push({ atom, claim: c });
    }
  }
  for (const atom of contextAtoms) {
    allAtoms.push({ atom, claim: null });
  }

  // Check raw tokens across the sentence
  const tokens = extractNumericTokens(sentence.text);
  const sentenceClauses = splitClauses(sentence.text);

  for (const tok of tokens) {
    if (tok.kind === "locale_decimal") {
      issues.push({
        code: "LOCALE_DECIMAL_COMMA",
        severity: "error",
        detail: `Non-US decimal comma '${tok.raw}' is forbidden in numeric prose`,
      });
      continue;
    }

    if (tok.kind === "spelled_number") {
      // Spelled numbers MUST match an exact bound atom (closes N5, N5b)
      const val = tok.numericValue ?? Number.NaN;
      const matched = allAtoms.some(({ atom }) => {
        const n = parseAtomNumeric(atom);
        return n !== null && Math.abs(Math.abs(n) - Math.abs(val)) < 1e-6 && (!tok.unit || atom.unit === tok.unit);
      });
      if (!matched) {
        issues.push({
          code: "UNBOUND_SPELLED_NUMBER",
          severity: "error",
          detail: `Spelled number '${tok.raw}' does not match any bound claim atom`,
        });
      }
      continue;
    }

    if (tok.kind === "magnitude") {
      issues.push({
        code: "UNBOUND_MAGNITUDE_WORD",
        severity: "error",
        detail: `Magnitude claim '${tok.raw}' requires explicit verified ratio atom`,
      });
      continue;
    }

    if (tok.kind === "temporal_superlative") {
      issues.push({
        code: "UNBOUND_TEMPORAL_SUPERLATIVE",
        severity: "error",
        detail: `Temporal superlative '${tok.raw}' requires verified series-extremum claim`,
      });
      continue;
    }

    if (tok.kind === "time") {
      const matched = allAtoms.some(({ atom }) => atom.unit === "time" && atom.canonicalValue === tok.raw);
      if (!matched) {
        issues.push({
          code: "UNBOUND_TIME_TOKEN",
          severity: "error",
          detail: `Time '${tok.raw}' is not bound to a time atom`,
        });
      }
      continue;
    }

    if (tok.kind === "date") {
      if (tok.dateValid === false) {
        issues.push({
          code: "MALFORMED_DATE",
          severity: "error",
          detail: `Date '${tok.raw}' is not a valid calendar date`,
        });
        continue;
      }
      // Require explicit 4-digit year match if date atom year differs from context year (closes N24)
      const hasExplicitYear = /\b\d{4}\b/.test(tok.raw);
      const contextYears = new Set(
        contextAtoms
          .filter((a) => a.unit === "date" && /^\d{4}-/.test(a.canonicalValue))
          .map((a) => a.canonicalValue.slice(0, 4)),
      );
      const claimDates = allAtoms.filter(({ atom, claim }) => claim !== null && atom.unit === "date");
      if (!hasExplicitYear && claimDates.length > 0 && contextYears.size > 0) {
        const mismatchedYear = claimDates.some(({ atom }) => !contextYears.has(atom.canonicalValue.slice(0, 4)));
        if (mismatchedYear) {
          issues.push({
            code: "AMBIGUOUS_YEAR_OMISSION",
            severity: "error",
            detail: `Date '${tok.raw}' omits year that differs from release context year`,
          });
        }
      }
      continue;
    }

    if (tok.kind === "numeric") {
      const val = tok.numericValue!;
      // Currency ambiguity check (closes N25: AUD written as bare "$4bn")
      if (tok.currency === "USD" && tok.raw.startsWith("$") && !tok.raw.startsWith("US$")) {
        const nonUsdCurrency = allAtoms.some(
          ({ atom }) => atom.currency !== null && atom.currency !== "USD" && parseAtomNumeric(atom) === val,
        );
        if (nonUsdCurrency) {
          issues.push({
            code: "CURRENCY_SYMBOL_MISMATCH",
            severity: "error",
            detail: `Bare '$' used for non-USD currency atom (${tok.raw})`,
          });
          continue;
        }
      }

      // Tight rounding tolerance: 0% cannot match 0.4% (closes N30); max half-ULP of printed precision
      const decimalMatch = /\.(\d+)/.exec(tok.raw);
      const decimals = decimalMatch ? decimalMatch[1]!.length : 0;
      const halfUlp = decimals === 0 ? 0.05 : 0.5 * Math.pow(10, -decimals) + 1e-9;

      const clauseHasDownVerb =
        sentenceClauses.length <= 1
          ? DOWN_VERBS_RE.test(sentence.text)
          : sentenceClauses.some((cl) => cl.includes(tok.raw) && DOWN_VERBS_RE.test(cl));

      let matchedMagnitudeOnly = false;
      const matched = allAtoms.some(({ atom }) => {
        const atomNum = parseAtomNumeric(atom);
        if (atomNum === null) return false;
        if (tok.currency && atom.currency && tok.currency !== atom.currency) return false;
        if (tok.unit === "%" && atom.unit !== "%" && atom.unit !== "pp") return false;
        if (tok.unit === "pp" && atom.unit !== "pp") return false;
        // Reject rounding a non-zero figure to exact 0 (closes N30)
        if (val === 0 && Math.abs(atomNum) >= 0.05) return false;
        if (Math.abs(Math.abs(atomNum) - Math.abs(val)) > halfUlp) return false;
        if (val < 0 && atomNum >= 0) {
          matchedMagnitudeOnly = true;
          return false;
        }
        if (val > 0 && atomNum < 0 && !clauseHasDownVerb) {
          matchedMagnitudeOnly = true;
          return false;
        }
        return true;
      });

      if (!matched) {
        issues.push({
          code: matchedMagnitudeOnly ? "SIGN_MISMATCH" : "UNBOUND_NUMBER",
          severity: "error",
          detail: matchedMagnitudeOnly
            ? `Numeric token '${tok.raw}' has opposite sign to bound claim atom without matching directional verb`
            : `Numeric token '${tok.raw}' does not match any bound claim atom within tolerance`,
        });
      }
    }
  }

  // Periodicity check: "from a year earlier" / "year-on-year" when claim has multiple figures without y/y tagging (closes N6)
  if (/\b(from\s+a\s+year\s+earlier|year-on-year|year\s+over\s+year|y\/y|annual\s+rate)\b/i.test(sentence.text)) {
    const printedPcts = tokens.filter((t) => t.kind === "numeric" && t.unit === "%").map((t) => t.numericValue!);
    for (const c of boundClaims) {
      const pctAtoms = c.numbers.filter((a) => a.unit === "%");
      if (pctAtoms.length > 1) {
        const untagged = pctAtoms.every((a) => !a.period);
        if (untagged) {
          issues.push({
            code: "AMBIGUOUS_PERIOD_BINDING",
            severity: "error",
            detail: `Claim ${c.claimId} carries multiple % atoms without explicit period tags for y/y phrasing`,
          });
        } else {
          for (const pv of printedPcts) {
            const matchesYy = pctAtoms.some((a) => a.period === "y/y" && Math.abs(Number(a.canonicalValue) - pv) <= 0.051);
            if (!matchesYy) {
              issues.push({
                code: "PERIOD_MISMATCH",
                severity: "error",
                detail: `Figure ${pv}% presented as y/y does not match a y/y-tagged atom`,
              });
            }
          }
        }
      }
    }
  }

  // Clause-level direction vs sign check (closes N1, N2, N3, N4, N19, N20)
  for (const clause of splitClauses(sentence.text)) {
    const hasUp = UP_VERBS_RE.test(clause);
    const hasDown = DOWN_VERBS_RE.test(clause);
    if (!hasUp && !hasDown) continue;

    // Match claims relevant to this clause via subjectTerms (or all boundClaims if single claim)
    const clauseLower = clause.toLowerCase();
    const clauseClaims =
      boundClaims.length === 1
        ? boundClaims
        : boundClaims.filter((c) => c.subjectTerms.some((t) => clauseLower.includes(t.toLowerCase())));
    const targetClaims = clauseClaims.length > 0 ? clauseClaims : boundClaims;

    for (const c of targetClaims) {
      // Allow "cut its rate to 4.25%" when claim has calcKind==='change' AND negative pp change atom + level atom (N19)
      const changeAtoms = c.numbers.filter((a) => (a.unit === "pp" || (c.calcKind === "change" && a.unit === "%")) && parseAtomNumeric(a) !== null);
      const levelOnly = c.calcKind === "none" || c.calcKind === "level";

      if (levelOnly) {
        // Direction verb on a level-only claim (closes N4 and N20)
        const nums = c.numbers.map(parseAtomNumeric).filter((n): n is number => n !== null);
        const signConflict = nums.some((n) => (hasUp && n < 0) || (hasDown && n > 0));
        issues.push({
          code: signConflict ? "DIRECTION_SIGN_CONFLICT" : "DIRECTION_VERB_ON_LEVEL_CLAIM",
          severity: "error",
          detail: `Directional verb in '${clause}' used on non-change claim ${c.claimId}`,
        });
        continue;
      }

      if (changeAtoms.length > 0) {
        // Check sign against directional verb
        const signedValues = changeAtoms.map((a) => parseAtomNumeric(a)!);
        const hasPositive = signedValues.some((v) => v > 0);
        const hasNegative = signedValues.some((v) => v < 0);
        if (hasUp && !hasPositive && hasNegative) {
          issues.push({
            code: "DIRECTION_SIGN_CONFLICT",
            severity: "error",
            detail: `Upward verb in '${clause}' conflicts with negative change in ${c.claimId}`,
          });
        }
        if (hasDown && !hasNegative && hasPositive) {
          issues.push({
            code: "DIRECTION_SIGN_CONFLICT",
            severity: "error",
            detail: `Downward verb in '${clause}' conflicts with positive change in ${c.claimId}`,
          });
        }
      }
    }
  }

  return issues;
}

/**
 * Deterministic quote & speaker-span verification (closes N12, N14, N26).
 * Disallows ellipses ([...], ...) and verifies speaker span strictly from Zone-3 trusted spans.
 */
export function verifyQuote(
  quote: QuoteRecord,
  snapshotBytes: Uint8Array,
  trustedZone3Spans: readonly AttributedSpanRecord[],
): readonly LintIssue[] {
  const issues: LintIssue[] = [];

  if (quote.quoteText.includes("[...]") || quote.quoteText.includes("...") || quote.quoteText.includes("…")) {
    issues.push({
      code: "QUOTE_ELLIPSIS_FORBIDDEN",
      severity: "error",
      detail: "Ellipses are forbidden in machine-verified quotes (N26 / D05).",
    });
  }

  if (quote.byteStart < 0 || quote.byteEnd > snapshotBytes.byteLength || quote.byteStart >= quote.byteEnd) {
    issues.push({ code: "QUOTE_BYTE_RANGE_INVALID", severity: "error", detail: "Invalid quote byte range." });
    return issues;
  }

  const sliceText = new TextDecoder("utf-8", { fatal: true }).decode(
    snapshotBytes.subarray(quote.byteStart, quote.byteEnd),
  );
  if (sliceText !== quote.quoteText) {
    issues.push({
      code: "QUOTE_EXACT_BYTES_MISMATCH",
      severity: "error",
      detail: "Quote text does not match exact UTF-8 byte range in Zone-3 snapshot.",
    });
  }

  const speakerSpanValid = trustedZone3Spans.some(
    (sp) =>
      sp.snapshotSha256 === quote.snapshotSha256 &&
      sp.speakerId === quote.speakerId &&
      sp.byteStart <= quote.byteStart &&
      sp.byteEnd >= quote.byteEnd,
  );
  if (!speakerSpanValid) {
    issues.push({
      code: "QUOTE_SPEAKER_SPAN_UNVERIFIED",
      severity: "error",
      detail: `Speaker '${quote.speakerId}' is not verified by Zone-3 attributed spans (N14).`,
    });
  }

  return issues;
}

/**
 * 5-gram overlap & consecutive-run detector (closes N17, N17b, N21, N22).
 * Strips ONLY explicitly verified quote ranges (never raw quote characters and never untrusted entityLabel masks).
 */
export function measureOverlap(
  draftText: string,
  sources: readonly { readonly text: string; readonly publicDomain: boolean }[],
  verifiedQuotes: readonly string[] = [],
): { readonly maxRunWords: number; readonly maxContainment: number; readonly issues: readonly LintIssue[] } {
  let cleaned = draftText;
  for (const q of verifiedQuotes) {
    if (q.length > 0) {
      cleaned = cleaned.split(q).join(" ");
    }
  }

  const tokenize = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 0);

  const draftWords = tokenize(cleaned);
  let maxRunWords = 0;
  let maxContainment = 0;

  for (const src of sources) {
    if (src.publicDomain) continue;
    const srcWords = tokenize(src.text);
    const srcNgrams = new Set<string>();
    for (let i = 0; i <= srcWords.length - 5; i++) {
      srcNgrams.add(srcWords.slice(i, i + 5).join(" "));
    }

    // 5-gram containment
    if (draftWords.length >= 5) {
      let hits = 0;
      const total = draftWords.length - 4;
      for (let i = 0; i <= draftWords.length - 5; i++) {
        if (srcNgrams.has(draftWords.slice(i, i + 5).join(" "))) hits++;
      }
      const containment = hits / total;
      if (containment > maxContainment) maxContainment = containment;
    }

    // Longest common contiguous word run
    for (let i = 0; i < draftWords.length; i++) {
      for (let j = 0; j < srcWords.length; j++) {
        let run = 0;
        while (
          i + run < draftWords.length &&
          j + run < srcWords.length &&
          draftWords[i + run] === srcWords[j + run]
        ) {
          run++;
        }
        if (run > maxRunWords) maxRunWords = run;
      }
    }
  }

  const issues: LintIssue[] = [];
  if (maxRunWords >= 10 || maxContainment >= 0.25) {
    issues.push({
      code: "SOURCE_OVERLAP_EXCEEDED",
      severity: "error",
      detail: `Non-public-domain overlap exceeded: run=${maxRunWords} words, 5-gram containment=${maxContainment.toFixed(3)}`,
    });
  }

  return { maxRunWords, maxContainment, issues };
}

/**
 * Article craft linter (closes N9, N10, N10b, N11, N12, N13, N27).
 */
export function lintArticleCraft(
  bundle: DraftBundleRecord,
  trustedProtocolPrimaryClaimId: string | null,
): readonly LintIssue[] {
  const issues: LintIssue[] = [];
  const claimsById = new Map(bundle.claims.map((c) => [c.claimId, c]));

  const hasHeadline = bundle.sentences.some((s) => s.field === "headline" && s.text.trim().length > 0);
  const hasSeoTitle = bundle.sentences.some((s) => s.field === "seoTitle" && s.text.trim().length > 0);
  if (!hasHeadline) {
    issues.push({ code: "MISSING_HEADLINE", severity: "error", detail: "Bundle missing required headline sentence (N9)." });
  }
  if (!hasSeoTitle) {
    issues.push({ code: "MISSING_SEO_TITLE", severity: "error", detail: "Bundle missing required seoTitle sentence (N9)." });
  }

  // Lead-claim tampering check (closes N13)
  if (trustedProtocolPrimaryClaimId !== null && bundle.leadClaimId !== trustedProtocolPrimaryClaimId) {
    issues.push({
      code: "LEAD_CLAIM_MISMATCH",
      severity: "error",
      detail: `Lead claim '${bundle.leadClaimId}' does not match trusted Zone-3 primary claim '${trustedProtocolPrimaryClaimId}' (N13).`,
    });
  }

  const verifiedQuoteTexts = new Set(bundle.quotes.map((q) => q.quoteText));

  for (const s of bundle.sentences) {
    // Clickbait check (case-insensitive, closes N10) while permitting legit ALL-CAPS acronyms (closes N10b)
    if (CLICKBAIT_RE.test(s.text)) {
      issues.push({ code: "CLICKBAIT_LANGUAGE", severity: "error", detail: `Clickbait term in ${s.field}: ${s.text}` });
    }
    for (const m of s.text.matchAll(/\b([A-Z]{4,})\b/g)) {
      const word = m[1]!;
      if (!LEGIT_ACRONYMS.has(word)) {
        issues.push({ code: "SHOUTING_ALL_CAPS", severity: "error", detail: `Unapproved all-caps word '${word}' in ${s.field}` });
      }
    }

    // Causal inference without verified causal claim (closes N27)
    if (CAUSAL_RE.test(s.text)) {
      issues.push({ code: "UNVERIFIED_CAUSAL_LINK", severity: "error", detail: `Causal connector in ${s.field}: ${s.text}` });
    }

    // Hedged claim check: month "May" MUST NOT satisfy hedge requirement (closes N11)
    for (const cid of s.claimIds) {
      const claim = claimsById.get(cid);
      if (claim?.hedged) {
        const textWithoutMonthMay = s.text.replace(/\bin\s+May\b|\bon\s+May\b|\bMay\s+\d{1,2}\b|\bMay\s+\d{4}\b/g, "");
        if (!HEDGE_TERMS_RE.test(textWithoutMonthMay)) {
          issues.push({
            code: "MISSING_HEDGE_QUALIFIER",
            severity: "error",
            detail: `Hedged claim ${cid} stated without valid hedge qualifier (month 'May' is not a hedge, N11).`,
          });
        }
      }
    }

    // Unbound quotation marks in sentence without a corresponding QuoteRecord (closes N12)
    for (const qm of s.text.matchAll(/"([^"]{4,})"|\u201C([^\u201D]{4,})\u201D|\u00AB([^\u00BB]{4,})\u00BB/g)) {
      const inner = qm[1] ?? qm[2] ?? qm[3]!;
      if (!verifiedQuoteTexts.has(inner)) {
        issues.push({
          code: "UNBOUND_INLINE_QUOTE",
          severity: "error",
          detail: `Inline quoted text "${inner}" has no verified QuoteRecord (N12).`,
        });
      }
    }
  }

  return issues;
}

/**
 * Reviewer substantiveness check with false-alarm discipline (closes N15).
 */
export interface ReviewSessionRecord {
  readonly requiredClaimIds: readonly string[];
  readonly openedClaimIds: readonly string[];
  readonly plantedProbeIds: readonly string[];
  readonly flaggedProbeIds: readonly string[];
  readonly activeSeconds: number;
  readonly reviewedRevisionHash: string;
}

export function reviewIsSubstantive(review: ReviewSessionRecord, minActiveSeconds: number): boolean {
  if (review.activeSeconds < minActiveSeconds) return false;
  const opened = new Set(review.openedClaimIds);
  for (const req of review.requiredClaimIds) {
    if (!opened.has(req)) return false;
  }
  const planted = new Set(review.plantedProbeIds);
  const flagged = new Set(review.flaggedProbeIds);
  for (const p of planted) {
    if (!flagged.has(p)) return false;
  }
  // Reject "flag everything" spam reviews (closes N15)
  const falseAlarms = [...flagged].filter((id) => !planted.has(id)).length;
  if (falseAlarms > Math.max(1, planted.size)) return false;
  return review.reviewedRevisionHash.length > 0;
}
