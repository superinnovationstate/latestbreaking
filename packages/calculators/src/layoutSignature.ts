import { computeRawSha256Hex } from "../../signing/canonical.ts";
import type { CalculatorDefinition } from "./definitions/definition.ts";

/** Changes when a calculator's visible structure does, which is when its measured height goes out of date. */
export function layoutSignature(calculator: CalculatorDefinition): string {
  const defaults = Object.fromEntries(calculator.fields.map((f) => [f.id, f.defaultValue]));
  const structure = {
    heading: calculator.heading,
    citation: calculator.citation,
    fields: calculator.fields.map((f) => [f.label, f.kind, f.kind === "select" ? f.options.map((o) => o.label) : []]),
    outputs: calculator.compute(defaults).map((row) => row.label),
  };
  return computeRawSha256Hex(JSON.stringify(structure)).slice(0, 16);
}
