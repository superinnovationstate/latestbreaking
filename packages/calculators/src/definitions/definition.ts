/** Calculator definition contract and pure formatting helpers. No DOM, so Node can run the same code. */
import { RULE_YEARS, type RuleYear } from "../../../federal-math/data/source.ts";
import { roundTo } from "../../../federal-math/src/common.ts";

export interface NumberField {
  readonly id: string;
  readonly label: string;
  readonly kind: "number";
  readonly defaultValue: string;
  /** Both ends are included. */
  readonly min: number;
  readonly max: number;
  /** 1 for whole numbers. */
  readonly multipleOf?: number;
}

export interface SelectField {
  readonly id: string;
  readonly label: string;
  readonly kind: "select";
  readonly defaultValue: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

export type FieldSpec = NumberField | SelectField;

export interface OutputRow {
  readonly label: string;
  readonly value: string;
  readonly highlight?: boolean;
}

export interface CalculatorDefinition {
  readonly slug: string;
  readonly heading: string;
  readonly citation: string;
  readonly fields: readonly FieldSpec[];
  readonly compute: (values: Readonly<Record<string, string>>) => readonly OutputRow[];
}

/** An entry the reader can fix. The message is shown beside the form, and the field is marked. */
export class InputError extends Error {
  readonly fieldId: string;
  constructor(fieldId: string, message: string) {
    super(message);
    this.name = "InputError";
    this.fieldId = fieldId;
  }
}

/** The largest dollar amount any field takes. Sums of a few of them stay exact to the cent. */
export const MAX_DOLLARS = 1_000_000_000;

/** Accepts what people type or paste, such as "$100,000" or "4.5%". Null when it is not a number. */
export function parseEntry(raw: string): number | null {
  const text = raw.replace(/[$%]/g, "").trim();
  // Commas count only between groups of three, so "1,5" is refused instead of read as 15.
  const plain = /^[-+]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:[.][0-9]*)?$/.test(text) && /[0-9]/.test(text);
  return plain ? Number(text.replaceAll(",", "")) : null;
}

/** "Annual gross income ($)" is the label; the message needs only its words. */
const fieldName = (field: FieldSpec): string => field.label.replace(/ *[(][^()]*[)]$/, "");

function findProblem(field: FieldSpec, raw: string): string | null {
  if (field.kind === "select") {
    return field.options.some((o) => o.value === raw) ? null : `${fieldName(field)}: choose one of the options.`;
  }
  const { min, max, multipleOf } = field;
  const show = (n: number): string => (field.label.includes("$") ? "$" : "") + (max > 9_999 ? n.toLocaleString("en-US") : String(n));
  const value = parseEntry(raw);
  const wanted = multipleOf === undefined ? "a number" : multipleOf === 1 ? "a whole number" : `a multiple of ${multipleOf}`;
  const ok = value !== null && value >= min && value <= max && (multipleOf === undefined || Number.isInteger(value / multipleOf));
  return ok ? null : `${fieldName(field)}: enter ${wanted} from ${show(min)} to ${show(max)}.`;
}

/** Checks every entry against its own field before computing, so no formula sees a value its field forbids. */
export function defineCalculator(definition: CalculatorDefinition): CalculatorDefinition {
  return {
    ...definition,
    compute: (values) => {
      for (const field of definition.fields) {
        const problem = findProblem(field, values[field.id] ?? "");
        if (problem !== null) throw new InputError(field.id, problem);
      }
      return definition.compute(values);
    },
  };
}

/** Rules in force from January. Pages about pay, benefits and limits open on this year. */
export const CURRENT_YEAR: RuleYear = 2027;
/** The return people file next. Pages about an annual return open on this year; move it after the April deadline. */
export const RETURN_YEAR: RuleYear = 2026;

export function yearField(label: string, defaultYear: RuleYear): FieldSpec {
  return {
    id: "year",
    label,
    kind: "select",
    defaultValue: String(defaultYear),
    options: RULE_YEARS.map((year) => ({ value: String(year), label: String(year) })),
  };
}

export function ruleYear(values: Readonly<Record<string, string>>): RuleYear {
  const year = RULE_YEARS.find((y) => String(y) === values["year"]);
  if (year === undefined) throw new RangeError("No rules for this year");
  return year;
}

export const FILING_STATUS_OPTIONS = [
  { value: "single", label: "Single" },
  { value: "married_filing_jointly", label: "Married Filing Jointly" },
  { value: "married_filing_separately", label: "Married Filing Separately" },
  { value: "head_of_household", label: "Head of Household" },
] as const;

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function fmtUsd(n: number): string {
  return USD.format(n);
}

export function fmtPct(n: number, decimals = 2): string {
  return `${roundTo(n, decimals).toFixed(decimals)}%`;
}

/** Whole dollars, for statutory amounts quoted in labels. */
export function fmtUsd0(n: number): string {
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

/** A number field's value. defineCalculator has already checked it. */
export function num(values: Readonly<Record<string, string>>, key: string): number {
  const value = parseEntry(values[key] ?? "");
  if (value === null) throw new RangeError(`No number in '${key}'`);
  return value;
}
