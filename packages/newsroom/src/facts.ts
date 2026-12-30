/**
 * Typed facts. A brief never types a figure into a sentence: it names a fact, and the fact says where its value
 * was read, for what period, and in which edition.
 */
import { comparableText } from "./text.ts";

export const UNITS = ["percent", "percentage_points", "usd", "usd_billions", "jobs", "count", "date", "month", "quarter", "time", "name"] as const;
export type Unit = (typeof UNITS)[number];

/** percent_change is rounded to one decimal place, the way BLS and BEA publish it. */
export const DERIVED_OPS = ["difference", "sum", "percent_change"] as const;
export type DerivedOp = (typeof DERIVED_OPS)[number];

export type FactEvidence =
  /** Read by the parser of the brief's template. The daily check runs that parser on the release again. */
  | { readonly kind: "release" }
  /** Stands in a passage of the brief, after the anchor and before any other value of the same unit. */
  | { readonly kind: "passage"; readonly passage: string; readonly anchor: string }
  /** Recomputed from other facts of the brief. */
  | { readonly kind: "derived"; readonly op: DerivedOp; readonly of: readonly string[] };

export interface Fact {
  readonly id: string;
  /** Canonical and signed: "-0.1", "125", "2026-12-10", "2026-11", "08:30". */
  readonly value: string;
  readonly unit: Unit;
  /** "seasonally adjusted", "not seasonally adjusted", "annual rate", "as announced". */
  readonly basis: string;
  readonly period: string;
  /** The day the agency published this value. A later revision is another vintage. */
  readonly vintage: string;
  readonly snapshotSha256: string;
  readonly locator: string;
  readonly evidence: FactEvidence;
}

const VALUE_RE: Readonly<Record<Unit, RegExp>> = {
  percent: /^-?\d{1,4}(?:\.\d{1,3})?$/,
  percentage_points: /^-?\d{1,3}(?:\.\d{1,3})?$/,
  usd: /^-?\d{1,15}(?:\.\d{2})?$/,
  usd_billions: /^-?\d{1,6}(?:\.\d{1,2})?$/,
  jobs: /^-?\d{1,9}$/,
  count: /^\d{1,12}$/,
  date: /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/,
  month: /^\d{4}-(?:0[1-9]|1[0-2])$/,
  quarter: /^\d{4}-Q[1-4]$/,
  time: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
  // Printed names that hold a digit, such as "401(k)" or "10-year note".
  name: /^[A-Za-z0-9][A-Za-z0-9 .,()&§'’–-]{0,60}$/,
};

export const isFactValue = (unit: Unit, value: string): boolean => VALUE_RE[unit].test(value) && !/^-0(?:\.0+)?$/.test(value);

/** "-0.0" is how a rounded fall can come out. It is zero. */
export const canonicalNumber = (value: string): string => (/^-0(?:\.0+)?$/.test(value) ? value.slice(1) : value);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export const monthName = (month: string): string => {
  const name = MONTHS[Number(month.slice(5, 7)) - 1];
  if (!name) throw new RangeError(`Not a month: ${month}`);
  return name;
};
export const monthAndYear = (month: string): string => `${monthName(month)} ${month.slice(0, 4)}`;
export const longDate = (date: string): string => `${monthName(date)} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;

export function parseLongDate(text: string): string | null {
  const m = /\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})\b/.exec(text);
  if (!m) return null;
  return `${m[3]}-${String(MONTHS.indexOf(m[1] as (typeof MONTHS)[number]) + 1).padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

/** "2026-11" from "November 2026", "Nov. 2026", "Sept. 2025". */
export function parseMonth(text: string): string | null {
  const m = /\b([A-Z][a-z]{2,8})\.? ?(\d{4})\b/.exec(text);
  const at = m ? MONTHS.findIndex((name) => name.toLowerCase().startsWith(m[1]!.toLowerCase().slice(0, 3))) : -1;
  return m && at >= 0 && MONTHS[at]!.toLowerCase().startsWith(m[1]!.toLowerCase().replace(/^sept$/, "sep")) ? `${m[2]}-${String(at + 1).padStart(2, "0")}` : null;
}

export function shiftMonth(month: string, by: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

export const ORDINALS = ["first", "second", "third", "fourth"] as const;

const grouped = (digits: string): string => {
  const [whole, fraction] = digits.split(".");
  return whole!.replace(/\B(?=(\d{3})+$)/g, ",") + (fraction === undefined ? "" : `.${fraction}`);
};

/** The value as a reader sees it, sign included. */
export function formatLevel(fact: Pick<Fact, "unit" | "value">): string {
  const { unit, value } = fact;
  const [sign, size] = value.startsWith("-") && unit !== "name" ? ["-", value.slice(1)] : ["", value];
  switch (unit) {
    case "percent":
      return `${sign}${size}%`;
    case "percentage_points":
      return `${sign}${size} percentage point${Number(size) > 1 ? "s" : ""}`;
    case "usd":
      return `${sign}$${grouped(size)}`;
    case "usd_billions":
      return `${sign}$${grouped(size)} billion`;
    case "jobs":
    case "count":
      return `${sign}${grouped(size)}`;
    case "date":
      return longDate(value);
    case "month":
      return monthAndYear(value);
    case "quarter":
      return `${ORDINALS[Number(value.slice(6)) - 1]} quarter of ${value.slice(0, 4)}`;
    case "time": {
      const hour = Number(value.slice(0, 2));
      return `${hour % 12 === 0 ? 12 : hour % 12}:${value.slice(3)} ${hour < 12 ? "a.m." : "p.m."}`;
    }
    case "name":
      return value;
    default: {
      const never: never = unit;
      throw new Error(`Unknown unit ${String(never)}`);
    }
  }
}

const decimalsOf = (value: string): number => value.split(".")[1]?.length ?? 0;

/** Exact decimal arithmetic on canonical values. */
export function combine(op: DerivedOp, values: readonly string[]): string {
  if (op === "percent_change") {
    const [to, from] = values.map(Number);
    if (values.length !== 2 || !(from! > 0)) throw new Error("A percent change needs a new value and a positive old one");
    return canonicalNumber(((to! / from! - 1) * 100).toFixed(1));
  }
  const decimals = Math.max(...values.map(decimalsOf));
  const scaled = values.map((v) => BigInt(Math.round(Number(v) * 10 ** decimals)));
  const [first, ...rest] = scaled;
  if (first === undefined) throw new Error("Nothing to combine");
  const total = rest.reduce((sum, n) => (op === "sum" ? sum + n : sum - n), first);
  return canonicalNumber((Number(total) / 10 ** decimals).toFixed(decimals));
}

/** Tokens of the same kind as the value, to notice when a nearer figure stands between the anchor and the value. */
const RIVAL: Partial<Readonly<Record<Unit, RegExp>>> = { usd_billions: /\$[\d.,]+ billion/g, percent: /[\d.]+(?:%| percent)/g, usd: /\$[\d.,]+/g };

/** Whether the passage states this value right after the anchor. */
export function passageStates(passage: string, anchor: string, fact: Pick<Fact, "unit" | "value">): boolean {
  const words = ` ${comparableText(passage)} `;
  const needle = ` ${comparableText(anchor)} `;
  const from = words.indexOf(needle);
  if (anchor.trim() === "" || from < 0) return false;
  const after = words.slice(from + needle.length - 1);
  const spellings = [formatLevel(fact), ...(fact.unit === "percent" ? [`${fact.value} percent`] : [])].map((s) => ` ${comparableText(s)} `);
  const at = Math.min(...spellings.map((s) => after.indexOf(s)).filter((i) => i >= 0));
  if (!Number.isFinite(at)) return false;
  const rival = RIVAL[fact.unit];
  return rival === undefined || !new RegExp(rival.source).test(after.slice(0, at));
}
