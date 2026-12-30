/**
 * Plants one error in a true sentence. The canary (verify.ts) and the evaluation (tests/unit/lane-b.spec.ts,
 * scripts/evaluate-verifier.ts) use the same errors, so the catch rate that is measured is that of the check which runs.
 */
export const CORRUPTIONS = ["number", "direction", "negation", "date", "subject", "certainty"] as const;
export type Corruption = (typeof CORRUPTIONS)[number];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type Pair = readonly [string, string];

const OPPOSITES: readonly Pair[] = [
  ["more than", "less than"],
  ["at least", "at most"],
  ["up to", "at least"],
  ["rose", "fell"],
  ["rises", "falls"],
  ["increases", "decreases"],
  ["increased", "decreased"],
  ["increase", "decrease"],
  ["higher", "lower"],
  ["raised", "lowered"],
  ["raises", "lowers"],
  ["raise", "lower"],
  ["more", "less"],
  ["gain", "loss"],
  ["up", "down"],
];
const SUBJECTS: readonly Pair[] = [
  ["employees", "employers"],
  ["employee", "employer"],
  ["borrowers", "lenders"],
  ["borrower", "lender"],
  ["veterans", "active-duty members"],
  ["taxpayers", "tax preparers"],
  ["taxpayer", "tax preparer"],
  ["workers", "retirees"],
  ["worker", "retiree"],
  ["children", "parents"],
  ["child", "parent"],
  ["spouse", "sibling"],
  ["households", "businesses"],
  ["Medicare", "Medicaid"],
  ["Part A", "Part B"],
  ["Part B", "Part D"],
  ["Treasury", "Federal Reserve"],
  ["federal", "state"],
  ["IRA", "HSA"],
  ["benefits", "contributions"],
];
const CERTAINTY: readonly Pair[] = [
  ["is expected to", "will"],
  ["expects to", "will"],
  ["plans to", "will"],
  ["may", "must"],
  ["can", "must"],
  ["must", "may"],
  ["could", "will"],
  ["generally", "always"],
  ["usually", "always"],
];

function replaceFirst(sentence: string, pairs: readonly Pair[]): string | null {
  for (const [from, to] of pairs) {
    const re = new RegExp(`(?<![A-Za-z-])${from}(?![A-Za-z-])`);
    if (re.test(sentence)) return sentence.replace(re, to);
  }
  return null;
}
const eitherWay = (pairs: readonly Pair[]): readonly Pair[] => pairs.flatMap(([a, b]): readonly Pair[] => [[a, b], [b, a]]);

const NOT_RE = /\b(do|does|is|are|was|were|may|can|will|must) not\b/;
const VERB_RE = /\b(is|are|was|were|may|can|will|must)\b/;

/** The sentence with one planted error of this kind, or null when it offers no place for one. */
export function corrupt(sentence: string, kind: Corruption): string | null {
  switch (kind) {
    case "number": {
      // Years are left to "date", and names such as 401(k) or Form 8960 keep their digits.
      const masked = sentence.replace(/\b(?:19|20)\d{2}\b|\b[A-Z][a-z]+ \d+(?:-[A-Z]+)?\b|\d+\([a-z]\)/g, (name) => "x".repeat(name.length));
      const m = /(?<![\d.,A-Za-z(-])\$?(\d)/.exec(masked);
      if (!m) return null;
      const at = m.index + m[0].length - 1;
      // The first digit changes, so the error is large.
      return `${sentence.slice(0, at)}${(Number(m[1]) % 9) + 1}${sentence.slice(at + 1)}`;
    }
    case "direction":
      return replaceFirst(sentence, eitherWay(OPPOSITES));
    case "negation":
      if (NOT_RE.test(sentence)) return sentence.replace(NOT_RE, "$1");
      return VERB_RE.test(sentence) ? sentence.replace(VERB_RE, "$1 not") : null;
    case "date": {
      const month = new RegExp(`\\b(${MONTHS.join("|")})\\b(?= \\d)`).exec(sentence)?.[1];
      if (month !== undefined) return sentence.replace(month, MONTHS[(MONTHS.indexOf(month) + 3) % 12]!);
      const year = /\b20\d{2}\b/.exec(sentence)?.[0];
      return year === undefined ? null : sentence.replace(year, String(Number(year) + 1));
    }
    case "subject":
      return replaceFirst(sentence, eitherWay(SUBJECTS));
    case "certainty":
      return replaceFirst(sentence, CERTAINTY);
    default: {
      const never: never = kind;
      throw new Error(`Unknown corruption ${String(never)}`);
    }
  }
}
