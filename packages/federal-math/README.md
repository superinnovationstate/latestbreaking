# @latestbreaking/us-federal-math

U.S. federal formulas as pure TypeScript functions: income tax, payroll withholding, capital gains, Social Security, Medicare, Treasury bills, savings bonds, student loans, federal and military pay, VA ratings, and more. There are 30 modules and no dependencies.

Every constant carries its source: the agency, the document, where the figure stands in it, and the date it was compared.

```bash
npm install @latestbreaking/us-federal-math
```

```js
import { calculateFederalIncomeTax, STANDARD_DEDUCTION } from "@latestbreaking/us-federal-math";

const result = calculateFederalIncomeTax({
  year: 2026,
  filingStatus: "single",
  grossIncome: 100_000,
  deductionMode: "standard",
});

console.log(result.taxableIncome); // 83900
console.log(result.federalTax); // 13170
console.log(result.marginalRate); // 0.22
console.log(STANDARD_DEDUCTION[2026].source.agency); // IRS
```

## What to expect

- **Pure functions.** Nothing reads a file, the network or the clock, so the same input always gives the same answer. The package runs in Node.js 20 or later and in browsers, as ES modules with type declarations.
- **Errors, not guesses.** An input outside a rule's range throws a `RangeError`.
- **Rule years.** Annual rules cover the years in `RULE_YEARS`. Some figures for 2027 are not published yet. Functions with a year in their name, such as `calculateGsLocalityPay2026`, cover that year only.

## How it is tested

The repository checks each module against golden vectors: totals and examples that the agencies print themselves, and answers worked out by hand from the rule. It then changes every operator, rounding call and number in the library, one at a time. A change that no test notices fails the build unless its reason is recorded.

## Limits

This is general arithmetic based on published federal rules. It is not legal, tax or financial advice. It covers no state rules and not every special case. The project is independent. No U.S. government agency runs or endorses it.

## License

MIT
