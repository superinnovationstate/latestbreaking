/**
 * Zero-Dependency Vanilla DOM Helpers for Sandboxed Calculators
 *
 * SECURITY INVARIANTS (SEC-01, SEC-05, T-02, T-61):
 *   - ZERO innerHTML / outerHTML / insertAdjacentHTML / document.write / eval
 *   - ZERO window.parent.postMessage or cross-frame access
 *   - Pure textContent & createElement DOM construction
 *   - WCAG 2.1 AA: visible borders, one marked field for each error, and one announcement after a pause
 */
import { InputError, type CalculatorDefinition, type FieldSpec } from "../definitions/definition.ts";

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, string>>,
  children?: readonly (Node | string)[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (children) {
    for (const c of children) {
      node.append(typeof c === "string" ? document.createTextNode(c) : c);
    }
  }
  return node;
}

/** Long enough that a screen reader hears one result after a pause in typing, not one for each key. */
const ANNOUNCE_AFTER_MS = 700;

function control(field: FieldSpec): HTMLInputElement | HTMLSelectElement {
  if (field.kind === "select") {
    const options = field.options.map((o) => el("option", o.value === field.defaultValue ? { value: o.value, selected: "" } : { value: o.value }, [o.label]));
    return el("select", { id: field.id, name: field.id, class: "lb-input" }, options);
  }
  // A text field, because a number field drops pasted commas and dollar signs and changes when scrolled.
  return el("input", {
    id: field.id,
    name: field.id,
    type: "text",
    inputmode: field.min < 0 ? "text" : field.multipleOf === undefined ? "decimal" : "numeric",
    autocomplete: "off",
    value: field.defaultValue,
    class: "lb-input",
  });
}

export function mountCalculator(def: CalculatorDefinition): void {
  const root = document.getElementById("calc-root");
  if (!root) return;

  const controls = new Map(def.fields.map((field) => [field.id, control(field)]));
  const grid = el(
    "div",
    { class: "lb-calc-grid" },
    def.fields.map((f) => el("div", { class: "lb-field" }, [el("label", { for: f.id, class: "lb-label" }, [f.label]), controls.get(f.id)!])),
  );
  const form = el("form", { class: "lb-calc-form", novalidate: "" }, [grid]);
  const error = el("p", { class: "lb-error", id: "calc-error", hidden: "" });
  const list = el("dl", { class: "lb-dl" });
  const results = el("section", { class: "lb-results", "aria-label": "Result" }, [list]);
  const status = el("p", { class: "lb-status", role: "status" });

  let announcement: ReturnType<typeof setTimeout> | undefined;
  const announce = (text: string): void => {
    clearTimeout(announcement);
    announcement = setTimeout(() => (status.textContent = text), ANNOUNCE_AFTER_MS);
  };

  /** Shows the result, or the one entry to fix. Returns what a screen reader should hear. */
  const render = (): string => {
    for (const c of controls.values()) {
      c.removeAttribute("aria-invalid");
      c.removeAttribute("aria-describedby");
    }
    try {
      const rows = def.compute(Object.fromEntries([...controls].map(([id, c]) => [id, c.value])));
      error.hidden = true;
      error.textContent = "";
      list.replaceChildren(
        ...rows.flatMap((row) => {
          const mark = row.highlight ? " lb-hi" : "";
          return [el("dt", { class: `lb-dt${mark}` }, [row.label]), el("dd", { class: `lb-dd${mark}` }, [row.value])];
        }),
      );
      return rows
        .filter((row) => row.highlight)
        .map((row) => `${row.label}: ${row.value}`)
        .join(". ");
    } catch (err) {
      // Clear the old figures: a stale result beside an error message would read as current.
      list.replaceChildren();
      const message = err instanceof RangeError || err instanceof InputError ? err.message : "This calculator could not finish. Reload the page to try again.";
      error.textContent = message;
      error.hidden = false;
      const field = err instanceof InputError ? controls.get(err.fieldId) : undefined;
      field?.setAttribute("aria-invalid", "true");
      field?.setAttribute("aria-describedby", error.id);
      return message;
    }
  };

  const update = (): void => announce(render());
  form.addEventListener("input", update);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    update();
  });

  root.replaceChildren(
    el("h2", { class: "lb-calc-title" }, [def.heading]),
    form,
    error,
    results,
    el("p", { class: "lb-cite" }, [`Statutory source: ${def.citation}`]),
    status,
  );
  render();
}
