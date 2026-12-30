/**
 * Generates one mutant for every operator, rounding call and number in a source file, so the calculator tests
 * are checked against every small arithmetic mistake and not only the ones somebody thought of.
 */
export interface SweepMutant {
  readonly file: string;
  readonly line: number;
  /** The line it is on, trimmed. Together with `change` and `nth` it names the mutant without a line number. */
  readonly code: string;
  readonly change: string;
  /** 1 for the first place on the line where this change applies. */
  readonly nth: number;
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

/** A mutant that changes no result a reader can see, and the reason. */
export interface AcceptedSurvivor {
  readonly file: string;
  readonly code: string;
  readonly change: string;
  readonly nth: number;
  readonly reason: string;
}

const SWAPS: Readonly<Record<string, string>> = {
  ">": ">=",
  ">=": ">",
  "<": "<=",
  "<=": "<",
  "+": "-",
  "-": "+",
  "*": "/",
  "/": "*",
  "%": "*",
  "===": "!==",
  "!==": "===",
  "&&": "||",
  "||": "&&",
  "+=": "-=",
  "Math.floor": "Math.ceil",
  "Math.ceil": "Math.floor",
  "Math.round": "Math.floor",
  "Math.min": "Math.max",
  "Math.max": "Math.min",
};

/** Binary operators have a space on both sides in this code. A number counts unless it belongs to a name or a type union. */
const TARGET_RE =
  /(?<= )(?:===|!==|>=|<=|&&|\|\||\+=|[<>+\-*/%])(?= )|Math\.(?:floor|ceil|round|min|max)\b|(?<![\w.$])(?<!\| )[0-9][0-9_]*(?:\.[0-9_]+)?(?:e-?[0-9]+)?(?![\w.])(?! \|(?!\|))/g;

/** Comments, strings and imports, blanked out so that every offset stays the same. */
function codeOnly(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*|"(?:[^"\\\n]|\\.)*"|`[^`]*`|^import [\s\S]*?;$/gm, (text) => text.replace(/[^\n]/g, " "));
}

/** The next value in the last digit that is not zero: 0.0145 becomes 0.0146, and 200_000 becomes 300_000. */
export function nudge(literal: string): string {
  const [, digits, exponent] = /^([0-9_.]+)(e.*)?$/.exec(literal)!;
  const plain = digits!.replaceAll("_", "");
  if (Number(plain) === 0) return "1";
  const decimals = plain.split(".")[1]?.length ?? 0;
  let units = BigInt(plain.replace(".", ""));
  let place = 1n;
  while (units % (place * 10n) === 0n) place *= 10n;
  units += place;
  const text = units.toString().padStart(decimals + 1, "0");
  return `${decimals === 0 ? text : `${text.slice(0, -decimals)}.${text.slice(-decimals)}`}${exponent ?? ""}`;
}

export function sweepMutants(file: string, source: string): readonly SweepMutant[] {
  const lines = source.split("\n");
  const seen = new Map<string, number>();
  return [...codeOnly(source).matchAll(TARGET_RE)].map((match) => {
    const text = match[0];
    const line = source.slice(0, match.index).split("\n").length;
    const replacement = SWAPS[text] ?? nudge(text);
    const change = `${text} → ${replacement}`;
    const nth = (seen.get(`${line} ${change}`) ?? 0) + 1;
    seen.set(`${line} ${change}`, nth);
    return { file, line, code: lines[line - 1]!.trim(), change, nth, start: match.index, end: match.index + text.length, replacement };
  });
}

export const sameMutant = (a: Pick<SweepMutant, "file" | "code" | "change" | "nth">, b: Pick<SweepMutant, "file" | "code" | "change" | "nth">): boolean =>
  a.file === b.file && a.code === b.code && a.change === b.change && a.nth === b.nth;
