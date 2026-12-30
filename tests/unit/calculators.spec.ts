/** The 30 calculators as a reader meets them: default values, bad input, and what each bundle contains. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCalculatorBundle } from "../../packages/calculators/src/build.ts";
import { InputError, parseEntry, type CalculatorDefinition, type FieldSpec } from "../../packages/calculators/src/definitions/definition.ts";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";
import { surfacesOfPage } from "../../packages/compiler/src/evidence.ts";
import { ALL_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";

const all = Object.values(CALCULATORS);
const defaults = (c: CalculatorDefinition): Record<string, string> => Object.fromEntries(c.fields.map((f) => [f.id, f.defaultValue]));
/** The value shown beside `label` after changing some inputs. */
function output(slug: string, changes: Record<string, string>, label: RegExp): string {
  const calculator = CALCULATORS[slug]!;
  for (const id of Object.keys(changes)) assert.ok(calculator.fields.some((f) => f.id === id), `${slug} has no field '${id}'`);
  const row = calculator.compute({ ...defaults(calculator), ...changes }).find((r) => label.test(r.label));
  assert.ok(row, `${slug} shows no ${label}`);
  return row.value;
}

describe("Calculators", () => {
  it("compute a clean result from their default values", () => {
    assert.equal(all.length, 30);
    for (const c of all) {
      const rows = c.compute(defaults(c));
      assert.ok(rows.length > 0 && rows.some((r) => r.highlight), `${c.slug} highlights no result`);
      for (const r of rows) assert.ok(!/NaN|undefined|Infinity|null/.test(r.value), `${c.slug}: ${r.label} = ${r.value}`);
      for (const f of c.fields) {
        if (f.kind === "select") assert.ok(f.options.some((o) => o.value === f.defaultValue), `${c.slug}.${f.id}`);
      }
    }
  });

  it("accept both ends of every field's range, and refuse anything outside it with a message for that field", () => {
    for (const c of all) {
      for (const field of c.fields) {
        const compute = (entry: string) => c.compute({ ...defaults(c), [field.id]: entry });
        const refuses = (entry: string): void =>
          void assert.throws(() => compute(entry), (error) => {
            assert.ok(error instanceof InputError, `${c.slug}.${field.id} = '${entry}': ${String(error)}`);
            assert.equal(error.fieldId, field.id);
            assert.match(error.message, field.kind === "select" ? /^[^:]+: choose one of the options[.]$/ : /^[^:]+: enter a(?: whole)? (?:number|multiple of [0-9]+) from -?[$]?[0-9.,]+ to [$]?[0-9.,]+[.]$/);
            return true;
          });
        if (field.kind === "select") {
          refuses("no such option");
          continue;
        }
        const step = field.multipleOf ?? 0.01;
        for (const end of [field.min, field.max]) {
          const rows = compute(String(end));
          for (const r of rows) assert.ok(!/NaN|undefined|Infinity|null/.test(r.value), `${c.slug}.${field.id} = ${end}: ${r.label} = ${r.value}`);
        }
        for (const bad of ["", " ", "abc", "1,5", "1e3", "--1", String(field.min - step), String(field.max + step)]) refuses(bad);
        if (field.multipleOf !== undefined) refuses(String(field.min + field.multipleOf / 2));
      }
    }
  });

  it("read amounts the way people type them", () => {
    const typed = ["100000", "100,000", "$100,000", " $100,000.00 ", "+100000", "100000."];
    const shown = new Set(typed.map((grossIncome) => output("federal-income-tax-brackets", { grossIncome }, /Taxable income/)));
    assert.deepEqual([...shown], ["$83,900.00"]);
    assert.deepEqual(["4.5%", "-2.78", ".5", "", ".", "1,23,456"].map(parseEntry), [4.5, -2.78, 0.5, null, null, null]);
  });

  it("wire every input to the result", () => {
    // Inputs that matter only in some situations are tried from a situation where they do.
    const situations: Readonly<Record<string, Record<string, string>>> = {
      "federal-income-tax-brackets.itemizedDeduction": { deductionMode: "itemized" },
      "estimated-tax-safe-harbor.filingStatus": { priorYearAgi: "100000", priorYearTotalTax: "10000", estimatedCurrentYearTax: "50000" },
      "self-employment-fica-tax.filingStatus": { netBusinessProfit: "240000" },
      "self-employment-fica-tax.year": { netBusinessProfit: "240000" },
      "treasury-par-yield-curve.y30y": { tenor: "20" },
      "federal-student-loan-idr-payments.familySize": { plan: "ibr_new_10pct" },
      "federal-student-loan-idr-payments.region": { plan: "ibr_new_10pct" },
      "fafsa-student-aid-index.singleParent": { parentAgi: "60000", earned: "60000" },
      "fafsa-student-aid-index.region": { parentAgi: "57000", earned: "57000" },
    };
    for (const c of all) {
      for (const field of c.fields) {
        const base = { ...defaults(c), ...situations[`${c.slug}.${field.id}`] };
        assert.equal(Object.keys(base).length, c.fields.length, `${c.slug}: a situation names an unknown field`);
        const candidates =
          field.kind === "select"
            ? field.options.map((o) => o.value)
            : ["0", "1", "2", "3", "10", "30", "61", "70", "75", "100", "1000", "50000", "250000", "900000", "20000000", "1950", "1960", "1990", "2010", "2040"];
        const show = (values: Record<string, string>): string | null => {
          try {
            return JSON.stringify(c.compute(values));
          } catch {
            return null;
          }
        };
        const before = show(base);
        const changed = candidates.some((v) => {
          const after = show({ ...base, [field.id]: v });
          return after !== null && after !== before;
        });
        assert.ok(changed, `${c.slug}.${field.id} never changes the result`);
      }
    }
  });

  it("take exactly the range of entries that each page describes", () => {
    const field = (slug: string, id: string): FieldSpec => CALCULATORS[slug]!.fields.find((f) => f.id === id)!;
    const range = (slug: string, id: string): readonly [number, number] => {
      const f = field(slug, id);
      assert.ok(f.kind === "number", `${slug}.${id}`);
      return [f.min, f.max];
    };
    const options = (slug: string, id: string): readonly string[] => {
      const f = field(slug, id);
      assert.ok(f.kind === "select", `${slug}.${id}`);
      return f.options.map((o) => o.label);
    };
    const NAMES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    const said: ReadonlyArray<readonly [slug: string, sentence: string]> = [
      ["federal-poverty-guidelines", `the calculator accepts up to ${range("federal-poverty-guidelines", "size")[1]}`],
      ["series-i-savings-bond-rates", `in any amount from $${range("series-i-savings-bond-rates", "principalUsd").map((n) => n.toLocaleString("en-US")).join(" to $")}`],
      ["series-i-savings-bond-rates", `cannot be cashed in its first ${range("series-i-savings-bond-rates", "holdingMonths")[0]} months`],
      ["treasury-bill-auction-yields", `for ${options("treasury-bill-auction-yields", "daysToMaturity").map((l) => l.split("-")[0]).join(", ").replace(/, (?=[^,]*$)/, ", and ")} weeks`],
      ["treasury-bill-auction-yields", `The minimum purchase is $${range("treasury-bill-auction-yields", "parValueUsd")[0]}`],
      ["general-schedule-locality-pay", `The calculator lists ${NAMES[options("general-schedule-locality-pay", "locality").length]} of them`],
      ["military-bah-and-base-pay", `The calculator covers ${NAMES[options("military-bah-and-base-pay", "grade").length]} common pay grades`],
      ["medicare-part-a-b-d-costs", `Days 91 through ${range("medicare-part-a-b-d-costs", "days")[1]} use lifetime reserve days`],
      ["social-security-claiming-breakeven", `people born from ${range("social-security-claiming-breakeven", "birthYear")[0]} through 1954`],
      ["federal-income-tax-brackets", "leaves out the deductions for tips, overtime pay, and car loan interest"],
      ["payroll-withholding-tables", "The calculator takes each Form W-4 entry and the wages already paid this year"],
      ["required-minimum-distributions", "Owners born before 1951 started under earlier rules, so for them it shows an amount for every year"],
      ["fafsa-student-aid-index", "a farm the family lives on, a family business with no more than 100 full-time employees, or a family commercial fishing business"],
    ];
    for (const [slug, sentence] of said) {
      const page = ALL_UTILITY_PAGES.find((p) => p.slug === slug)!;
      assert.ok(surfacesOfPage(page).some(({ text }) => text.includes(sentence)), `${slug} does not say: ${sentence}`);
    }
  });

  it("match published examples through the form fields", () => {
    assert.equal(output("federal-income-tax-brackets", { filingStatus: "single", grossIncome: "100000", deductionMode: "standard" }, /federal (?:income )?tax/i), "$13,170.00");
    assert.match(output("general-schedule-locality-pay", { grade: "13", step: "5", locality: "washington_dc" }, /annual/i), /138,024/);
    assert.equal(output("cpi-u-purchasing-power", { amountUsd: "100", baseYear: "2000", targetYear: "2025" }, /equivalent|adjusted|purchasing/i), "$186.96");
  });

  it("bundle one calculator each, the same way every time", async () => {
    const root = process.cwd();
    const [a, again, other] = await Promise.all([
      buildCalculatorBundle(root, "va-home-loan-funding-fee", "T"),
      buildCalculatorBundle(root, "va-home-loan-funding-fee", "T"),
      buildCalculatorBundle(root, "net-investment-income-tax", "T"),
    ]);
    assert.deepEqual(a.assetHashes, again.assetHashes);
    assert.ok(a.jsBytes.includes("38 U.S.C.") && !other.jsBytes.includes("38 U.S.C."));
    await assert.rejects(() => buildCalculatorBundle(root, "not-a-calculator", "T"), /No calculator definition/);
    await assert.rejects(() => buildCalculatorBundle(root, "../x", "T"), /Invalid calculator slug/);
  });
});
