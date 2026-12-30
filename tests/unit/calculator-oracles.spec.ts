/**
 * What every calculator shows, against answers that do not come from its own code.
 *
 * "Printed" answers are copied from an agency's own worked example or table. "By hand" answers were worked out
 * from the text of the rule, outside this repository, and the comment shows the steps. Each case goes through
 * the form fields and compares every row the reader sees, so a wrong field, label or formula fails here.
 * `node gates/mutants/run-mutants.ts --sweep` proves that no arithmetic in the library escapes these tests.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALCULATORS } from "../../packages/calculators/src/definitions/index.ts";

type Values = Readonly<Record<string, string | number>>;

/** Every row shown for these entries. Fields left out keep their default value. */
function rows(slug: string, entries: Values): Readonly<Record<string, string>> {
  const calculator = CALCULATORS[slug];
  assert.ok(calculator, slug);
  for (const id of Object.keys(entries)) assert.ok(calculator.fields.some((f) => f.id === id), `${slug} has no field '${id}'`);
  const values = Object.fromEntries(calculator.fields.map((f) => [f.id, String(entries[f.id] ?? f.defaultValue)]));
  return Object.fromEntries(calculator.compute(values).map((r) => [r.label, r.value]));
}

const shows = (slug: string, entries: Values, expected: Readonly<Record<string, string>>): void =>
  assert.deepEqual(rows(slug, entries), expected, `${slug} ${JSON.stringify(entries)}`);

/** One row, for cases that differ from a full case in one respect. */
const showsRow = (slug: string, entries: Values, label: RegExp, expected: string): void => {
  const found = Object.entries(rows(slug, entries)).filter(([l]) => label.test(l));
  assert.equal(found.length, 1, `${slug}: ${String(label)} names ${found.length} rows`);
  assert.equal(found[0]![1], expected, `${slug} ${JSON.stringify(entries)}`);
};
const refuses = (slug: string, entries: Values, message: RegExp): void =>
  void assert.throws(() => rows(slug, entries), message, `${slug} ${JSON.stringify(entries)}`);

describe("Calculators against independent answers: income and payroll taxes", () => {
  const TAX = "federal-income-tax-brackets";

  it("federal income tax", () => {
    // By hand from Rev. Proc. 2025-32: 100,000 - 16,100 = 83,900; 5,800 + 22% of 33,500 = 13,170.
    shows(TAX, { year: 2026, filingStatus: "single", grossIncome: 100_000 }, {
      "Standard or itemized deduction": "$16,100.00",
      "Deduction for seniors": "$0.00",
      "Taxable income": "$83,900.00",
      "Estimated federal income tax": "$13,170.00",
      "Marginal tax bracket": "22%",
      "Effective federal tax rate": "13.17%",
      "After-federal-tax income": "$86,830.00",
    });
    shows(TAX, { year: 2026, filingStatus: "single", grossIncome: 16_100 }, {
      "Standard or itemized deduction": "$16,100.00",
      "Deduction for seniors": "$0.00",
      "Taxable income": "$0.00",
      "Estimated federal income tax": "$0.00",
      "Marginal tax bracket": "0%",
      "Effective federal tax rate": "0.00%",
      "After-federal-tax income": "$16,100.00",
    });
    // The top of a bracket still belongs to it.
    showsRow(TAX, { year: 2026, filingStatus: "single", grossIncome: 66_500 }, /bracket/, "12%");
    showsRow(TAX, { year: 2026, filingStatus: "single", grossIncome: 0 }, /Effective/, "0.00%");
    showsRow(TAX, { grossIncome: "$100,000", deductionMode: "itemized", itemizedDeduction: "31,000" }, /itemized/, "$31,000.00");
  });

  it("the deduction for seniors (26 U.S.C. 151(d)(5)(C)): amount, stacking, phase-out, filing status and years", () => {
    const seniors = (entries: Values): string => rows(TAX, { year: 2026, ...entries })["Deduction for seniors"]!;
    const single = (grossIncome: number, over: Values = {}): string => seniors({ filingStatus: "single", seniors: 1, grossIncome, ...over });
    const joint = (grossIncome: number, people: 1 | 2): string => seniors({ filingStatus: "married_filing_jointly", seniors: people, grossIncome });

    // $6,000 up to $75,000, less 6% of the rest, and nothing from $175,000.
    assert.deepEqual([75_000, 75_100, 100_000, 174_900, 175_000, 200_000].map((g) => single(g)), ["$6,000.00", "$5,994.00", "$4,500.00", "$6.00", "$0.00", "$0.00"]);
    assert.equal(seniors({ filingStatus: "head_of_household", seniors: 1, grossIncome: 100_000 }), "$4,500.00");
    // Printed by the IRS: $12,000 when both spouses qualify. Each $6,000 shrinks by 6% of income over $150,000.
    assert.deepEqual([150_000, 180_000, 250_000].map((g) => joint(g, 2)), ["$12,000.00", "$8,400.00", "$0.00"]);
    assert.deepEqual([150_000, 180_000, 249_900].map((g) => joint(g, 1)), ["$6,000.00", "$4,200.00", "$6.00"]);
    // A married person who files separately cannot take it, but keeps the larger standard deduction.
    const separate = rows(TAX, { year: 2026, filingStatus: "married_filing_separately", seniors: 1, grossIncome: 60_000 });
    assert.deepEqual([separate["Deduction for seniors"], separate["Standard or itemized deduction"]], ["$0.00", "$17,750.00"]);
    // It belongs to age, not blindness; it comes on top of itemized deductions; and 2027 is inside 2025-2028.
    assert.equal(single(60_000, { seniors: 0, blind: 1 }), "$0.00");
    assert.equal(single(60_000, { deductionMode: "itemized", itemizedDeduction: 20_000 }), "$6,000.00");
    assert.equal(single(60_000, { year: 2027 }), "$6,000.00");
    refuses(TAX, { filingStatus: "single", seniors: 2 }, /Only a joint return/);
    refuses(TAX, { filingStatus: "head_of_household", blind: 2 }, /Only a joint return/);
  });

  it("federal income tax for people aged 65 or older, or blind", () => {
    const tax = (entries: Values): readonly string[] => {
      const r = rows(TAX, entries);
      return [r["Taxable income"]!, r["Estimated federal income tax"]!, r["Marginal tax bracket"]!];
    };
    // 70,000 - 18,150 - 6,000 = 45,850; 1,240 + 12% of 33,450.
    assert.deepEqual(tax({ year: 2026, filingStatus: "single", seniors: 1, grossIncome: 70_000 }), ["$45,850.00", "$5,254.00", "12%"]);
    // 180,000 - 35,500 - 8,400 = 136,100; 11,600 + 22% of 35,300.
    assert.deepEqual(tax({ year: 2026, filingStatus: "married_filing_jointly", seniors: 2, grossIncome: 180_000 }), ["$136,100.00", "$19,366.00", "22%"]);
    // 260,000 - 36,600 = 223,400; 37,098 + 24% of 5,150.
    assert.deepEqual(tax({ year: 2027, filingStatus: "married_filing_jointly", seniors: 2, grossIncome: 260_000 }), ["$223,400.00", "$38,334.00", "24%"]);
    // 90,000 - 27,025 = 62,975; 1,825 + 12% of 44,725.
    assert.deepEqual(tax({ year: 2027, filingStatus: "head_of_household", blind: 1, grossIncome: 90_000 }), ["$62,975.00", "$7,192.00", "12%"]);
    // 80,000 - 20,000 - 5,700 = 54,300; 5,987 + 22% of 2,275.
    assert.deepEqual(tax({ year: 2027, filingStatus: "single", seniors: 1, deductionMode: "itemized", itemizedDeduction: 20_000, grossIncome: 80_000 }), ["$54,300.00", "$6,487.50", "22%"]);
    // Age and blindness each add an amount: 16,100 + 2 x 2,050.
    showsRow(TAX, { year: 2026, filingStatus: "single", seniors: 1, blind: 1 }, /itemized/, "$20,200.00");
  });

  it("payroll withholding, from the annual schedules printed in the 2027 Publication 15-T", () => {
    const PAY = "payroll-withholding-tables";
    // Worksheet 1A: 3,700 x 26 - 8,600 = 87,600; 5,987 + 22% of (87,600 - 60,025) = 12,053.50; / 26.
    shows(PAY, { grossPayPerPeriod: 4_000, preTaxDeductionsPerPeriod: 300 }, {
      "Federal income tax withheld": "$463.60",
      "Social Security (OASDI 6.2%)": "$248.00",
      "Medicare (1.45%)": "$58.00",
      "Additional Medicare Tax (0.9%)": "$0.00",
      "Total federal taxes withheld": "$769.60",
      "Estimated net paycheck (before state)": "$2,930.40",
    });
    const withheld = (entries: Values): string => rows(PAY, { preTaxDeductionsPerPeriod: 0, ...entries })["Federal income tax withheld"]!;
    const usual = { grossPayPerPeriod: 4_000, preTaxDeductionsPerPeriod: 300 };
    assert.equal(withheld({ ...usual, step3: 2_300, step4c: 25 }), "$400.13");
    assert.equal(withheld({ ...usual, step4a: 5_200, step4b: 2_600 }), "$485.60");
    assert.equal(withheld({ ...usual, step3: 20_000 }), "$0.00");
    assert.equal(withheld({ ...usual, step3: 20_000, step4c: 25 }), "$25.00");
    // The Step 2 checkbox schedules, whose edges are printed rounded to the dollar.
    assert.equal(withheld({ ...usual, step2: "yes" }), "$664.44");
    assert.equal(withheld({ payFrequency: "monthly", grossPayPerPeriod: 12_000, w4Status: "married_filing_jointly", step2: "yes" }), "$1,911.25");
    assert.equal(withheld({ payFrequency: "semimonthly", grossPayPerPeriod: 2_700, w4Status: "head_of_household", step2: "yes" }), "$327.05");
    assert.equal(withheld({ payFrequency: "monthly", grossPayPerPeriod: 7_500, preTaxDeductionsPerPeriod: 500, w4Status: "married_filing_jointly" }), "$465.33");
    assert.equal(withheld({ payFrequency: "weekly", grossPayPerPeriod: 1_500, w4Status: "head_of_household" }), "$115.46");
    assert.equal(withheld({ payFrequency: "semimonthly", grossPayPerPeriod: 6_000 }), "$955.63");
    assert.equal(withheld({ payFrequency: "weekly", grossPayPerPeriod: 300 }), "$0.00");
    // Social Security stops at $192,300; the extra 0.9% starts at $200,000: 2,300 and 5,000 are left of this check.
    // Income tax: 15,000 x 12 - 8,600 = 171,400; 18,549 + 24% of 54,275 = 31,575; / 12.
    shows(PAY, { payFrequency: "monthly", grossPayPerPeriod: 15_000, preTaxDeductionsPerPeriod: 0, ytd: 190_000 }, {
      "Federal income tax withheld": "$2,631.25",
      "Social Security (OASDI 6.2%)": "$142.60",
      "Medicare (1.45%)": "$217.50",
      "Additional Medicare Tax (0.9%)": "$45.00",
      "Total federal taxes withheld": "$3,036.35",
      "Estimated net paycheck (before state)": "$11,963.65",
    });
    showsRow(PAY, { payFrequency: "monthly", grossPayPerPeriod: 15_000, ytd: 250_000 }, /Additional/, "$135.00");
    showsRow(PAY, { payFrequency: "monthly", grossPayPerPeriod: 15_000, ytd: 192_300 }, /Social Security/, "$0.00");
    showsRow(PAY, { grossPayPerPeriod: 100, preTaxDeductionsPerPeriod: 300 }, /net paycheck/, "$0.00");
    // 4(a) income is taxed even when nothing is left of the pay: 50,000 - 16,600 = 33,400; 1,280 + 12% of 20,600; / 12.
    assert.equal(withheld({ payFrequency: "monthly", grossPayPerPeriod: 0, preTaxDeductionsPerPeriod: 100, step4a: 50_000 }), "$312.67");
    assert.equal(withheld({ payFrequency: "monthly", grossPayPerPeriod: 300 }), "$0.00");
  });

  it("long-term capital gains stack on top of other income", () => {
    const GAINS = "long-term-capital-gains-tax";
    const gains = (at0: string, at15: string, at20: string, tax: string, rate: string) => ({
      "Gains taxed at 0%": at0,
      "Gains taxed at 15%": at15,
      "Gains taxed at 20%": at20,
      "Total federal LTCG tax": tax,
      "Effective LTCG tax rate": rate,
    });
    // 49,450 - 40,000 = 9,450 at 0%; the other 10,550 at 15%.
    shows(GAINS, { year: 2026, taxableOrdinaryIncome: 40_000, longTermCapitalGains: 20_000 }, gains("$9,450.00", "$10,550.00", "$0.00", "$1,582.50", "7.91%"));
    // 545,500 - 500,000 = 45,500 at 15%; the other 54,500 at 20%.
    shows(GAINS, { year: 2026, taxableOrdinaryIncome: 500_000, longTermCapitalGains: 100_000 }, gains("$0.00", "$45,500.00", "$54,500.00", "$17,725.00", "17.73%"));
    shows(GAINS, { year: 2026, taxableOrdinaryIncome: 600_000, longTermCapitalGains: 1_000 }, gains("$0.00", "$0.00", "$1,000.00", "$200.00", "20.00%"));
    // One sale crosses all three rates: 1,000 at 0%, 496,050 at 15% and 2,950 at 20%.
    shows(GAINS, { year: 2026, taxableOrdinaryIncome: 48_450, longTermCapitalGains: 500_000 }, gains("$1,000.00", "$496,050.00", "$2,950.00", "$74,997.50", "15.00%"));
    shows(GAINS, { longTermCapitalGains: 0 }, gains("$0.00", "$0.00", "$0.00", "$0.00", "0.00%"));
    shows(GAINS, { taxableOrdinaryIncome: 100_000, longTermCapitalGains: 1 }, gains("$0.00", "$1.00", "$0.00", "$0.15", "15.00%"));
  });

  it("net investment income tax: the smaller of the income and the excess", () => {
    const NIIT = "net-investment-income-tax";
    shows(NIIT, { modifiedAgi: 290_000, netInvestmentIncome: 60_000 }, {
      "Statutory MAGI threshold (unindexed)": "$250,000.00",
      "MAGI excess over threshold": "$40,000.00",
      "NIIT taxable base (lesser of NII or excess)": "$40,000.00",
      "3.8% Net Investment Income Tax": "$1,520.00",
    });
    // Printed by the IRS: single, $180,000 of wages and $90,000 of investment income: 3.8% of $70,000.
    showsRow(NIIT, { filingStatus: "single", modifiedAgi: 270_000, netInvestmentIncome: 90_000 }, /3.8%/, "$2,660.00");
    showsRow(NIIT, { filingStatus: "head_of_household", modifiedAgi: 300_000, netInvestmentIncome: 10_000 }, /3.8%/, "$380.00");
    showsRow(NIIT, { filingStatus: "married_filing_separately", modifiedAgi: 126_000, netInvestmentIncome: 10_000 }, /3.8%/, "$38.00");
    showsRow(NIIT, { filingStatus: "single", modifiedAgi: 199_000, netInvestmentIncome: 10_000 }, /3.8%/, "$0.00");
  });

  it("self-employment tax: Schedule SE", () => {
    const SE = "self-employment-fica-tax";
    const se = (earnings: string, ss: string, medicare: string, additional: string, total: string, half: string) => ({
      "Taxable SE earnings (92.35%)": earnings,
      "Social Security SE tax (12.4%)": ss,
      "Medicare SE tax (2.9%)": medicare,
      "Additional Medicare tax (0.9%)": additional,
      "Total self-employment tax": total,
      "Above-the-line 50% SE deduction": half,
    });
    shows(SE, { year: 2026, netBusinessProfit: 100_000 }, se("$92,350.00", "$11,451.40", "$2,678.15", "$0.00", "$14,129.55", "$7,064.78"));
    // 192,300 - 120,000 = 72,300 is left for Social Security; 120,000 + 138,525 is 8,525 over 250,000.
    shows(SE, { year: 2027, filingStatus: "married_filing_jointly", netBusinessProfit: 150_000, w2SocialSecurityWages: 120_000 }, se("$138,525.00", "$8,965.20", "$4,017.23", "$76.73", "$13,059.15", "$6,491.21"));
    shows(SE, { year: 2026, filingStatus: "married_filing_separately", netBusinessProfit: 300_000 }, se("$277,050.00", "$22,878.00", "$8,034.45", "$1,368.45", "$32,280.90", "$15,456.23"));
    // Wages already past both limits leave only Medicare tax on the business income.
    shows(SE, { year: 2026, filingStatus: "married_filing_jointly", netBusinessProfit: 100_000, w2SocialSecurityWages: 260_000 }, se("$92,350.00", "$0.00", "$2,678.15", "$831.15", "$3,509.30", "$1,339.08"));
    // No tax under $400 of earnings: 433 x 92.35% = 399.88, and 434 x 92.35% = 400.80.
    shows(SE, { netBusinessProfit: 433 }, se("$399.88", "$0.00", "$0.00", "$0.00", "$0.00", "$0.00"));
    showsRow(SE, { netBusinessProfit: 434 }, /Total/, "$61.32");
    // Head of household has the same $200,000 limit as single: 277,050 is 77,050 over.
    showsRow(SE, { year: 2026, filingStatus: "head_of_household", netBusinessProfit: 300_000 }, /Additional/, "$693.45");
  });

  it("child tax credit and earned income credit", () => {
    const KIDS = "child-tax-credit-and-eitc";
    const CTC = /^Child Tax Credit/;
    const EITC = /^Earned Income Tax Credit/;
    // 2 x 2,200; 2 x 1,700 is less than 15% of 42,500; 7,316 - 21.06% of (45,000 - 23,890) = 2,870.23.
    shows(KIDS, { year: 2026, earnedIncome: 45_000, magi: 45_000 }, {
      "Child Tax Credit and credit for other dependents": "$4,400.00",
      "Max refundable ACTC": "$3,400.00",
      "Earned Income Tax Credit (EITC)": "$2,870.23",
      "Combined CTC + EITC credits": "$7,270.23",
    });
    // 15% of (12,000 - 2,500) = 1,425 is refundable, and 45% of 12,000 = 5,400 is the EITC for three children.
    shows(KIDS, { year: 2026, qualifyingChildrenUnder17: 3, earnedIncome: 12_000, magi: 12_000 }, {
      "Child Tax Credit and credit for other dependents": "$6,600.00",
      "Max refundable ACTC": "$1,425.00",
      "Earned Income Tax Credit (EITC)": "$5,400.00",
      "Combined CTC + EITC credits": "$12,000.00",
    });
    // $50 for each $1,000 or part of it above $400,000 (joint) or $200,000.
    const joint = { year: 2026, filingStatus: "married_filing_jointly", earnedIncome: 410_500 };
    showsRow(KIDS, { ...joint, magi: 410_500, otherDependents: 1 }, CTC, "$4,350.00");
    showsRow(KIDS, { ...joint, magi: 400_000 }, CTC, "$4,400.00");
    showsRow(KIDS, { year: 2026, filingStatus: "single", magi: 200_001 }, CTC, "$4,350.00");
    showsRow(KIDS, { year: 2026, filingStatus: "single", magi: 900_000 }, CTC, "$0.00");
    // The refundable part cannot exceed what is left of the credit: 2,200 - 41 x 50 = 150.
    showsRow(KIDS, { year: 2026, filingStatus: "single", qualifyingChildrenUnder17: 1, magi: 240_500, earnedIncome: 240_500 }, /refundable/, "$150.00");
    showsRow(KIDS, { year: 2026, earnedIncome: 2_000, magi: 2_000 }, /refundable/, "$0.00");
    showsRow(KIDS, { year: 2027, earnedIncome: 45_000 }, /refundable/, "$3,600.00");
    showsRow(KIDS, { year: 2026, qualifyingChildrenUnder17: 4, earnedIncome: 20_000, magi: 20_000 }, EITC, "$8,231.00");
    // The larger of earned income and AGI drives the EITC phaseout: 7,316 - 21.06% of (30,000 - 23,890).
    showsRow(KIDS, { year: 2026, earnedIncome: 20_000, magi: 30_000 }, EITC, "$6,029.23");
    showsRow(KIDS, { year: 2026, earnedIncome: 30_000, magi: 20_000 }, EITC, "$6,029.23");
    showsRow(KIDS, { year: 2026, filingStatus: "married_filing_jointly", qualifyingChildrenUnder17: 1, earnedIncome: 40_000, magi: 40_000 }, EITC, "$3,014.37");
    showsRow(KIDS, { year: 2027, filingStatus: "single", qualifyingChildrenUnder17: 0, earnedIncome: 15_000, magi: 15_000 }, EITC, "$395.07");
    showsRow(KIDS, { year: 2026, filingStatus: "married_filing_separately" }, EITC, "$0.00");
    showsRow(KIDS, { year: 2026, earnedIncome: 100_000, magi: 100_000 }, EITC, "$0.00");
    // Investment income: up to $12,200 for 2026.
    showsRow(KIDS, { year: 2026, investmentIncome: 12_200 }, EITC, "$2,870.23");
    showsRow(KIDS, { year: 2026, investmentIncome: 12_201 }, EITC, "$0.00");
  });

  it("estimated tax: 26 U.S.C. 6654(d) and (e)", () => {
    const EST = "estimated-tax-safe-harbor";
    shows(EST, {}, {
      "Prior-year safe harbor rule": "110% ($33,000.00)",
      "90% current-year rule": "$36,000.00",
      "Required annual payment": "$33,000.00",
      "Remaining estimated tax needed": "$8,000.00",
      "Equal quarterly installment (4 payments)": "$2,000.00",
    });
    const rule = (filingStatus: string, priorYearAgi: number): string => rows(EST, { filingStatus, priorYearAgi })["Prior-year safe harbor rule"]!;
    assert.deepEqual([rule("single", 150_000), rule("single", 150_001)], ["100% ($30,000.00)", "110% ($33,000.00)"]);
    assert.deepEqual([rule("married_filing_separately", 75_000), rule("married_filing_separately", 75_001)], ["100% ($30,000.00)", "110% ($33,000.00)"]);
    // Under $1,000 owed: nothing to pay. At $1,000 the rule applies again.
    shows(EST, { estimatedCurrentYearTax: 10_999, expectedCurrentYearWithholding: 10_000 }, {
      "Prior-year safe harbor rule": "110% ($33,000.00)",
      "90% current-year rule": "$9,899.10",
      "Required annual payment": "$0.00",
      "Remaining estimated tax needed": "$0.00",
      "Equal quarterly installment (4 payments)": "$0.00",
    });
    showsRow(EST, { estimatedCurrentYearTax: 11_000, expectedCurrentYearWithholding: 10_000 }, /Required/, "$9,900.00");
    showsRow(EST, { estimatedCurrentYearTax: 11_000, expectedCurrentYearWithholding: 10_000 }, /Remaining/, "$0.00");
    showsRow(EST, { estimatedCurrentYearTax: 10_000, expectedCurrentYearWithholding: 20_000 }, /Required/, "$0.00");
  });

  it("standard mileage: two sets of rates in 2026", () => {
    // 5,000 x 72.5c + 5,000 x 76c; 250 x 20.5c + 250 x 23.5c; 250 x 14c.
    shows("standard-mileage-deduction-rates", {}, {
      "Business deduction": "$7,425.00",
      "Medical or moving deduction": "$110.00",
      "Charitable deduction": "$35.00",
      "Total mileage deduction": "$7,570.00",
    });
    showsRow("standard-mileage-deduction-rates", { medicalH1: 100, medicalH2: 0 }, /Medical/, "$20.50");
  });

  it("estate and gift tax", () => {
    const ESTATE = "estate-and-gift-tax-exemption";
    // 18,000,000 + 500,000 + (50,000 - 20,000) - (15,480,000 + 1,000,000) = 2,050,000.
    shows(ESTATE, { year: 2027, grossEstate: 18_000_000, priorTaxableGifts: 500_000, dsue: 1_000_000, currentGift: 50_000 }, {
      "Available lifetime exclusion": "$16,480,000.00",
      "Taxable portion of current gift": "$30,000.00",
      "Excess over exclusion": "$2,050,000.00",
      "Estimated federal estate tax (40%)": "$820,000.00",
    });
    showsRow(ESTATE, { year: 2026, grossEstate: 15_000_001, currentGift: 19_000 }, /Excess/, "$1.00");
    showsRow(ESTATE, { grossEstate: 1_000 }, /estate tax/, "$0.00");
  });
});

describe("Calculators against independent answers: retirement, benefits and health", () => {
  it("required minimum distributions, from the printed Uniform Lifetime Table", () => {
    const RMD = "required-minimum-distributions";
    shows(RMD, { priorYearEndBalance: 530_000, birthYear: 1954, distributionYear: 2027 }, {
      "Age reached that year": "73",
      "Age at which distributions start": "73",
      "Distribution required that year?": "Yes",
      "Uniform Lifetime Table period": "26.5 years",
      "Required Minimum Distribution": "$20,000.00",
      "Share of the balance": "3.77%",
    });
    shows(RMD, { priorYearEndBalance: 500_000, birthYear: 1961, distributionYear: 2035 }, {
      "Age reached that year": "74",
      "Age at which distributions start": "75",
      "Distribution required that year?": "No",
      "Uniform Lifetime Table period": "None",
      "Required Minimum Distribution": "$0.00",
      "Share of the balance": "0.00%",
    });
    const rmd = (birthYear: number, distributionYear: number): readonly string[] => {
      const r = rows(RMD, { priorYearEndBalance: 500_000, birthYear, distributionYear });
      return [r["Age at which distributions start"]!, r["Required Minimum Distribution"]!];
    };
    assert.deepEqual(rmd(1961, 2036), ["75", "$20,325.20"]); // 24.6 at 75
    assert.deepEqual([rmd(1959, 2032)[0], rmd(1960, 2033)[0]], ["73", "75"]);
    assert.deepEqual([rmd(1951, 2026)[0], rmd(1950, 2026)[0]], ["73", "Already started"]);
    assert.deepEqual(rmd(1940, 2027), ["Already started", "$34,722.22"]); // 14.4 at 87
    // The table ends at "120 and over", with 2.0.
    assert.deepEqual([rmd(1907, 2027)[1], rmd(1907, 2030)[1]], ["$250,000.00", "$250,000.00"]);
    refuses(RMD, { birthYear: 1954, distributionYear: 2025 }, /from 2026 to/);
  });

  it("retirement and HSA contribution limits", () => {
    const LIMITS = "retirement-401k-ira-hsa-limits";
    const PLAN = "401(k) / 403(b) / 457(b) limit (incl. catch-up)";
    const IRA = "Traditional IRA annual limit";
    const ROTH = "Direct Roth IRA limit (after MAGI phaseout)";
    const HSA = "HSA annual limit (incl. 55+ catch-up)";
    const limits = (plan: string, ira: string, roth: string, hsa: string, all: string) =>
      ({ [PLAN]: plan, [IRA]: ira, [ROTH]: roth, [HSA]: hsa, "Combined maximum tax-advantaged space": all });
    shows(LIMITS, { year: 2027, ageAtYearEnd: 61, modifiedAgi: 140_000 }, limits("$37,250.00", "$8,600.00", "$8,600.00", "$5,500.00", "$51,350.00"));
    // 7,500 x (173,000 - 159,000) / 15,000 = 7,000.
    shows(LIMITS, { year: 2027, ageAtYearEnd: 40, modifiedAgi: 159_000, hsaCoverage: "family" }, limits("$25,500.00", "$7,500.00", "$7,000.00", "$9,000.00", "$42,000.00"));
    shows(LIMITS, { year: 2026, ageAtYearEnd: 55, hsaCoverage: "none" }, limits("$32,500.00", "$8,600.00", "$8,600.00", "$0.00", "$41,100.00"));
    const byAge = (label: string, ages: readonly number[]): readonly string[] => ages.map((ageAtYearEnd) => rows(LIMITS, { ageAtYearEnd })[label]!);
    assert.deepEqual(byAge(PLAN, [49, 50, 59, 60, 63, 64]), ["$25,500.00", "$34,000.00", "$34,000.00", "$37,250.00", "$37,250.00", "$34,000.00"]);
    assert.deepEqual(byAge(IRA, [49, 50]), ["$7,500.00", "$8,600.00"]);
    assert.deepEqual(byAge(HSA, [54, 55]), ["$4,500.00", "$5,500.00"]);
    // Publication 590-A: round up to $10, and never below $200 inside the range.
    const roth = (filingStatus: string, ...incomes: readonly number[]): readonly string[] =>
      incomes.map((modifiedAgi) => rows(LIMITS, { ageAtYearEnd: 40, modifiedAgi, filingStatus })[ROTH]!);
    assert.deepEqual(roth("single", 158_000, 160_010, 172_900, 173_000), ["$7,500.00", "$6,500.00", "$200.00", "$0.00"]);
    assert.deepEqual(roth("married_filing_separately", 0, 5_000, 10_000), ["$7,500.00", "$3,750.00", "$0.00"]);
  });

  it("Social Security benefit formula", () => {
    const PIA = "social-security-pia-bend-points";
    const pia = (tier1: string, tier2: string, tier3: string, total: string, rate: string) => ({
      "90% of first $1,340": tier1,
      "32% of $1,340 to $8,077": tier2,
      "15% above $8,077": tier3,
      "Monthly PIA at Full Retirement Age": total,
      "AIME replacement rate": rate,
    });
    shows(PIA, { year: 2027, aimeUsd: 6_000 }, pia("$1,206.00", "$1,491.20", "$0.00", "$2,697.20", "44.95%"));
    // 1,206 + 32% of 6,737 + 15% of 1,923 = 3,650.29, then down to a dime.
    shows(PIA, { year: 2027, aimeUsd: 10_000 }, pia("$1,206.00", "$2,155.84", "$288.45", "$3,650.20", "36.50%"));
    shows(PIA, { year: 2027, aimeUsd: 1_000.9 }, pia("$900.00", "$0.00", "$0.00", "$900.00", "90.00%"));
    shows(PIA, { year: 2027, aimeUsd: 1 }, pia("$0.90", "$0.00", "$0.00", "$0.90", "90.00%"));
    shows(PIA, { year: 2027, aimeUsd: 0 }, pia("$0.00", "$0.00", "$0.00", "$0.00", "0.00%"));
  });

  it("Social Security claiming ages", () => {
    const CLAIM = "social-security-claiming-breakeven";
    const FULL = "Full Retirement Age (FRA)";
    const claim = (full: string, early: string, late: string, even: string, earlyTotal: string, lateTotal: string) => ({
      [FULL]: full,
      "Earlier claim monthly benefit": early,
      "Later claim monthly benefit": late,
      "Cumulative breakeven age": even,
      "Cumulative total by age 85 (earlier)": earlyTotal,
      "Cumulative total by age 85 (later)": lateTotal,
    });
    // 20 CFR 404.410 and 404.313: 5/9% for 36 months, 5/12% beyond, 2/3% a month of delay. Dime, then dollar.
    shows(CLAIM, { birthYear: 1965, piaAtFraMonthlyUsd: 3_000 }, claim("67", "$2,100.00 (70.0% of PIA)", "$3,720.00 (124.0% of PIA)", "Age 80.4", "$579,600.00", "$669,600.00"));
    const at = (birthYear: number, earlyAge: number, lateAge: number): Values =>
      ({ birthYear, piaAtFraMonthlyUsd: "2,345.60", earlyAge: earlyAge * 12, lateAge: lateAge * 12 });
    shows(CLAIM, at(1957, 62, 70), claim("66 and 6 months", "$1,700.00 (72.5% of PIA)", "$3,002.00 (128.0% of PIA)", "Age 80.5", "$469,200.00", "$540,360.00"));
    shows(CLAIM, at(1965, 63, 67), claim("67", "$1,759.00 (75.0% of PIA)", "$2,345.00 (100.0% of PIA)", "Age 79.1", "$464,376.00", "$506,520.00"));
    shows(CLAIM, at(1950, 64, 69), claim("66", "$2,032.00 (86.7% of PIA)", "$2,908.00 (124.0% of PIA)", "Age 80.7", "$512,064.00", "$558,336.00"));
    shows(CLAIM, at(1959, 62, 67), claim("66 and 10 months", "$1,661.00 (70.8% of PIA)", "$2,376.00 (101.3% of PIA)", "Age 78.7", "$458,436.00", "$513,216.00"));
    // The printed table in 20 CFR 404.409(a).
    assert.deepEqual(
      [1943, 1954, 1955, 1956, 1957, 1958, 1959, 1960, 2005].map((birthYear) => rows(CLAIM, { birthYear })[FULL]),
      ["66", "66", "66 and 2 months", "66 and 4 months", "66 and 6 months", "66 and 8 months", "66 and 10 months", "67", "67"],
    );
    refuses(CLAIM, at(1965, 67, 67), /later claiming age that is after/);
  });

  it("Social Security cost-of-living adjustment", () => {
    const COLA = "social-security-cola-adjustments";
    const cola = (pct: string, amount: string, monthly: string, annual: string) => ({
      "Statutory COLA percentage": pct,
      "New monthly PIA (floored to $0.10)": amount,
      "Monthly increase": monthly,
      "Annual increase": annual,
    });
    // Printed by SSA for 2027: 317.265 to 328.746 is 3.6 percent.
    shows(COLA, {}, cola("3.6%", "$2,072.00", "$72.00", "$864.00"));
    shows(COLA, { currentMonthlyBenefitUsd: 1_234.5 }, cola("3.6%", "$1,278.90", "$44.40", "$532.80"));
    shows(COLA, { baseQ3: 215.495, currQ3: 211.001 }, cola("0.0%", "$2,000.00", "$0.00", "$0.00"));
    // The nearest tenth, halves up: 2.55 percent is 2.6.
    showsRow(COLA, { baseQ3: 100, currQ3: 102.55 }, /percentage/, "2.6%");
  });

  it("Social Security earnings test", () => {
    const TEST = "social-security-earnings-test";
    const test = (rule: string, excess: string, withheld: string, paid: string) => ({
      "Statutory rule": rule,
      "Excess earned income": excess,
      "Annual benefits withheld": withheld,
      "Net annual benefits paid": paid,
    });
    shows(TEST, { year: 2027 }, test("$1 withheld per $2 above $25,560", "$14,440.00", "$7,220.00", "$16,780.00"));
    shows(TEST, { year: 2027, fraStatus: "reaches_fra_this_year", earned: 70_923 }, test("$1 withheld per $3 above $67,920", "$3,003.00", "$1,001.00", "$22,999.00"));
    shows(TEST, { year: 2026, earned: 200_000 }, test("$1 withheld per $2 above $24,480", "$175,520.00", "$24,000.00", "$0.00"));
    shows(TEST, { year: 2027, earned: 25_563 }, test("$1 withheld per $2 above $25,560", "$3.00", "$1.00", "$23,999.00"));
    shows(TEST, { year: 2027, earned: 20_000 }, test("$1 withheld per $2 above $25,560", "$0.00", "$0.00", "$24,000.00"));
    shows(TEST, { fraStatus: "at_or_above_fra", earned: 200_000 }, test("No earnings limit at or after Full Retirement Age", "$0.00", "$0.00", "$24,000.00"));
  });

  it("taxable Social Security benefits", () => {
    const TAXED = "social-security-taxable-benefits";
    // 50,000 + 18,000 = 68,000: half of 12,000, plus 85% of 24,000.
    shows(TAXED, {}, {
      "Provisional (combined) income": "$68,000.00",
      "IRC § 86 base / 85% thresholds": "$32,000.00 / $44,000.00",
      "Taxable Social Security benefits": "$26,400.00",
      "Share of benefits taxed": "73.33%",
    });
    const taxable = (filingStatus: string, ssBenefits: number, otherAgi: number, exemptInt = 0): string =>
      rows(TAXED, { filingStatus, ssBenefits, otherAgi, exemptInt })["Taxable Social Security benefits"]!;
    // The first four are printed in Publication 915.
    assert.equal(taxable("single_or_hoh", 5_980, 28_990), "$2,990.00");
    assert.equal(taxable("married_filing_jointly", 5_600, 28_750), "$0.00");
    assert.equal(taxable("married_filing_jointly", 10_000, 40_500), "$6,275.00");
    assert.equal(taxable("married_filing_separately_lived_together", 4_000, 8_000), "$3,400.00");
    assert.equal(taxable("single_or_hoh", 11_000, 25_500), "$3,000.00");
    // 32,000 + 1,000 + 5,500 = 38,500: half of 9,000, plus 85% of 4,500.
    assert.equal(taxable("single_or_hoh", 11_000, 32_000, 1_000), "$8,325.00");
    showsRow(TAXED, { ssBenefits: 0 }, /Share/, "0.00%");
    showsRow(TAXED, { filingStatus: "married_filing_separately_lived_together" }, /thresholds/, "$0.00 / $0.00");
  });

  it("Medicare costs and income-related premiums", () => {
    const COSTS = "medicare-part-a-b-d-costs";
    // 1,776 + 30 x 444 + 10 x 888; 12 x 209.40 + 292 + 20% of 2,708; the 2,400 cap; and 12 x 35.50.
    shows(COSTS, { year: 2027, days: 100, partB: 3_000, partD: 6_000, partDPremium: 35.5 }, {
      "Part A inpatient OOP": "$23,976.00",
      "Part B annual premium + OOP": "$3,346.40",
      "Part D drug costs (capped at $2,400)": "$2,400.00",
      "Total estimated annual Medicare cost": "$30,148.40",
    });
    // 1,736, then 434 a day from day 61 and 868 a day from day 91.
    assert.deepEqual(
      [0, 1, 60, 61, 90, 91, 150].map((days) => rows(COSTS, { year: 2026, days })["Part A inpatient OOP"]),
      ["$0.00", "$1,736.00", "$1,736.00", "$2,170.00", "$14,756.00", "$15,624.00", "$66,836.00"],
    );
    showsRow(COSTS, { year: 2027, partB: 200 }, /Part B/, "$2,712.80");
    showsRow(COSTS, { year: 2027, partD: 100 }, /Part D/, "$100.00");

    const IRMAA = "medicare-part-b-irmaa-brackets";
    const CLIFF = "Next IRMAA cliff MAGI";
    shows(IRMAA, { year: 2027, lookbackMagiUsd: 145_000 }, {
      "IRMAA tier": "Tier 3 of 6",
      "Part B total monthly (standard + IRMAA)": "$418.80",
      "Part D monthly IRMAA surcharge": "$39.70",
      "Annual Part B + IRMAA cost (per person)": "$5,502.00",
      [CLIFF]: "$177,001.00",
    });
    const next = (filingStatus: string, ...incomes: readonly number[]): readonly string[] =>
      incomes.map((lookbackMagiUsd) => rows(IRMAA, { year: 2027, filingStatus, lookbackMagiUsd })[CLIFF]!);
    assert.deepEqual(next("single", 300_000, 499_999.99, 500_000), ["$500,000.00", "$500,000.00", "Top tier reached"]);
    assert.deepEqual(next("married_filing_separately_lived_together", 0, 200_000), ["$112,001.00", "$388,000.00"]);
  });

  it("VA combined ratings", () => {
    const RATING = "va-combined-disability-rating";
    const rating = (factor: string, raw: string, final: string) => ({
      "Bilateral factor (38 CFR § 4.26)": factor,
      "Exact raw combined value": raw,
      "Official VA combined rating (nearest 10%)": final,
    });
    // Printed in 38 CFR 4.26: 60, 20, and a pair of 10s: 19 + 1.9 = 21; the three combine to 74, so 70.
    shows(RATING, { r1: 60, r2: 10, r3: 10, r4: 20 }, rating("Applied (+1.9 points)", "74%", "70%"));
    // Printed in 38 CFR 4.25: 50 and 30 is 65, so 70; 40 and 20 is 52, so 50; 60, 40 and 20 is 81, so 80.
    shows(RATING, { r1: 50, r2: 30, r3: 0, r4: 0 }, rating("Not applied", "65%", "70%"));
    shows(RATING, { r1: 40, r2: 20, r3: 0, r4: 0 }, rating("Not applied", "52%", "50%"));
    shows(RATING, { r1: 60, r2: 20, r3: 0, r4: 40 }, rating("Not applied", "81%", "80%"));
    shows(RATING, { r1: 0, r2: 0, r3: 0, r4: 0 }, rating("Not applied", "0%", "0%"));
    // The worst rating goes first: 30, then 21 for the pair, then 10 is 45 and 51. In any other order it is 50.
    shows(RATING, { r1: 10, r2: 10, r3: 10, r4: 30 }, rating("Applied (+1.9 points)", "51%", "50%"));
    shows(RATING, { r1: 0, r2: 100, r3: 100, r4: 0 }, rating("Applied (+10.0 points)", "100%", "100%"));
  });

  it("VA funding fee", () => {
    const FEE = "va-home-loan-funding-fee";
    const fee = (down: string, rate: string, amount: string, total: string) => ({
      "Down payment percentage": down,
      "VA funding fee rate": rate,
      "VA funding fee amount": amount,
      "Total financed loan amount": total,
    });
    shows(FEE, { homePrice: 450_000 }, fee("0.00%", "2.15%", "$9,675.00", "$459,675.00"));
    shows(FEE, { homePrice: 450_000, down: 22_500 }, fee("5.00%", "1.50%", "$6,412.50", "$433,912.50"));
    shows(FEE, { homePrice: 450_000, down: 45_000, loanType: "purchase_subsequent_use" }, fee("10.00%", "1.25%", "$5,062.50", "$410,062.50"));
    shows(FEE, { homePrice: 450_000, exempt: "yes" }, fee("0.00%", "0.00%", "$0.00", "$450,000.00"));
    shows(FEE, { homePrice: 0 }, fee("0.00%", "2.15%", "$0.00", "$0.00"));
    shows(FEE, { homePrice: 1, down: 1 }, fee("100.00%", "1.25%", "$0.00", "$0.00"));
    assert.deepEqual(
      ["cash_out_refinance_first", "cash_out_refinance_subsequent", "irrrl"].map((loanType) => rows(FEE, { loanType })["VA funding fee rate"]),
      ["2.15%", "3.30%", "0.50%"],
    );
  });

  it("poverty guidelines", () => {
    shows("federal-poverty-guidelines", { size: 4, income: 50_000 }, {
      "100% Federal Poverty Level": "$33,000.00",
      "138% FPL (Medicaid Expansion)": "$45,540.00",
      "150% FPL (Student Loan IDR)": "$49,500.00",
      "400% FPL (ACA Benchmark)": "$132,000.00",
      "Your income as % of FPL": "151.5%",
    });
    // 19,950 + 19 x 7,100 = 154,850.
    showsRow("federal-poverty-guidelines", { region: "alaska", size: 20, income: 77_425 }, /Your income/, "50.0%");
  });
});

describe("Calculators against independent answers: loans, schools, pay and markets", () => {
  it("FAFSA Student Aid Index, by the 2026-27 worksheet", () => {
    const SAI = "fafsa-student-aid-index";
    const [MAXIMUM, BY_INDEX, MINIMUM, NONE] = ["Maximum Pell", "Maximum award minus SAI", "Minimum Pell", "Not eligible on these figures"];
    const sai = (entries: Values, allowance: string, available: string, index: string, basis: string, grant: string): void =>
      shows(SAI, entries, {
        "Income Protection Allowance": allowance,
        "Parents' adjusted available income": available,
        "Estimated Student Aid Index (SAI)": index,
        "Pell Grant basis": basis,
        "Estimated full-time Pell Grant": grant,
      });
    const family = (familySize: number, singleParent: "yes" | "no", income: number, fedTax: number, assets: number, studentAgi: number): Values =>
      ({ familySize, singleParent, parentAgi: income, earned: income, fedTax, assets, studentAgi });
    sai(family(4, "no", 75_000, 5_000, 20_000, 0), "$44,880.00", "$16,782.00", "3,692", BY_INDEX, "$3,705.00");
    // One parent, with AGI at or under 225% of the 2024 guideline (25,820 x 2.25 = 58,095): the maximum grant.
    sai(family(3, "yes", 58_000, 2_000, 0, 0), "$36,330.00", "$10,233.00", "0", MAXIMUM, "$7,395.00");
    sai(family(3, "yes", 58_500, 2_000, 0, 9_000), "$36,330.00", "$10,695.00", "2,353", BY_INDEX, "$5,040.00");
    // Larger families, high wages and student income.
    sai(family(7, "no", 100_000, 0, 0, 0), "$68,920.00", "$18,430.00", "4,055", BY_INDEX, "$3,340.00");
    sai(family(8, "no", 200_000, 25_000, 100_000, 20_000), "$75,910.00", "$90,790.00", "37,258", NONE, "$0.00");
    sai(family(5, "no", 300_000, 50_000, 0, 0), "$52,950.00", "$168,650.00", "70,503", NONE, "$0.00");
    sai(family(2, "yes", 260_000, 50_000, 0, 0), "$29,190.00", "$161,047.00", "66,929", NONE, "$0.00");
    sai(family(4, "no", 75_000, 5_000, 20_000, 16_000), "$44,880.00", "$16,782.00", "5,195", BY_INDEX, "$2,200.00");
    sai(family(4, "no", 75_000, 5_000, 20_000, 16_001), "$44,880.00", "$16,782.00", "5,196", BY_INDEX, "$2,200.00");
    sai({ ...family(6, "no", 30_000, 0, 0, 20_000), earned: 20_000 }, "$61,930.00", "-$38,460.00", "-1,500", MAXIMUM, "$7,395.00");
    sai({ ...family(4, "no", 71_000, 3_000, 0, 0), region: "alaska" }, "$44,880.00", "$12,688.00", "2,791", BY_INDEX, "$4,605.00");
    sai({ ...family(4, "no", 65_000, 3_000, 0, 0), region: "hawaii" }, "$44,880.00", "$7,147.00", "1,572", BY_INDEX, "$5,825.00");
    sai({ ...family(5, "no", 90_000, 8_000, 0, 0), earned: 9_000 }, "$52,950.00", "$25,211.00", "5,649", BY_INDEX, "$1,745.00");
    // The minimum grant goes by poverty level once the calculated grant is too small: 275% of 31,200 is 85,800.
    sai(family(4, "no", 80_000, 4_000, 30_000, 16_000), "$44,880.00", "$23,600.00", "6,749", MINIMUM, "$740.00");
    sai(family(4, "no", 85_800, 0, 100_000, 0), "$44,880.00", "$41,356.00", "10,852", MINIMUM, "$740.00");
    sai(family(4, "no", 85_801, 0, 100_000, 0), "$44,880.00", "$41,357.00", "10,853", NONE, "$0.00");
    // The maximum grant stops above 175% of 31,200, which is 54,600, and needs some income.
    sai(family(4, "no", 54_600, 0, 100_000, 0), "$44,880.00", "$12,543.00", "0", MAXIMUM, "$7,395.00");
    sai(family(4, "no", 54_601, 0, 100_000, 0), "$44,880.00", "$12,544.00", "2,760", BY_INDEX, "$4,635.00");
    sai({ ...family(4, "no", 1, 0, 500_000, 0), earned: 0 }, "$44,880.00", "$15,121.00", "0", MAXIMUM, "$7,395.00");
    sai(family(4, "no", 0, 0, 500_000, 0), "$44,880.00", "$15,120.00", "3,326", BY_INDEX, "$4,070.00");
    // The edges of each kind of grant: an SAI of 0 and 1, 6,657 and 6,658, and twice the maximum grant.
    sai(family(4, "no", 70_000, 20_000, 43_605, 0), "$44,880.00", "-$2.00", "0", MAXIMUM, "$7,395.00");
    sai(family(4, "no", 70_000, 20_000, 43_646, 0), "$44,880.00", "$3.00", "1", BY_INDEX, "$7,395.00");
    sai(family(4, "no", 80_000, 0, 41_455, 0), "$44,880.00", "$28,975.00", "6,657", BY_INDEX, "$740.00");
    sai(family(4, "no", 80_000, 0, 41_480, 0), "$44,880.00", "$28,978.00", "6,658", MINIMUM, "$740.00");
    sai(family(4, "no", 80_000, 0, 217_580, 0), "$44,880.00", "$50,110.00", "14,789", MINIMUM, "$740.00");
    sai(family(4, "no", 80_000, 0, 217_596, 0), "$44,880.00", "$50,112.00", "14,790", NONE, "$0.00");
    // The worksheet rounds to three decimals, then to the dollar. 34 x 1.45% = 0.493 is 0; 34 x 35% = 11.9 is 12.
    showsRow(SAI, { ...family(4, "no", 50_000, 0, 0, 0), earned: 34 }, /available/, "$5,106.00");
    showsRow(SAI, { ...family(4, "no", 50_000, 0, 0, 0), parentAgi: "50000.4996", earned: 0 }, /available/, "$5,121.00");
    showsRow(SAI, { ...family(4, "no", 50_000, 0, 0, 0), parentAgi: "44879.70", earned: 0 }, /available/, "$0.00");
  });

  it("student loan payments", () => {
    const LOAN = "federal-student-loan-idr-payments";
    const PAYMENT = "Estimated monthly payment";
    // 45,000 at 6% over 120 months is 499.59.
    shows(LOAN, { agi: 65_000 }, {
      "RAP rate applied to all of AGI": "6%",
      "Standard 10-year monthly payment": "$499.59",
      [PAYMENT]: "$325.00",
    });
    const plan = (allowance: string, discretionary: string, payment: string) => ({
      "Protected poverty allowance": allowance,
      "Annual discretionary income": discretionary,
      "Standard 10-year monthly payment": "$499.59",
      [PAYMENT]: payment,
    });
    shows(LOAN, { plan: "ibr_old_15pct", region: "alaska", familySize: 3, agi: 80_000 }, plan("$51,225.00", "$28,775.00", "$359.69"));
    // ICR's 20% has no 10-year cap; IBR and PAYE do.
    shows(LOAN, { plan: "icr_20pct", region: "hawaii", familySize: 2, agi: 60_000 }, plan("$24,890.00", "$35,110.00", "$585.17"));
    shows(LOAN, { plan: "ibr_new_10pct", agi: 100_000 }, plan("$23,940.00", "$76,060.00", "$499.59"));
    shows(LOAN, { plan: "paye_10pct", agi: 20_000 }, plan("$23,940.00", "$0.00", "$0.00"));
    assert.deepEqual(
      [0, 10_000, 10_001, 20_000, 20_004, 100_000, 100_008, 150_000].map((agi) => rows(LOAN, { agi })[PAYMENT]),
      ["$10.00", "$10.00", "$10.00", "$16.67", "$33.34", "$750.00", "$833.40", "$1,250.00"],
    );
    showsRow(LOAN, { agi: 65_000, dependents: 2 }, /Estimated/, "$225.00");
    showsRow(LOAN, { agi: 65_000, dependents: 7 }, /Estimated/, "$10.00");
    showsRow(LOAN, { agi: 65_000, balance: 100 }, /Estimated/, "$100.00");
    showsRow(LOAN, { agi: 10_000 }, /RAP rate/, "0%");
    showsRow(LOAN, { balance: 12_000, rate: 0 }, /10-year/, "$100.00");
    showsRow(LOAN, { balance: 12_000, rate: 5.5 }, /10-year/, "$130.23");
  });

  it("federal and military pay", () => {
    // OPM table 2026-DCB prints $138,024 a year for GS-13 step 5.
    shows("general-schedule-locality-pay", { grade: 13, step: 5 }, {
      "Base GS salary (before locality)": "$103,049.00",
      "Locality pay adjustment": "33.94%",
      "Annual locality-adjusted pay": "$138,024.00",
      "Hourly rate (2,087-hr divisor)": "$66.14",
    });
    showsRow("general-schedule-locality-pay", { grade: 15, step: 10, locality: "san_francisco" }, /Annual/, "$197,200.00 (EX-IV Capped)");
    // Exact halves round up. Printed in OPM table 2026-HOU.
    showsRow("general-schedule-locality-pay", { grade: 12, step: 4, locality: "houston" }, /Annual/, "$113,549.00");
    showsRow("general-schedule-locality-pay", { grade: 15, step: 3, locality: "houston" }, /Annual/, "$181,994.00");
    // 4,110 + 476.95 + 2,000, and twelve times that.
    shows("military-bah-and-base-pay", { grade: "E-5", yos: 6, bah: 2_000 }, {
      "Monthly basic pay (taxable)": "$4,110.00",
      "Monthly BAS (tax-free)": "$476.95",
      "Monthly BAH you entered (tax-free)": "$2,000.00",
      "Total monthly compensation": "$6,586.95",
      "Total annual compensation": "$79,043.40",
      "Annual tax-free allowances": "$29,723.40",
    });
    showsRow("military-bah-and-base-pay", { grade: "O-3" }, /BAS/, "$328.48");
  });

  it("conforming loan limits", () => {
    const LOANS = "conforming-loan-limits-by-county";
    const FITS = "Conforming (Fannie/Freddie eligible)";
    const loan = (limit: string, amount: string, status: string, down: string) => ({
      "Conforming limit": limit,
      "Requested mortgage amount": amount,
      "Conforming status": status,
      "Min down payment to stay conforming": down,
    });
    shows(LOANS, { year: 2027 }, loan("$855,400.00", "$830,000.00 (87.4% LTV)", FITS, "$94,600.00"));
    shows(LOANS, { year: 2026, units: 2, price: 1_200_000, down: 100_000 }, loan("$1,066,250.00", "$1,100,000.00 (91.7% LTV)", "Jumbo (Over by $33,750.00)", "$133,750.00"));
    showsRow(LOANS, { year: 2026, price: 832_750.5, down: 0 }, /status/, "Jumbo (Over by $0.50)");
    showsRow(LOANS, { price: 1, down: 0 }, /amount/, "$1.00 (100.0% LTV)");
    shows(LOANS, { year: 2026, units: 2, tier: "high_cost_ceiling", price: 1_599_375, down: 0 }, loan("$1,599,375.00", "$1,599,375.00 (100.0% LTV)", FITS, "$0.00"));
    shows(LOANS, { year: 2027, tier: "alaska_hawaii", price: 0, down: 5 }, loan("$1,283,100.00", "$0.00 (0.0% LTV)", FITS, "$0.00"));
  });

  it("Treasury bills, from 31 CFR part 356, appendix B", () => {
    const BILL = "treasury-bill-auction-yields";
    const bill = (price: string, cost: string, discount: string, investment: string, effective: string) => ({
      "Price per $100 par": price,
      "Purchase price": cost,
      "Discount earned at maturity": discount,
      "Investment rate (Bond Equivalent Yield)": investment,
      "Effective annual yield (compounded)": effective,
    });
    shows(BILL, {}, bill("$98.862500", "$9,886.25", "$113.75", "4.615%", "4.696%"));
    shows(BILL, { yearBasis: 366 }, bill("$98.862500", "$9,886.25", "$113.75", "4.628%", "4.709%"));
    shows(BILL, { parValueUsd: 25_000, discountRatePct: 4.15, daysToMaturity: 182, yearBasis: 366 }, bill("$97.901944", "$24,475.49", "$524.51", "4.310%", "4.356%"));
    // Printed in the appendix: a 364-day bill at 7.65% costs 92.265 and yields 8.237%.
    shows(BILL, { discountRatePct: 7.65, daysToMaturity: 364 }, bill("$92.265000", "$9,226.50", "$773.50", "8.237%", "8.407%"));
    shows(BILL, { daysToMaturity: 364, yearBasis: 366 }, bill("$95.450000", "$9,545.00", "$455.00", "4.737%", "4.794%"));
    shows(BILL, { parValueUsd: 1_000_000, discountRatePct: 3.75, daysToMaturity: 42 }, bill("$99.562500", "$995,625.00", "$4,375.00", "3.819%", "3.884%"));
    shows(BILL, { discountRatePct: 3.77, daysToMaturity: 28 }, bill("$99.706778", "$9,970.68", "$29.32", "3.834%", "3.902%"));
  });

  it("Series I bonds, from the 31 CFR 359 composite rate", () => {
    const BOND = "series-i-savings-bond-rates";
    const bond = (rate: string, penalty: string, value: string, interest: string) => ({
      "Statutory composite rate (31 CFR § 359.13)": rate,
      "3-month early redemption penalty (< 5 yrs)": penalty,
      "Projected redemption value": value,
      "Interest earned": interest,
    });
    // Printed by TreasuryDirect for November 2026: 1.40% and 2.04% make 5.51%.
    shows(BOND, {}, bond("5.51%", "Applied", "$10,416.08", "$416.08"));
    shows(BOND, { holdingMonths: 18 }, bond("5.51%", "Applied", "$10,703.05", "$703.05"));
    shows(BOND, { principalUsd: 2_500, holdingMonths: 59 }, bond("5.51%", "Applied", "$3,221.82", "$721.82"));
    shows(BOND, { principalUsd: 2_500, holdingMonths: 60 }, bond("5.51%", "None (5+ years)", "$3,280.72", "$780.72"));
    shows(BOND, { fixedRatePct: 0.9, principalUsd: 1_000, holdingMonths: 13 }, bond("5.00%", "Applied", "$1,042.01", "$42.01"));
    // 2 x 1.0025% is 2.005%, which rounds up.
    showsRow(BOND, { fixedRatePct: 0, semiInflationPct: 1.0025 }, /composite/, "2.01%");
    shows(BOND, { fixedRatePct: 3.6, semiInflationPct: -2.78, principalUsd: 1_000, holdingMonths: 24 }, bond("0.00%", "Applied", "$1,000.00", "$0.00"));
  });

  it("Treasury yield curve", () => {
    const CURVE = "treasury-par-yield-curve";
    const curve = (tens: string, bills: string, target: string, forward: string) => ({
      "2s10s curve spread": tens,
      "3m10y curve spread": bills,
      "Interpolated target yield": target,
      "Implied 8-yr forward (2Y→10Y)": forward,
    });
    shows(CURVE, {}, curve("50 bps (Positive)", "30 bps", "4.250%", "4.625%"));
    shows(CURVE, { y3m: 5.25, y2y: 4.9, y10y: 4.3, tenor: 1.5 }, curve("-60 bps (Inverted)", "-95 bps", "5.000%", "4.150%"));
    showsRow(CURVE, { y2y: 4.5 }, /2s10s/, "0 bps (Flat)");
    assert.deepEqual(
      [0.25, 1, 2, 10, 15, 30].map((tenor) => rows(CURVE, { tenor })["Interpolated target yield"]),
      ["4.200%", "4.114%", "4.000%", "4.500%", "4.575%", "4.800%"],
    );
  });

  it("CPI-U purchasing power, forwards and backwards", () => {
    const CPI = "cpi-u-purchasing-power";
    shows(CPI, { amountUsd: 100, baseYear: 2000, targetYear: 2025 }, {
      "CPI-U index (2000 → 2025)": "172.200 → 321.943",
      "Equivalent purchasing power in 2025": "$186.96",
      "Cumulative inflation": "86.96%",
      "Annualized compound rate": "2.53%",
    });
    shows(CPI, { amountUsd: 1_000, baseYear: 2025, targetYear: 1980 }, {
      "CPI-U index (2025 → 1980)": "321.943 → 82.400",
      "Equivalent purchasing power in 1980": "$255.95",
      "Cumulative inflation": "-74.41%",
      "Annualized compound rate": "3.07%",
    });
    showsRow(CPI, { baseYear: 2025, targetYear: 2025 }, /Annualized/, "0.00%");
  });
});
