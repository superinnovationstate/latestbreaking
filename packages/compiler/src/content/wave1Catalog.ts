/**
 * Step 0 catalog, part 1: utility pages 1-15 and the neutral pages.
 * Slugs match step0/PREREGISTRATION.json. Reference tables and worked examples are generated from the
 * sourced constants, and tests/unit/statutory-consistency.spec.ts checks every dollar figure in prose.
 */
import type { ContentBlock, InternalLink, PageSourceDocument, RevisionClass, UtcTimestamp } from "../../../contracts/src/index.ts";
import type { BriefDocument } from "../../../newsroom/src/claims.ts";
import { deskDateOf, withRecordedDates } from "../pageDates.ts";
import { loadTakedowns, withoutRemoved } from "../takedowns.ts";
import { briefPages, FACT_SHEET_FIXTURE, NEWS_BRIEFS, STEP0_NEWS_PAGES } from "./newsCatalog.ts";
import { incomeTaxTable } from "./referenceTables.ts";
import { RELATED, TOPICS } from "./topics.ts";
import { DESK_DATE, PUBLISHED_UTC, source, utilityPage } from "./utilityPage.ts";
import { WAVE2_UTILITY_PAGES } from "./wave2Catalog.ts";

export const WAVE1_UTILITY_PAGES: readonly PageSourceDocument[] = [
  utilityPage({
    slug: "federal-income-tax-brackets",
    title: "Federal Income Tax Brackets and Calculator, 2026 and 2027",
    metaDescription: "Federal income tax brackets and standard deductions for 2026 returns and for 2027, with a marginal and effective rate calculator.",
    agency: "IRS",
    sources: [
      source("Federal Register", "Pub. L. 119-21, sections 70101 and 70102 (rates and standard deduction)", "https://www.govinfo.gov/content/pkg/PLAW-119publ21/html/PLAW-119publ21.htm"),
    ],
    leadSummary: "Calculate federal income tax, the marginal bracket, and the effective rate for tax year 2026 or tax year 2027.",
    blocks: [
      { kind: "heading", level: 2, id: "how-brackets-work", text: "How Marginal Brackets Work Under IRC § 1" },
      { kind: "paragraph", text: "Federal income tax rates are marginal, meaning each higher percentage applies only to the slice of taxable income above that bracket threshold rather than to total income." },
      { kind: "paragraph", text: "For Tax Year 2026, the standard deduction under IRC § 63 is $16,100 for Single and Married Filing Separately filers, $32,200 for Married Filing Jointly, and $24,150 for Head of Household. For 2027 the amounts are $16,600, $33,200, and $24,925." },
      { kind: "paragraph", text: "Taxpayers aged 65 or older or blind receive an additional standard deduction. For 2026 it is $2,050 for Single/Head of Household filers or $1,650 per qualifying spouse for married filers. For 2027 it is $2,100 or $1,700." },
      { kind: "paragraph", text: "People aged 65 or older can also take a separate deduction for 2025 through 2028. It is $6,000 for each person who qualifies, or $12,000 when both spouses on a joint return do. Each $6,000 is reduced by 6% of modified adjusted gross income above $75,000, or above $150,000 on a joint return, so nothing is left at $175,000 or $250,000. It is allowed whether or not the person itemizes. Married people must file a joint return to take it, and each person needs a valid Social Security number." },
      { kind: "formula", label: "Taxable Income", expression: "TaxableIncome = max(0, GrossIncome - StandardOrItemizedDeduction - DeductionForSeniors)", notes: "Progressive rates apply to each slice of TaxableIncome in ascending order." },
      { kind: "paragraph", text: "Worked example for 2026: A Single filer with $100,000 gross income taking the $16,100 standard deduction has $83,900 taxable income. Tax equals $1,240.00 (10% bracket) plus $4,560.00 (12% bracket) plus $7,370.00 (22% bracket) for $13,170.00 total federal income tax (13.17% effective rate). The same income in 2027 is taxed $12,889.50, because the deduction and every bracket are larger." },
      { kind: "table", ...incomeTaxTable(2027) },
      { kind: "heading", level: 2, id: "taxable-income", text: "What Counts as Taxable Income" },
      { kind: "paragraph", text: "Gross income is the starting point: wages, interest, business profit, retirement withdrawals, and most other receipts. Adjustments on Schedule 1, such as deductible traditional IRA contributions and half of self-employment tax, come off first and leave adjusted gross income. The standard deduction or itemized deductions come off next. Only what remains, taxable income, goes through the brackets." },
      { kind: "paragraph", text: "The calculator starts from gross income and also uses it as modified adjusted gross income. It subtracts the standard or itemized deduction and the deduction for seniors. It leaves out the deductions for tips, overtime pay, and car loan interest, along with adjustments, tax credits, the alternative minimum tax, and self-employment tax. The result is tax before credits rather than a finished return." },
      { kind: "heading", level: 2, id: "marginal-and-effective", text: "Marginal Rate and Effective Rate" },
      { kind: "paragraph", text: "The marginal rate is the rate on the next dollar of taxable income. The effective rate is total tax divided by total income. Above the first bracket the effective rate is the lower of the two, because the lower slices keep their lower rates." },
      { kind: "paragraph", text: "Moving into a higher bracket does not reduce take-home pay by itself. When a single filer's 2026 taxable income goes from $50,400 to $50,500, it crosses from the 12% bracket into the 22% bracket. Only the last $100 is taxed at 22%, so the extra tax is $22." },
      { kind: "heading", level: 2, id: "filing-status", text: "How Filing Status Changes the Result" },
      { kind: "paragraph", text: "Each filing status has its own schedule. The joint schedule is exactly twice the single schedule through the end of the 32% bracket. After that the match ends: in 2026 the 35% bracket stops at $640,600 for a single filer and at $768,700 for a joint return. Two people with high earnings can therefore owe more on a joint return than two single filers with the same incomes." },
      { kind: "paragraph", text: "Head of household has wider 10% and 12% brackets than single. The status is generally for a person who is unmarried on the last day of the year, paid more than half the cost of keeping up a home, and had a qualifying person living there for more than half the year." },
      { kind: "heading", level: 2, id: "indexing", text: "How Much the Lines Moved" },
      { kind: "paragraph", text: "IRC § 1(f) ties the brackets to the Chained Consumer Price Index. The law tells the IRS to publish each year's new tables by December 15 of the year before. The seven percentages do not move with inflation." },
      { kind: "paragraph", text: "For 2027 every bracket line rose by 3.2%, as the table below shows. For 2026 the lines had moved by different amounts. Section 70101 of Pub. L. 119-21 made the seven rates permanent and gave the 10% and 12% brackets one extra year of inflation adjustment, so the tops of those two brackets rose faster than the rest that year." },
      { kind: "paragraph", text: "The 2026 figures apply to the return due in April 2027. The 2027 figures apply to income earned from January 2027. They already affect paychecks and estimated payments during 2027." },
      { kind: "heading", level: 2, id: "after-the-brackets", text: "What Happens After the Brackets" },
      { kind: "paragraph", text: "Tax credits are subtracted from the tax itself, not from income. Withholding and estimated payments are then compared with the result, and that comparison decides whether a return shows a refund or a balance due. A refund is the return of an overpayment. It says nothing about which bracket applied." },
      { kind: "paragraph", text: "Long-term capital gains and qualified dividends are taxed under a separate rate schedule, even though they are part of taxable income. State income taxes have their own brackets and deductions." },
    ],
  }),
  utilityPage({
    slug: "payroll-withholding-tables",
    title: "2027 Paycheck Tax Withholding Calculator and Tables",
    metaDescription: "Estimate 2027 paycheck federal income tax withholding, Social Security OASDI (6.2% up to $192,300), and Medicare taxes using IRS Publication 15-T.",
    agency: "IRS",
    sources: [
      source("IRS", "IRS Publication 15-T — Federal Income Tax Withholding Methods", "https://www.irs.gov/publications/p15t"),
      source("SSA", "SSA Contribution and Benefit Base", "https://www.ssa.gov/oact/cola/cbb.html"),
    ],
    leadSummary: "Compute paycheck-by-paycheck federal income tax withholding and FICA payroll deductions using the 2027 IRS Publication 15-T Percentage Method for Automated Payroll Systems.",
    blocks: [
      { kind: "heading", level: 2, id: "pub15t-steps", text: "Publication 15-T Automated Percentage Method" },
      { kind: "paragraph", text: "Employers annualize taxable wages per pay period (multiplying by 52 weekly, 26 biweekly, 24 semimonthly, or 12 monthly periods) after subtracting pre-tax 401(k) and Section 125 cafeteria deductions." },
      { kind: "paragraph", text: "The annualized wage is adjusted for Form W-4 Steps 4(a) and 4(b) and reduced by the filing-status standard deduction embedded in the Percentage Method table." },
      { kind: "paragraph", text: "Tentative annual withholding is computed across the year's brackets, reduced by Step 3 dependent tax credits, divided back by pay periods, and increased by any Step 4(c) extra withholding." },
      { kind: "formula", label: "OASDI Withholding (2027)", expression: "OASDI = min(GrossPay, max(0, 192300 - PriorYtdFicaWages)) * 0.062", notes: "PriorYtdFicaWages are the wages already paid this year." },
      { kind: "heading", level: 2, id: "two-calculations", text: "Two Calculations on One Paycheck" },
      { kind: "paragraph", text: "Federal income tax withholding is an advance payment toward a bill that is settled on the annual return. Social Security and Medicare taxes are different: the amount taken from each paycheck is normally final." },
      { kind: "paragraph", text: "The two also start from different wages. A traditional 401(k) deferral lowers the wage used for income tax but not the wage used for Social Security and Medicare. This calculator treats every pre-tax deduction that way. Premiums paid through a Section 125 cafeteria plan generally lower both, so a paycheck with those deductions will show slightly less Social Security and Medicare tax than the estimate." },
      { kind: "paragraph", text: "Social Security tax stops for the year once wages from one employer reach $192,300 in 2027. Medicare tax has no ceiling. The employer pays matching amounts of both, which are not deducted from pay." },
      { kind: "paragraph", text: "An employer starts to withhold the extra 0.9% Additional Medicare Tax after it has paid an employee more than $200,000 in the year, whatever the employee's filing status. The tax itself depends on filing status and on a couple's combined wages, so the amount withheld and the amount owed can differ. Form 8959 settles the difference." },
      { kind: "heading", level: 2, id: "form-w4", text: "What Each Form W-4 Step Does" },
      {
        kind: "list",
        ordered: false,
        items: [
          "Step 1(c) sets the filing status, which selects the rate schedule.",
          "Step 2 covers a second job or a working spouse. Checking its box moves the employee to a schedule with half the standard deduction and brackets half as wide, so more is withheld.",
          "Step 3 enters credits for dependents as an annual amount, which the employer spreads over the year's paychecks.",
          "Step 4(a) adds other income, step 4(b) adds deductions beyond the standard amount, and step 4(c) adds a flat amount to each paycheck.",
        ],
      },
      { kind: "paragraph", text: "A new employee who turns in no Form W-4 is treated as single or married filing separately with no other entries." },
      { kind: "heading", level: 2, id: "estimate-limits", text: "Why a Real Paycheck Can Differ" },
      { kind: "paragraph", text: "The percentage method treats each paycheck as if every other paycheck that year will be the same size. A large overtime check is annualized at its own level, so a larger share of it is withheld. The annual return uses actual income for the year, which corrects the difference." },
      { kind: "paragraph", text: "Bonuses are often handled separately. An employer may withhold a flat 22% from supplemental wages, and must withhold 37% from supplemental wages above $1,000,000 in a year. Employers that run payroll by hand can also use the wage bracket tables in Publication 15-T. Those tables work in ranges, so the result can be slightly different." },
      { kind: "paragraph", text: "The calculator takes each Form W-4 entry and the wages already paid this year. Enter those wages if they are near $200,000 or the 2027 limit of $192,300, because the last two rules above depend on them. The printed tables round some bracket lines to the dollar, so an employer's figure can differ by a few cents. State income tax, local wage taxes, health premiums paid after tax, and garnishments are outside this calculator." },
      { kind: "heading", level: 2, id: "two-jobs", text: "More Than One Employer" },
      { kind: "paragraph", text: "Each employer counts Social Security wages on its own. A person whose combined wages pass the annual limit at two jobs can have too much Social Security tax withheld. The excess is claimed as a credit on Form 1040." },
      { kind: "paragraph", text: "The lowest wages have no income tax withheld at all, because the method subtracts the standard deduction first. In 2027 that covers annual wages up to $16,600 for a single employee and $33,200 for a joint filer. Social Security and Medicare taxes still apply from the first dollar. The table below shows the other main change: the Social Security limit rose by 4.2%, so a person who earns more than the limit can pay up to $483.60 more in 2027 than in 2026." },
    ],
  }),
  utilityPage({
    slug: "long-term-capital-gains-tax",
    title: "Long-Term Capital Gains Tax Calculator, 2026 and 2027",
    metaDescription: "Calculate federal tax on long-term capital gains and qualified dividends for 2026 or 2027, with IRC § 1(h) ordinary-income stacking.",
    agency: "IRS",
    sources: [
      source("IRS", "IRS Topic No. 409 — Capital Gains and Losses & Rev. Proc. 2025-32", "https://www.irs.gov/taxtopics/tc409"),
    ],
    leadSummary: "Determine how much of your 2026 or 2027 long-term capital gains fall into the 0%, 15%, and 20% federal brackets after stacking on top of ordinary taxable income.",
    blocks: [
      { kind: "heading", level: 2, id: "stacking-rule", text: "Ordinary-Income Stacking Under IRC § 1(h)" },
      { kind: "paragraph", text: "Assets held for more than one year qualify for preferential long-term capital gains rates of 0%, 15%, or 20% rather than ordinary income brackets." },
      { kind: "paragraph", text: "Ordinary taxable income fills the bottom of the rate schedule first, and long-term capital gains stack directly on top of that ordinary income base." },
      { kind: "paragraph", text: "If your ordinary taxable income in 2026 is $40,000 as a Single filer, the first $9,450 of long-term gains (up to $49,450) is taxed at 0%, and any gain above $49,450 up to $545,500 is taxed at 15%. For 2027 those two limits are $51,050 and $563,200." },
      { kind: "formula", label: "0% Bracket Room", expression: "ZeroRoom = max(0, ZeroThreshold - TaxableOrdinaryIncome)", notes: "High-income taxpayers may also owe the separate 3.8% Net Investment Income Tax (IRC § 1411)." },
      { kind: "heading", level: 2, id: "holding-period", text: "Holding Period and Netting" },
      { kind: "paragraph", text: "The holding period runs from the day after an asset is acquired through the day it is disposed of. More than one year makes a gain long-term. One year or less makes it short-term, and a net short-term gain is taxed at ordinary income rates." },
      { kind: "paragraph", text: "Gains and losses are netted in steps. Long-term gains and losses offset each other, short-term gains and losses do the same, and a loss left on one side then reduces the gain on the other. If losses are larger overall, up to $3,000 ($1,500 for married filing separately) can reduce other income. The rest carries forward to later years." },
      { kind: "heading", level: 2, id: "taxable-income-limits", text: "The Limits Apply to Taxable Income" },
      { kind: "paragraph", text: "The 0% and 15% limits are compared with taxable income, after the standard or itemized deduction. A single filer who takes the $16,100 standard deduction in 2026 can have $65,550 of total income, counting ordinary income and long-term gain together, before any of the gain is taxed at 15%." },
      { kind: "paragraph", text: "Ordinary income is always counted first. A gain can be pushed from the 0% rate to the 15% rate by a larger salary, but a gain never pushes salary into a higher ordinary bracket." },
      { kind: "paragraph", text: "A gain does raise adjusted gross income. That figure is used for other calculations, including the net investment income tax, the taxable share of Social Security benefits, and Medicare premium surcharges two years later." },
      { kind: "heading", level: 2, id: "other-rates", text: "Gains That Use Other Rates" },
      { kind: "paragraph", text: "Three kinds of gain have their own maximum rates. The rate is up to 28% on collectibles, such as coins or art, and on the taxable part of a gain on qualified small business stock. It is up to 25% on the part of a real estate gain that reflects earlier depreciation. The calculator does not cover them." },
      { kind: "paragraph", text: "Qualified dividends use the same three rates as long-term gains. A dividend generally qualifies when a U.S. corporation or a qualifying foreign corporation pays it and the shares were held for more than 60 days around the ex-dividend date." },
      { kind: "paragraph", text: "The sale of a main home has a separate exclusion under IRC § 121. Up to $250,000 of gain, or $500,000 on a joint return, can be excluded when the ownership and use tests are met. Only the gain above the exclusion reaches these brackets." },
      { kind: "heading", level: 2, id: "basis", text: "Basis Sets the Size of the Gain" },
      { kind: "paragraph", text: "The gain is the amount received minus the adjusted basis, which is usually the purchase price plus certain costs. Property received as a gift generally keeps the giver's basis. Property inherited from someone who died generally takes its value on the date of death, and a gain on it is treated as long-term." },
      { kind: "paragraph", text: "Sales are reported on Form 8949 and Schedule D, even when the federal rate on the gain is 0%. State income tax can still apply." },
      { kind: "paragraph", text: "The limits are indexed for inflation. For 2027 each one rose by 3.2%, as the table below shows, so slightly more gain fits under each rate than in 2026. The year in which an asset is sold decides which limits apply." },
      { kind: "paragraph", text: "Installment sales, home sales, and sales of business property can spread or divide a gain in ways this page does not cover. The calculator takes one net long-term gain for the year and one figure for ordinary taxable income, and it shows how much of the gain falls under each rate." },
    ],
  }),
  utilityPage({
    slug: "net-investment-income-tax",
    title: "3.8% Net Investment Income Tax (NIIT) Calculator",
    metaDescription: "Calculate the 3.8% Net Investment Income Tax under IRC § 1411 and IRS Form 8960 using statutory unindexed MAGI thresholds.",
    agency: "IRS",
    sources: [
      source("IRS", "IRS Net Investment Income Tax (IRC § 1411 / Form 8960)", "https://www.irs.gov/individuals/net-investment-income-tax"),
      source("IRS", "IRS Questions and Answers on the Net Investment Income Tax", "https://www.irs.gov/newsroom/questions-and-answers-on-the-net-investment-income-tax"),
      source("BLS", "BLS CPI-U Annual Averages (CUUR0000SA0)", "https://data.bls.gov/timeseries/CUUR0000SA0"),
    ],
    leadSummary: "Compute the 3.8% Net Investment Income Tax surtax on the lesser of Net Investment Income or Modified Adjusted Gross Income exceeding the fixed IRC § 1411 thresholds.",
    blocks: [
      { kind: "heading", level: 2, id: "niit-formula", text: "Statutory Formula Under IRC § 1411" },
      { kind: "paragraph", text: "Enacted under the Health Care and Education Reconciliation Act of 2010, the 3.8% NIIT applies to individuals, estates, and trusts with Modified Adjusted Gross Income above fixed statutory thresholds." },
      { kind: "paragraph", text: "Unlike ordinary income tax brackets, Congress did not index the $200,000 / $250,000 / $125,000 MAGI thresholds for inflation, causing more taxpayers to cross them over time." },
      { kind: "paragraph", text: "Net Investment Income generally includes taxable interest, dividends, capital gains, rental and royalty income, and passive business income, but excludes wages, Social Security benefits, and qualified retirement plan distributions." },
      { kind: "formula", label: "IRC § 1411 Tax", expression: "NIIT = 0.038 * min(NetInvestmentIncome, max(0, MAGI - Threshold))", notes: "Reported on IRS Form 8960, which is attached to the tax return." },
      { kind: "heading", level: 2, id: "who-owes", text: "Who Owes the Tax" },
      { kind: "paragraph", text: "Two conditions must both be met. A person must have net investment income, and modified adjusted gross income must be above the threshold for the filing status. A qualifying surviving spouse uses the $250,000 joint threshold. Nonresident aliens are not subject to the tax. A person who is exempt from Medicare taxes can still owe it." },
      { kind: "paragraph", text: "Modified adjusted gross income here is adjusted gross income plus any foreign earned income that was excluded under IRC § 911. For most people the two figures are the same." },
      { kind: "heading", level: 2, id: "lesser-of", text: "Why the Smaller Figure Matters" },
      { kind: "paragraph", text: "The tax applies to the smaller of two amounts: net investment income, or the part of modified adjusted gross income above the threshold. Someone with a large salary and little investment income is taxed on the investment income. Someone just over the threshold with a large investment income is taxed only on the part over the line." },
      { kind: "paragraph", text: "Income that is not investment income can still increase the tax. A withdrawal from a traditional IRA is excluded from net investment income, but it raises modified adjusted gross income. If other investment income is present, the withdrawal can expose more of it to the tax." },
      { kind: "heading", level: 2, id: "what-is-net", text: "What Net Means" },
      { kind: "paragraph", text: "Investment income is reduced by the expenses that belong to it. Examples are investment interest expense, the expenses of rental property, and the share of state and local income tax that relates to investment income. Losses offset gains, within limits similar to those of the regular income tax." },
      { kind: "paragraph", text: "Several kinds of income stay outside the calculation:" },
      {
        kind: "list",
        ordered: false,
        items: [
          "interest on state and local bonds that is exempt from regular income tax;",
          "the part of a gain on a main home that IRC § 121 excludes;",
          "income from a business in which the taxpayer materially participates, unless the business trades in financial instruments or commodities;",
          "distributions from IRAs, 401(k) plans, and other qualified plans.",
        ],
      },
      { kind: "heading", level: 2, id: "additional-medicare", text: "Not the Same as Additional Medicare Tax" },
      { kind: "paragraph", text: "A separate 0.9% Additional Medicare Tax applies to wages and self-employment income. The net investment income tax applies to investment income. The same dollar is never subject to both, although one return can owe both taxes on different income." },
      { kind: "heading", level: 2, id: "fixed-thresholds", text: "What Fixed Thresholds Mean Over Time" },
      { kind: "paragraph", text: "The thresholds have not changed since the tax began in 2013. Prices have. Measured by the annual average CPI-U, $200,000 in 2013 had the same buying power as about $276,400 in 2025. A threshold that rose with that index would be higher by about 38%." },
      { kind: "paragraph", text: "The tax is not withheld automatically from interest, dividends, or sale proceeds. It is part of the total that the estimated tax rules cover, and an employee can also ask for extra withholding on Form W-4." },
      { kind: "paragraph", text: "Estates and trusts are taxed under the same section with a much lower starting point: the income level at which the top estate and trust income tax bracket begins. The calculator on this page covers individuals only." },
      { kind: "paragraph", text: "Form 8960 has three parts that follow the steps above. The first adds up investment income, the second subtracts related expenses, and the third compares the result with income over the threshold. The tax is then carried to Schedule 2 of Form 1040. The calculator does the third step, so it needs a net figure for investment income and a figure for modified adjusted gross income." },
    ],
  }),
  utilityPage({
    slug: "required-minimum-distributions",
    title: "Required Minimum Distribution (RMD) Calculator and Table",
    metaDescription: "Calculate IRA and 401(k) Required Minimum Distributions using IRS Uniform Lifetime Table III and SECURE 2.0 starting ages.",
    agency: "IRS",
    sources: [
      source("IRS", "IRS Retirement Topics — Required Minimum Distributions (Uniform Lifetime Table III)", "https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-required-minimum-distributions-rmds"),
      source("IRS", "IRS Required Minimum Distribution FAQs", "https://www.irs.gov/retirement-plans/retirement-plan-and-ira-required-minimum-distributions-faqs"),
    ],
    leadSummary: "Compute annual Required Minimum Distributions for traditional IRAs and employer retirement plans under IRC § 401(a)(9), Treas. Reg. § 1.401(a)(9)-9, and SECURE 2.0 Act § 107.",
    blocks: [
      { kind: "heading", level: 2, id: "secure2-ages", text: "SECURE 2.0 Statutory Starting Ages" },
      { kind: "paragraph", text: "Under SECURE 2.0 Act § 107, account owners born from 1951 through 1958 begin RMDs at age 73, while owners born in 1960 or later begin RMDs at age 75. For people born in 1959 the law gives both ages. The IRS has proposed age 73 for them and has not yet made that rule final. The calculator uses 73. Owners born before 1951 started under earlier rules, so for them it shows an amount for every year." },
      { kind: "paragraph", text: "The first RMD may be delayed until April 1 of the following calendar year, though delaying requires taking two distributions in that second calendar year." },
      { kind: "paragraph", text: "Roth IRAs and designated Roth 401(k)/403(b) employer accounts are exempt from lifetime RMDs for the original owner under SECURE 2.0." },
      { kind: "formula", label: "Annual RMD", expression: "RMD = PriorDec31AccountBalance / UniformLifetimeFactor(Age)", notes: "Owners whose sole beneficiary is a spouse more than 10 years younger use Joint Life Table II instead." },
      { kind: "heading", level: 2, id: "accounts", text: "Which Accounts Are Covered" },
      { kind: "paragraph", text: "The rules apply to traditional, SEP, and SIMPLE IRAs and to workplace plans such as 401(k), 403(b), 457(b), and profit-sharing plans. A person who is still working can generally wait to take distributions from the current employer's plan until the year of retirement, unless that person owns more than 5% of the business. That exception does not apply to IRAs." },
      { kind: "paragraph", text: "An IRA owner figures the amount for each IRA separately but may withdraw the total from any one or more of them. The same is true among 403(b) contracts. Amounts from 401(k) and 457(b) plans must be taken from each plan separately." },
      { kind: "heading", level: 2, id: "timing", text: "Dates and Balances" },
      { kind: "paragraph", text: "Each year's distribution is based on the account balance at the end of the year before. Someone who reached age 73 in 2026 has until April 1, 2027, to take the first distribution. It uses the balance on December 31, 2025. The second uses the balance on December 31, 2026, and is due by December 31, 2027. For someone who reaches 73 in 2027, each of those dates is one year later." },
      { kind: "paragraph", text: "Waiting until April therefore puts two distributions, and two years of taxable income, into one calendar year. Every later distribution is due by December 31." },
      { kind: "heading", level: 2, id: "how-the-factor-works", text: "How the Table Works" },
      { kind: "paragraph", text: "The distribution period is an estimate of remaining years, found by the age the owner reaches during the year. It gets shorter with age, so the required share gets larger. At 73 the period is 26.5 years, or 3.77% of the balance. At 90 it is 12.2 years, or 8.20%." },
      { kind: "paragraph", text: "The share grows even when the balance does not. An account that earns less than the required percentage shrinks, and one that earns more can keep growing for years." },
      { kind: "paragraph", text: "The Uniform Lifetime Table is for most owners. An owner whose only beneficiary is a spouse more than 10 years younger uses the Joint and Last Survivor Table, which gives a longer period and a smaller amount. People who inherit an account use other rules, and most who inherited after 2019 must empty the account within 10 years." },
      { kind: "heading", level: 2, id: "tax-treatment", text: "Tax and Penalties" },
      { kind: "paragraph", text: "A required distribution is ordinary income, except for any part that returns money already taxed. It cannot be rolled over into another tax-deferred account. An owner can always take more than the minimum, but the extra does not count toward the next year." },
      { kind: "paragraph", text: "An amount that should have been withdrawn and was not is subject to an excise tax of 25%. The rate drops to 10% if the shortfall is corrected within two years. The IRS can waive the tax for reasonable error when the owner files Form 5329 with an explanation." },
      { kind: "paragraph", text: "An IRA custodian may calculate the amount, but the owner is responsible for it." },
      { kind: "heading", level: 2, id: "starting-age-gap", text: "The Gap Between Two Starting Ages" },
      { kind: "paragraph", text: "Because the starting age moves from 73 to 75, people born in 1959 would begin with the year they turn 73, which is 2032, under the proposed rule. People born in 1960 begin with the year they turn 75, which is 2035. No birth year would then reach its starting age in 2033 or 2034." },
      { kind: "paragraph", text: "The calculator handles one account and one year at a time. For several IRAs, the amounts for each can be added. It uses the balance entered and does not adjust for rollovers or transfers that were in progress at the end of the year, which can change the balance that counts." },
    ],
  }),
  utilityPage({
    slug: "retirement-401k-ira-hsa-limits",
    title: "2027 401(k), IRA & HSA Contribution Limits",
    metaDescription: "2027 and 2026 contribution limits for 401(k)/403(b)/457(b), SECURE 2.0 ages 60–63 super catch-up, IRA/Roth phaseouts, and HSA plans.",
    agency: "IRS",
    sources: [
      source("IRS", "IRS News Release on 2027 Retirement Plan Limits", "https://www.irs.gov/newsroom/401k-limit-increases-to-25500-for-2027-ira-limit-remains-7500"),
      source("IRS", "IRS Publication 969 — Health Savings Accounts", "https://www.irs.gov/publications/p969"),
    ],
    leadSummary: "Calculate your maximum tax-advantaged contribution space for 2027 or 2026 across 401(k)/403(b)/457(b), Traditional & Roth IRA (with MAGI phaseouts), and HSA accounts.",
    blocks: [
      { kind: "heading", level: 2, id: "super-catchup", text: "SECURE 2.0 Ages 60–63 Super Catch-Up & Roth Rules" },
      { kind: "paragraph", text: "For 2027, employees participating in 401(k), 403(b), or governmental 457(b) plans may defer up to $25,500, plus an $8,500 catch-up starting at age 50." },
      { kind: "paragraph", text: "Participants who attain age 60, 61, 62, or 63 during 2027 qualify for the elevated SECURE 2.0 § 109 super catch-up of $11,750, bringing total employee elective deferrals to $37,250." },
      { kind: "paragraph", text: "Direct Roth IRA contributions for 2027 phase out between $158,000 and $173,000 MAGI for Single/Head of Household filers and between $250,000 and $260,000 for Married Filing Jointly. For 2026 the ranges are $153,000 to $168,000 and $242,000 to $252,000." },
      { kind: "formula", label: "Combined 415(c) Limit (2027)", expression: "EmployeeDeferral + EmployerMatch + AfterTax <= $75,000 (+ CatchUp)", notes: "Catch-up contributions are added after the limit." },
      { kind: "heading", level: 2, id: "separate-limits", text: "Three Separate Limits" },
      { kind: "paragraph", text: "Workplace deferrals, IRA contributions, and HSA contributions each have their own limit. Using one does not reduce the others. The deferral limit belongs to the person, not the plan, so someone who changes jobs or works two jobs during the year has one $25,500 limit in 2027 across all 401(k) and 403(b) plans." },
      { kind: "paragraph", text: "Employer contributions do not count toward the employee's limit. They count toward the higher 2027 limit of $75,000 on total additions to a plan." },
      { kind: "heading", level: 2, id: "catch-up-rules", text: "Catch-Up Contributions by Age" },
      { kind: "paragraph", text: "Eligibility depends on age at the end of the calendar year. The higher amount for ages 60 to 63 replaces the regular catch-up; it is not added to it. A participant who turns 64 during the year returns to the regular amount, which is $8,500 in 2027." },
      { kind: "paragraph", text: "A rule that took effect in 2026 changes how some catch-up contributions are made. In 2027 it covers employees whose 2026 wages from the employer were above $155,000. Their catch-up contributions must be designated Roth contributions, which means they are made after tax." },
      { kind: "paragraph", text: "The HSA catch-up starts at age 55 rather than 50. Its $1,000 amount is fixed in the statute and is not indexed." },
      { kind: "heading", level: 2, id: "ira-rules", text: "Traditional and Roth IRA Income Ranges" },
      { kind: "paragraph", text: "One annual limit covers traditional and Roth IRAs together. Contributions also cannot be more than taxable compensation for the year." },
      { kind: "paragraph", text: "Income limits work differently for the two types. A high income does not prevent a traditional IRA contribution, but it can remove the deduction when a workplace plan covers the contributor or a spouse. For 2027 the deduction phases out over these ranges:" },
      {
        kind: "list",
        ordered: false,
        items: [
          "$83,000 to $93,000 for a single filer covered at work;",
          "$133,000 to $153,000 on a joint return when the contributor is covered at work;",
          "$250,000 to $260,000 on a joint return when only the other spouse is covered at work.",
        ],
      },
      { kind: "paragraph", text: "For a Roth IRA, the income range limits the contribution itself. Inside the range the allowed amount falls in proportion, is rounded up to the next $10, and does not go below $200 until the range ends. Married people who file separately and lived together at any time in the year have a range of $0 to $10,000." },
      { kind: "heading", level: 2, id: "hsa-rules", text: "HSA Eligibility" },
      { kind: "paragraph", text: "An HSA contribution requires coverage under a high-deductible health plan, no other disqualifying coverage, and no enrollment in Medicare. For someone eligible only part of the year, the limit is generally figured month by month." },
      { kind: "paragraph", text: "There is an exception called the last-month rule. A person who is eligible on December 1 is treated as eligible for the whole year, but must stay eligible through the end of the following year. Otherwise the extra contribution becomes taxable, with an additional tax." },
      { kind: "heading", level: 2, id: "deadlines", text: "Deadlines" },
      { kind: "paragraph", text: "Employee deferrals are made through payroll, so they generally count for the year in which the pay was received. IRA and HSA contributions for 2026 can still be made until April 15, 2027, under the 2026 limits. The IRA limit is $7,500 for both 2026 and 2027." },
      { kind: "paragraph", text: "A contribution above a limit has to be corrected. An excess deferral is normally returned by the plan by April 15 of the next year. An excess IRA or HSA contribution that is not removed by the filing deadline is subject to a 6% excise tax for each year it stays in the account. The calculator shows the most the rules allow. An employer's plan can set lower limits of its own." },
    ],
  }),
  utilityPage({
    slug: "estimated-tax-safe-harbor",
    title: "Estimated Tax Safe Harbor Calculator (Form 1040-ES)",
    metaDescription: "Calculate penalty-free quarterly estimated tax payments under IRC § 6654 (90% current year vs. 100%/110% prior year).",
    agency: "IRS",
    sources: [
      source("IRS", "IRS Estimated Taxes & Form 1040-ES (IRC § 6654)", "https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes"),
      source("IRS", "IRS Publication 505 — Tax Withholding and Estimated Tax", "https://www.irs.gov/publications/p505"),
      source("IRS", "IRS Topic No. 306 — Penalty for Underpayment of Estimated Tax", "https://www.irs.gov/taxtopics/tc306"),
    ],
    leadSummary: "Compute required annual and quarterly federal estimated tax payments to avoid IRC § 6654 underpayment penalties using the 90% current-year and 100%/110% prior-year safe harbors.",
    blocks: [
      { kind: "heading", level: 2, id: "safe-harbor-mechanics", text: "Avoiding Underpayment Penalties Under IRC § 6654" },
      { kind: "paragraph", text: "Federal income tax is a pay-as-you-go system; self-employed taxpayers, investors, and retirees without sufficient withholding must make quarterly estimated payments." },
      { kind: "paragraph", text: "You satisfy the statutory safe harbor if your withholding plus timely estimated payments equal at least the lesser of 90% of current-year tax or 100% of prior-year tax (110% if prior-year AGI exceeded $150,000, or $75,000 for Married Filing Separately)." },
      { kind: "paragraph", text: "W-2 and retirement withholding is treated as paid equally across all four quarters regardless of when during the calendar year it was withheld." },
      { kind: "formula", label: "Required Annual Payment", expression: "Required = min(0.90 * CurrentYearTax, Multiplier * PriorYearTax)", notes: "Multiplier is 1.10 when PriorYearAGI > $150,000 ($75,000 MFS), else 1.00." },
      { kind: "heading", level: 2, id: "who-is-exempt", text: "When No Estimated Payment Is Required" },
      { kind: "paragraph", text: "There is no penalty when the tax still owed after withholding and refundable credits is less than $1,000. There is also none for a person who had no tax liability for the year before, if that year covered 12 months and the person was a U.S. citizen or resident throughout." },
      { kind: "paragraph", text: "Everyone else is measured against the smaller of the two safe harbor amounts. The prior-year test uses a figure already known from the last return, so it does not depend on a forecast. The current-year test depends on income that may still change." },
      { kind: "heading", level: 2, id: "worked-numbers", text: "An Example With the 110% Rule" },
      { kind: "paragraph", text: "A single filer had adjusted gross income of $160,000 last year and a total tax of $24,000. Because income was above $150,000, the prior-year test is 110% of that tax, or $26,400. If this year's tax will be $40,000, the current-year test is $36,000. The smaller figure is $26,400, and with no withholding it is paid in four installments of $6,600." },
      { kind: "paragraph", text: "Meeting a safe harbor prevents the penalty. It does not settle the tax. In this example the remaining $13,600 is due with the return in April." },
      { kind: "heading", level: 2, id: "due-dates", text: "Payment Periods Are Not Equal Quarters" },
      { kind: "paragraph", text: "The last payment for 2026 is due January 15, 2027. For 2027 the four due dates are April 15, June 15, and September 15, 2027, and January 18, 2028. The periods they cover last three, two, three, and four months. A date that falls on a weekend or legal holiday moves to the next business day, which is why the last one is not January 15." },
      { kind: "paragraph", text: "The January payment can be skipped if the return for that year is filed and all tax is paid by January 31." },
      { kind: "heading", level: 2, id: "uneven-income", text: "Uneven Income and Withholding" },
      { kind: "paragraph", text: "The penalty is figured separately for each due date. Paying the full amount in the last period does not erase a shortfall in the first one." },
      { kind: "paragraph", text: "Someone whose income arrives late in the year can use the annualized income installment method on Form 2210. It compares each payment with the income received up to that point, so a large gain in December does not create a penalty for April." },
      { kind: "paragraph", text: "Withholding follows a different rule. Unless the taxpayer proves the actual dates, it is treated as paid in equal parts through the year. Tax withheld from a December paycheck therefore counts toward April as well, while an estimated payment made in December does not." },
      { kind: "heading", level: 2, id: "penalty", text: "How the Penalty Is Figured" },
      { kind: "paragraph", text: "The charge works like interest. The rate is the federal short-term rate plus three percentage points, set each quarter, and it runs on each shortfall from the due date until the payment or the filing deadline." },
      { kind: "paragraph", text: "The IRS can waive it after a casualty, disaster, or other unusual circumstance. It can also waive it for someone who retired after reaching age 62 or became disabled in the current or prior year, if the shortfall had a reasonable cause." },
      { kind: "paragraph", text: "Farmers and fishermen have their own schedule and percentages. State estimated tax rules are separate and are not covered here." },
      { kind: "paragraph", text: "The current-year test counts all federal taxes on the return, not only income tax. Self-employment tax, the net investment income tax, and the additional tax on early retirement withdrawals are included. The figure for last year is the total tax on that return, reduced by refundable credits. It is not the balance that was due or the refund that was paid." },
    ],
  }),
  utilityPage({
    slug: "series-i-savings-bond-rates",
    title: "Series I Savings Bond Composite Rate Calculator",
    metaDescription: "Calculate exact U.S. Treasury Series I Savings Bond composite interest rates, semiannual compounding, and 3-month early redemption penalties.",
    agency: "US Treasury (TreasuryDirect)",
    sources: [
      source("US Treasury (TreasuryDirect)", "TreasuryDirect — Series I Savings Bonds Interest Rates (31 CFR § 359.13)", "https://www.treasurydirect.gov/savings-bonds/i-bonds/i-bonds-interest-rates/"),
      source("US Treasury (TreasuryDirect)", "TreasuryDirect — Series I Savings Bonds", "https://www.treasurydirect.gov/savings-bonds/i-bonds/"),
    ],
    leadSummary: "Compute the exact statutory Series I Savings Bond composite rate from the fixed rate and semiannual CPI-U inflation rate under 31 CFR § 359.13, including the deflation floor and 3-month penalty rule.",
    blocks: [
      { kind: "heading", level: 2, id: "composite-formula", text: "Exact Composite Rate Formula (31 CFR § 359.13)" },
      { kind: "paragraph", text: "Series I Savings Bonds combine a permanent fixed rate set at purchase with a variable semiannual inflation rate reset every May 1 and November 1 based on non-seasonally adjusted CPI-U." },
      { kind: "paragraph", text: "Because the statutory formula includes the cross-term (Fixed × SemiannualInflation), the composite rate slightly exceeds Fixed + 2 × SemiannualInflation whenever both terms are positive." },
      { kind: "paragraph", text: "Interest accrues monthly and compounds semiannually for up to 30 years; interest is exempt from state and local income taxes under 31 U.S.C. § 3124. Every six months the interest earned so far becomes part of the value that earns interest." },
      { kind: "formula", label: "31 CFR § 359.13 Composite Rate", expression: "Composite = max(0, round_0.01%(Fixed + 2*SemiInfl + Fixed*SemiInfl))", notes: "Example: 1.20% fixed + 1.56% semiannual inflation yields 4.34% composite." },
      { kind: "heading", level: 2, id: "current-rate", text: "The Rate for Bonds Issued Now" },
      { kind: "paragraph", text: "I bonds issued from November 2026 through April 2027 have a fixed rate of 1.40% and a semiannual inflation rate of 2.04%. The formula gives a composite rate of 5.51% for their first six months." },
      { kind: "paragraph", text: "Older bonds earn a different composite rate in the same period because each keeps the fixed rate it was issued with. A bond issued from November 2025 through April 2026 has a fixed rate of 0.90%. With the same 2.04% inflation rate it earns 5.00%." },
      { kind: "heading", level: 2, id: "rate-timing", text: "When a Bond's Rate Changes" },
      { kind: "paragraph", text: "The Treasury announces rates in May and November, but each bond changes on its own schedule. The new rate starts six months after the issue month and every six months after that. A bond issued in March changes on September 1 and March 1. It therefore picks up the May announcement in September and the November announcement in March." },
      { kind: "paragraph", text: "A bond earns interest from the first day of its issue month. The buyer receives the same interest for that month whether the purchase was made early or late in it." },
      { kind: "heading", level: 2, id: "falling-prices", text: "When Prices Fall" },
      { kind: "paragraph", text: "The inflation rate can be negative. In May 2009 it was set at -2.78%. The formula then gave a result below zero for every I bond, even those with a fixed rate of 3.60%, so the composite rate was 0.00%. The value of a bond does not go down, and the fixed rate counts again when inflation returns." },
      { kind: "heading", level: 2, id: "limits-and-redemption", text: "Purchase Limits and Redemption" },
      { kind: "paragraph", text: "An electronic bond can be bought in any amount from $25 to $10,000, to the penny. The $10,000 limit applies to each Social Security number for each calendar year. Since January 1, 2025, I bonds have been sold only in electronic form." },
      { kind: "paragraph", text: "A bond cannot be cashed in its first 12 months. If it is cashed before five years, the last three months of interest are lost. A bond held for 18 months pays 15 months of interest. Values shown by TreasuryDirect for bonds less than five years old already leave out those three months." },
      { kind: "paragraph", text: "The calculator uses one composite rate for the whole holding period. A real bond's rate resets every six months, so the result for a longer period illustrates the compounding and the penalty. It is not a forecast." },
      { kind: "heading", level: 2, id: "taxes", text: "Tax Treatment" },
      { kind: "paragraph", text: "Interest is subject to federal income tax and exempt from state and local income tax. An owner can report it each year or wait until the bond is cashed or matures. Interest may be excluded from federal income when the proceeds pay for qualified higher education expenses and the income and ownership tests are met." },
      { kind: "heading", level: 2, id: "compared-with-tips", text: "How This Differs From TIPS" },
      { kind: "paragraph", text: "Both securities follow the CPI-U. Treasury Inflation-Protected Securities are bought at auction or in the market, pay interest twice a year, and change in price when they are sold before maturity. An I bond cannot be traded, adds its interest to its value, and is redeemed by the Treasury at a known amount." },
      { kind: "paragraph", text: "The composite rate is an annual rate that applies for six months. At 5.51%, a bond grows by about half that percentage over its first half year. The new value then becomes the base for the next period, whatever the next rate turns out to be." },
    ],
  }),
  utilityPage({
    slug: "treasury-bill-auction-yields",
    title: "Treasury Bill Price and Investment Rate Calculator",
    metaDescription: "Convert U.S. Treasury Bill auction discount rates to purchase price per $100, Bond Equivalent Investment Rate, and effective annual yield.",
    agency: "US Treasury (Fiscal Data)",
    sources: [
      source("US Treasury (Fiscal Data)", "TreasuryDirect — Marketable Treasury Bills & 31 CFR Part 356 Appendix B", "https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics"),
      source("US Treasury (TreasuryDirect)", "TreasuryDirect — Treasury Bills", "https://www.treasurydirect.gov/marketable-securities/treasury-bills/"),
    ],
    leadSummary: "Translate any U.S. Treasury Bill auction high discount rate into exact purchase price, maturity discount, Bond Equivalent Investment Rate, and compounded yield using 31 CFR Part 356 Appendix B.",
    blocks: [
      { kind: "heading", level: 2, id: "discount-vs-bey", text: "Discount Rate vs. Investment Rate (Bond Equivalent Yield)" },
      { kind: "paragraph", text: "Treasury Bills are zero-coupon obligations sold at a discount from face value in $100 increments and redeemed at full par value at maturity." },
      { kind: "paragraph", text: "The quoted bank discount rate uses a 360-day year divided by par value, whereas the Investment Rate (Bond Equivalent Yield) divides earnings by the actual purchase price on a 365-day (or 366-day leap-year) basis." },
      { kind: "paragraph", text: "For bills with more than half a year to maturity (such as 52-week T-Bills), 31 CFR Part 356 Appendix B specifies the exact semiannual compounding quadratic formula for Investment Rate." },
      { kind: "formula", label: "31 CFR Part 356 Price", expression: "P = 100 * (1 - (Days * DiscountRate) / 360)", notes: "Investment Rate up to half a year: i = ((100 - P) / P) * (DaysInYear / Days)." },
      { kind: "heading", level: 2, id: "reading-an-example", text: "Following One Bill From Price to Yield" },
      { kind: "paragraph", text: "Take $10,000 of a 13-week bill at a discount rate of 4.50%. The table on this page gives the price: $9,886.25. At maturity the holder receives $10,000, so the interest is $113.75." },
      { kind: "paragraph", text: "The discount rate measures that $113.75 against the face value and a 360-day year. The investment rate measures it against the $9,886.25 actually paid and a full calendar year. The investment rate is higher for both reasons, and the gap grows with the term and with the level of rates." },
      { kind: "heading", level: 2, id: "comparing", text: "Which Rate to Compare With Other Yields" },
      { kind: "paragraph", text: "The discount rate exists because it makes prices easy to calculate. It is not a return on the money invested. The investment rate is stated on the same basis as the yield on a Treasury note or bond, so it is the figure that lines up with other quoted yields." },
      { kind: "paragraph", text: "The effective annual yield goes one step further. It assumes the proceeds are reinvested at the same rate until a full year has passed. Actual rates at each renewal will differ, so it describes the current rate rather than a guaranteed result." },
      { kind: "heading", level: 2, id: "auctions", text: "How the Auctions Work" },
      { kind: "paragraph", text: "Bills are issued for 4, 6, 8, 13, 17, 26, and 52 weeks. The 52-week bill is auctioned every four weeks and the others every week. The minimum purchase is $100." },
      { kind: "paragraph", text: "Most individuals bid noncompetitively, which means they agree to accept the rate set by the auction. One buyer can bid for up to $10,000,000 this way in a single auction. Competitive bidders name the rate they will accept. The Treasury fills the noncompetitive bids first, then accepts competitive bids from the lowest rate upward until the offering is filled." },
      { kind: "paragraph", text: "Every successful bidder pays the same price, set by the highest accepted rate. That rate is the figure published as the high rate, and it is the number to enter in the calculator." },
      { kind: "heading", level: 2, id: "leap-years", text: "Why the Day Count Matters" },
      { kind: "paragraph", text: "The investment rate uses a 365-day year, or 366 days if the year after the issue date includes February 29. That is the case for bills issued from March 1, 2027, through February 28, 2028. The price formula always uses 360 days. A 26-week bill has 182 days, so it uses the simple formula. A 52-week bill has 364 days and uses the longer formula, which allows for the fact that a note or bond would have paid interest halfway through." },
      { kind: "heading", level: 2, id: "before-maturity", text: "Selling Early and Taxes" },
      { kind: "paragraph", text: "The calculator assumes the bill is held to maturity. A bill can be sold earlier in the market, but the price then depends on current rates and can be more or less than the purchase price plus the interest earned so far." },
      { kind: "paragraph", text: "The interest is subject to federal income tax and exempt from state and local income tax. For most individuals it counts in the year the bill matures, so a bill bought in one year and maturing in the next is reported in the second year." },
      { kind: "paragraph", text: "The Treasury also sells cash management bills when it needs short-term funds. They have no regular schedule and are not sold through TreasuryDirect." },
      { kind: "paragraph", text: "Auction results, including the high rate and the price, are published on the day of each auction. The calculator can be checked against them by entering the high rate and the number of days for that bill. The price should match to six decimal places." },
    ],
  }),
  utilityPage({
    slug: "social-security-pia-bend-points",
    title: "2027 Social Security Benefit Formula and Bend Points",
    metaDescription: "Calculate a Social Security Primary Insurance Amount (PIA) from AIME using the 2027 SSA bend points of $1,340 and $8,077, or those for 2026.",
    agency: "SSA",
    sources: [
      source("SSA", "SSA Office of the Chief Actuary — Benefit Formula Bend Points", "https://www.ssa.gov/oact/cola/bendpoints.html"),
    ],
    leadSummary: "Compute your Social Security Primary Insurance Amount (PIA) at Full Retirement Age from Average Indexed Monthly Earnings (AIME) using the statutory 90% / 32% / 15% progressive formula.",
    blocks: [
      { kind: "heading", level: 2, id: "pia-mechanics", text: "How AIME Converts to Monthly PIA" },
      { kind: "paragraph", text: "Social Security indexes your highest 35 years of covered earnings to national average wage growth, sums them, divides by 420 months, and floors the result to the next lower whole dollar to determine AIME." },
      { kind: "paragraph", text: "The 90% / 32% / 15% formula is strongly progressive: lower lifetime earners replace a much higher share of pre-retirement wages than earners above the second bend point." },
      { kind: "paragraph", text: "Per 42 U.S.C. § 415(a)(1)(A), the sum of the three tiers is rounded down to the next lower multiple of $0.10 to establish the official Primary Insurance Amount." },
      { kind: "formula", label: "2027 PIA Formula", expression: "PIA = floor_0.10(0.90*min(AIME,1340) + 0.32*clamp(AIME-1340,0,6737) + 0.15*max(0,AIME-8077))", notes: "Bend points are locked to the year a worker first reaches age 62." },
      { kind: "heading", level: 2, id: "aime-steps", text: "From Earnings to Average Monthly Earnings" },
      { kind: "paragraph", text: "The average starts from covered earnings, meaning wages and self-employment income on which Social Security tax was paid. Each year counts only up to that year's wage base, which is $192,300 in 2027." },
      {
        kind: "list",
        ordered: false,
        items: [
          "Earnings through the year a worker turns 60 are indexed to national average wages. Earnings after that count at face value.",
          "The highest 35 years are kept. A worker with fewer than 35 years has zeros in the missing years.",
          "The total is divided by 420, the number of months in 35 years, and rounded down to a whole dollar.",
        ],
      },
      { kind: "paragraph", text: "A year of zero earnings lowers the average, and a new year of higher earnings replaces the lowest year in the 35. The calculator starts after these steps, so it needs the average as an input. The Social Security Statement shows the earnings record behind it." },
      { kind: "heading", level: 2, id: "replacement-rates", text: "What the Three Percentages Do" },
      { kind: "paragraph", text: "The formula replaces a large share of low average earnings and a smaller share of high ones. With the 2027 figures, a worker whose average equals the first bend point of $1,340 gets $1,206.00 a month, which is 90% of the average. At the second bend point of $8,077 the amount is $3,361.80, or 41.6%." },
      { kind: "paragraph", text: "The percentages also show what more earnings are worth. Below the first bend point an extra dollar of average monthly earnings adds 90 cents a month. Between the bend points it adds 32 cents. Above the second it adds 15 cents." },
      { kind: "heading", level: 2, id: "which-year", text: "Which Year's Bend Points Apply" },
      { kind: "paragraph", text: "Bend points belong to the year a worker turns 62, becomes disabled, or dies. The 2027 figures are for people who turn 62 in 2027, born in 1965. Someone who turned 62 in an earlier year keeps that year's bend points, even if the first benefit is paid in 2027." },
      { kind: "paragraph", text: "The percentages of 90%, 32%, and 15% are fixed in the statute. The dollar amounts follow the national average wage index, which has usually grown faster than prices. After age 62 the calculated amount is adjusted by the annual cost-of-living increase instead, whether or not benefits have started." },
      { kind: "heading", level: 2, id: "not-the-payment", text: "Why the Payment Is Usually a Different Number" },
      { kind: "paragraph", text: "The primary insurance amount is what a worker receives by starting at full retirement age, which is 67 for people born in 1960 or later. Starting earlier reduces it, and starting later raises it. Benefits for a spouse, a child, or a survivor are also set as shares of the worker's amount." },
      { kind: "paragraph", text: "Medicare Part B premiums are normally deducted before payment. Income tax can apply to part of the benefit, and an earnings test can hold back payments before full retirement age." },
      { kind: "paragraph", text: "A separate rule once reduced the formula for people who also had a pension from work not covered by Social Security. The Social Security Fairness Act of 2023, signed in January 2025, ended that reduction for benefits payable after December 2023." },
      { kind: "heading", level: 2, id: "rounding", text: "Rounding" },
      { kind: "paragraph", text: "The primary insurance amount is rounded down to the next lower ten cents. The monthly payment is later rounded down to a whole dollar, after any reduction, credit, or Part B premium. Small differences between this page and an official notice usually come from those steps." },
      { kind: "paragraph", text: "The bend points rose by more than prices in 2027 because average wages did." },
    ],
  }),
  utilityPage({
    slug: "social-security-claiming-breakeven",
    title: "Social Security at 62, 67, or 70: Breakeven Calculator",
    metaDescription: "Compare monthly benefits and cumulative lifetime breakeven age for Social Security claiming ages 62 to 70 under 42 U.S.C. §§ 402(q) and 402(w).",
    agency: "SSA",
    sources: [
      source("SSA", "SSA Retirement Benefits — Early Reduction & Delayed Retirement Credits", "https://www.ssa.gov/benefits/retirement/planner/agereduction.html"),
      source("Federal Register", "20 CFR §§ 404.311, 404.313 and 404.409 (first month, delayed credits, full retirement age)", "https://www.ecfr.gov/current/title-20/chapter-III/part-404/subpart-D"),
    ],
    leadSummary: "Calculate exact early-claiming reductions, 8%-per-year Delayed Retirement Credits, and cumulative lifetime breakeven ages under 42 U.S.C. §§ 402(q), 402(w), and 416(l).",
    blocks: [
      { kind: "heading", level: 2, id: "statutory-factors", text: "Early Reduction & Delayed Retirement Credits" },
      { kind: "paragraph", text: "Claiming before Full Retirement Age permanently reduces your benefit by 5/9 of 1% per month for the first 36 early months and 5/12 of 1% for each additional month beyond 36." },
      { kind: "paragraph", text: "Delaying past Full Retirement Age earns Delayed Retirement Credits of 2/3 of 1% per month (+8.0% per full year) up to age 70, after which no further credits accrue." },
      { kind: "paragraph", text: "For workers born in 1960 or later (FRA 67), waiting from age 62 (70% of PIA) to age 70 (124% of PIA) increases the permanent monthly benefit by 77.1%, with cumulative nominal breakeven near age 80.4." },
      { kind: "formula", label: "Early Reduction", expression: "Reduction = min(36, m) * (5/900) + max(0, m - 36) * (5/1200)", notes: "Delayed credit for birthYear >= 1943: +2/300 per delayed month up to age 70." },
      { kind: "heading", level: 2, id: "reading-breakeven", text: "How the Breakeven Age Is Found" },
      { kind: "paragraph", text: "Starting early gives more payments. Starting late gives larger ones. The breakeven age is the point at which the two running totals are equal. Before it, the early start has paid more in total. After it, the late start has." },
      { kind: "paragraph", text: "Take a full benefit of $1,000 a month and full retirement age of 67. Starting at 62 pays $700, and starting at 70 pays $1,240. By age 70 the early start has paid 96 months of $700, or $67,200. From then on the later start pays $540 a month more. Closing the gap takes about 124 months, which puts the breakeven near age 80.4." },
      { kind: "paragraph", text: "The size of the benefit does not change that age. Both totals rise and fall together, so only the claiming ages and full retirement age matter." },
      { kind: "heading", level: 2, id: "full-retirement-age", text: "Full Retirement Age by Birth Year" },
      { kind: "paragraph", text: "Full retirement age is 66 for people born from 1943 through 1954. It then rises by two months for each birth year, reaching 66 and 10 months for people born in 1959. For those born in 1960 or later it is 67." },
      { kind: "paragraph", text: "The adjustment counts months, not years. Someone who starts five months early loses five monthly steps, and someone who waits five months past full retirement age gains five." },
      { kind: "heading", level: 2, id: "what-it-leaves-out", text: "What the Comparison Leaves Out" },
      { kind: "paragraph", text: "A breakeven age compares two totals in today's dollars. It is not a prediction of how long anyone will live. It also leaves out several things that differ from person to person:" },
      {
        kind: "list",
        ordered: false,
        items: [
          "Cost-of-living adjustments apply to both choices, so they do not move the breakeven much in constant dollars.",
          "Money received earlier could be saved or used to pay down debt. That would move the breakeven to a later age.",
          "Income taxes can take a different share of a larger benefit.",
          "The earnings test can hold back benefits for a person who claims early and keeps working.",
        ],
      },
      { kind: "heading", level: 2, id: "family-benefits", text: "Effects on a Spouse or Survivor" },
      { kind: "paragraph", text: "A worker's claiming age can affect someone else. After the worker dies, a surviving spouse's benefit is generally based on what the worker was receiving, including any delayed retirement credits. When one spouse has a much larger benefit, the breakeven for the couple can therefore differ from the breakeven for the worker alone." },
      { kind: "paragraph", text: "A benefit paid to a living spouse follows other rules. It does not earn delayed retirement credits, and its reduction for an early start is figured with different monthly fractions." },
      { kind: "heading", level: 2, id: "practical-timing", text: "Rules That Affect the First Payment" },
      { kind: "paragraph", text: "Retirement benefits can start only for a month in which the person is 62 for the whole month. Benefits are paid in the month after the month they are due for." },
      { kind: "paragraph", text: "Delayed retirement credits stop at age 70. There is no increase for waiting longer. Credits earned during a year are generally added the following January, except that a person who reaches 70 receives all of them that month." },
      { kind: "paragraph", text: "Medicare has its own enrollment period around age 65. It does not depend on whether Social Security benefits have started." },
      { kind: "paragraph", text: "The calculator adds up monthly amounts without interest, taxes, or price changes. It compares two starting ages at a time. A different pair gives a different breakeven age, so there is no single age that applies to every choice." },
    ],
  }),
  utilityPage({
    slug: "social-security-cola-adjustments",
    title: "Social Security COLA Formula Calculator",
    metaDescription: "Compute Social Security Cost-of-Living Adjustments using the statutory Q3 CPI-W average method under 42 U.S.C. § 415(i).",
    agency: "SSA",
    sources: [
      source("SSA", "SSA Cost-of-Living Adjustment (COLA) History & Computation (42 U.S.C. § 415(i))", "https://www.ssa.gov/oact/cola/colaseries.html"),
    ],
    leadSummary: "Replicate the Social Security Administration's official annual Cost-of-Living Adjustment (COLA) computation from third-quarter BLS CPI-W (CWUR0000SA0) index values.",
    blocks: [
      { kind: "heading", level: 2, id: "cpiw-q3-method", text: "Why SSA Uses Q3 CPI-W (Not CPI-U)" },
      { kind: "paragraph", text: "Under 42 U.S.C. § 415(i), annual Social Security COLAs are indexed specifically to the Consumer Price Index for Urban Wage Earners and Clerical Workers (CPI-W, series CWUR0000SA0), not the headline CPI-U." },
      { kind: "paragraph", text: "SSA averages the unadjusted CPI-W figures for July, August, and September, compares that Q3 average to the prior high-water base Q3 average, and rounds the percentage increase to the nearest one-tenth of 1%." },
      { kind: "paragraph", text: "If third-quarter CPI-W declines year-over-year, the statutory COLA floors at 0.0%—monthly benefits are never reduced—and the prior peak Q3 average stays the base for future years." },
      { kind: "formula", label: "42 U.S.C. § 415(i) COLA", expression: "COLA% = max(0, round_0.1%(((Q3_Curr - Q3_Base) / Q3_Base) * 100))", notes: "Adjusted PIA is floored to the next lower $0.10." },
      { kind: "heading", level: 2, id: "timeline", text: "From the September Index to the January Payment" },
      { kind: "paragraph", text: "The calculation needs three monthly figures, so it cannot be finished until the September CPI-W is published in October. SSA announces the adjustment the same day. It applies to benefits for December, which are paid in January. Supplemental Security Income payments change with the January payment as well." },
      { kind: "paragraph", text: "For 2027, the third-quarter average rose from 317.265 to 328.746. That is an increase of 3.62%, which rounds to 3.6%. The benefit paid in January 2027 is the first with that increase." },
      { kind: "heading", level: 2, id: "compounding", text: "How Adjustments Add Up" },
      { kind: "paragraph", text: "Each adjustment is applied to a benefit that already includes the earlier ones. The five adjustments in the table on this page were 8.7%, 3.2%, 2.5%, 2.8%, and 3.6%. Added together they come to 20.8%. Compounded, they raised a benefit by 22.5%." },
      { kind: "paragraph", text: "Rounding makes small differences. The adjustment itself is rounded to the nearest tenth of a percent, the primary insurance amount is rounded down to ten cents, and the monthly payment is rounded down to a whole dollar." },
      { kind: "heading", level: 2, id: "what-moves", text: "What the Adjustment Changes and What It Does Not" },
      { kind: "paragraph", text: "The adjustment applies to retirement, survivor, and disability benefits. It also applies to people who are 62 or older and have not claimed yet, because it raises the primary insurance amount their future benefit is based on." },
      { kind: "paragraph", text: "Other Social Security amounts follow wages, not prices. The taxable wage base, the bend points, and the earnings test limits all use the national average wage index. For 2027 the adjustment is 3.6%, while the wage base rises from $184,500 in 2026 to $192,300, an increase of 4.2%." },
      { kind: "paragraph", text: "The income thresholds that decide whether benefits are taxed do not move at all." },
      { kind: "heading", level: 2, id: "net-payment", text: "Why a Payment Can Rise by Less" },
      { kind: "paragraph", text: "Medicare Part B premiums are usually deducted from the benefit. When the premium rises, part of the adjustment goes to the premium. A rule known as hold harmless prevents a higher standard premium from reducing the net payment for most people who have it deducted. It does not cover people who pay income-related surcharges or who are new to Part B." },
      { kind: "heading", level: 2, id: "zero-years", text: "Years With No Adjustment" },
      { kind: "paragraph", text: "There was no adjustment for 2010, 2011, or 2016, because the third-quarter average had not passed its earlier high. When that happens, the comparison for the next year still uses the older, higher average. Prices must first recover to that level before an adjustment is paid." },
      { kind: "heading", level: 2, id: "choice-of-index", text: "Why the Index Matters" },
      { kind: "paragraph", text: "The CPI-W covers households that get more than half their income from clerical or wage jobs. At least one earner must also have worked in such a job for 37 weeks of the past year. That is about 28% of the population, while the CPI-U covers about 88%. The two groups spend their money differently, so the inflation rate reported in the news will not match the adjustment exactly." },
      { kind: "paragraph", text: "The published adjustment is also a national figure. It does not reflect prices in a particular city or the spending of a particular household." },
      { kind: "paragraph", text: "The calculator accepts any two third-quarter averages, so it can be used with earlier years or with a possible future figure. A result based on monthly figures that are not all published yet is only an estimate. Three complete months are needed, and one unusual month can change the rounded result by a tenth of a point. The official figure is the one SSA announces in October each year." },
    ],
  }),
  utilityPage({
    slug: "medicare-part-b-irmaa-brackets",
    title: "2027 Medicare IRMAA Brackets for Part B and Part D",
    metaDescription: "Check the 2027 Medicare Part B standard premium ($209.40) and 6-tier IRMAA Part B & Part D surcharges based on 2025 Modified AGI.",
    agency: "CMS",
    sources: [
      source("Federal Register", "20 CFR Part 418, Subpart B (income used and life-changing events)", "https://www.ecfr.gov/current/title-20/chapter-III/part-418/subpart-B"),
    ],
    leadSummary: "Calculate monthly and annual Medicare Part B premiums and Part B/Part D Income-Related Monthly Adjustment Amounts (IRMAA) across all six cliff thresholds.",
    blocks: [
      { kind: "heading", level: 2, id: "irmaa-cliffs", text: "The $1 IRMAA Cliff & 2-Year Lookback" },
      { kind: "paragraph", text: "Unlike marginal income tax brackets, IRMAA brackets operate as strict cliffs: exceeding a threshold by $1 triggers the entire higher monthly surcharge for all 12 months of the calendar year." },
      { kind: "paragraph", text: "SSA determines 2027 IRMAA tiers using your IRS-reported Modified Adjusted Gross Income (AGI plus tax-exempt municipal bond interest) from tax year 2025." },
      { kind: "paragraph", text: "Beneficiaries who experienced a qualifying life-changing event—such as retirement, work reduction, marriage, divorce, or death of a spouse—may request a redetermination using Form SSA-44." },
      { kind: "formula", label: "Annual Per-Person Cost", expression: "AnnualCost = 12 * (PartBStandard + PartBIrmaa + PartDIrmaa)", notes: "This is the cost for one person." },
      { kind: "heading", level: 2, id: "cliff-example", text: "What One Dollar Can Cost" },
      { kind: "paragraph", text: "A single person with 2025 income of $112,000 pays the standard $209.40 a month for Part B in 2027. At $112,001 the surcharge is $83.70 a month for Part B and $15.40 a month for Part D. Over a year that is $1,189.20 more, for one dollar of extra income." },
      { kind: "paragraph", text: "The step is the same at every point inside a tier. A person near the bottom of a tier and a person near the top pay the same amount." },
      { kind: "heading", level: 2, id: "income-used", text: "Which Income Counts" },
      { kind: "paragraph", text: "The figure is adjusted gross income plus tax-exempt interest from the return filed for 2025. It includes wages, pensions, taxable Social Security benefits, capital gains, and withdrawals from traditional retirement accounts. Converting a traditional IRA to a Roth IRA also adds to it. Qualified withdrawals from a Roth IRA do not." },
      { kind: "paragraph", text: "A one-time event, such as the sale of property, can therefore raise premiums two years later and for that year only. SSA looks at a new return each year. If the 2025 return was not available, SSA may use 2024 and correct the amount later." },
      { kind: "heading", level: 2, id: "filing-status-rules", text: "Filing Status Changes the Tiers" },
      { kind: "paragraph", text: "Joint filers have limits twice as high as single filers through the fourth tier. The top tier starts at $500,000 for a single filer and at $750,000 for joint filers." },
      { kind: "paragraph", text: "Married people who lived together and file separately have a much shorter scale. For 2027, income of $112,000 or less carries no surcharge. Above that, and below $388,000, the Part B surcharge is already $460.60. At $388,000 or more it is $502.40." },
      { kind: "heading", level: 2, id: "share-of-cost", text: "Why the Amounts Are What They Are" },
      { kind: "paragraph", text: "The standard premium is set to cover about 25% of the average cost of Part B for people aged 65 and over. General revenue pays the rest. People in the higher tiers pay premiums that cover 35%, 50%, 65%, 80%, or 85% of that cost. When Part B costs rise, every tier rises with them. That is why each Part B surcharge in the table below went up by 3.1% or 3.2% in 2027, much like the standard premium." },
      { kind: "heading", level: 2, id: "part-d", text: "The Part D Surcharge" },
      { kind: "paragraph", text: "The Part D surcharge is paid to Medicare, in addition to the premium charged by the drug plan. It applies even when the plan's own premium is zero, and also when drug coverage comes through a Medicare Advantage plan. It is normally deducted from Social Security benefits." },
      { kind: "heading", level: 2, id: "changing-a-decision", text: "When the Decision Can Be Changed" },
      { kind: "paragraph", text: "A higher income in 2025 is not by itself a reason to change the amount. The life-changing events on Form SSA-44 include marriage, divorce, the death of a spouse, stopping or reducing work, and the loss of certain property or pension income. A gain from selling an investment is not on the list." },
      { kind: "paragraph", text: "A person who amended the 2025 return, or whose return data were wrong, can also ask SSA to use the corrected figure." },
      { kind: "paragraph", text: "Each person's surcharge is figured separately, but both spouses on a joint return are placed in a tier by their combined income. If both are enrolled, the household pays the surcharge twice. The calculator shows the amount for one person. Late enrollment penalties, which some people pay on top of the premium, are not included. The surcharge is also separate from the Part B deductible and coinsurance, which are the same for every tier. It is reviewed each year, so a surcharge in 2027 does not mean one in 2028." },
    ],
  }),
  utilityPage({
    slug: "va-combined-disability-rating",
    title: "Combined Disability Rating Calculator for Veterans",
    metaDescription: "Calculate exact VA combined disability ratings using 38 CFR § 4.25 whole-person math and the 38 CFR § 4.26 bilateral extremity factor.",
    agency: "VA",
    sources: [
      source("VA (38 CFR § 4.25)", "38 CFR § 4.25 (Combined Ratings Table) & § 4.26 (Bilateral Factor)", "https://www.ecfr.gov/current/title-38/chapter-I/part-4/subpart-A/section-4.25"),
      source("VA (38 CFR § 4.25)", "38 CFR § 4.26 (Bilateral Factor)", "https://www.ecfr.gov/current/title-38/chapter-I/part-4/subpart-A/section-4.26"),
      source("VA (38 CFR § 4.25)", "38 CFR § 4.16 (Total Disability Ratings Based on Unemployability)", "https://www.ecfr.gov/current/title-38/chapter-I/part-4/subpart-A/section-4.16"),
    ],
    leadSummary: "Compute combined disability percentages for VA compensation using 38 CFR § 4.25 descending whole-person rounding, the 38 CFR § 4.26 +10% bilateral factor, and final nearest-10% rounding.",
    blocks: [
      { kind: "heading", level: 2, id: "whole-person-math", text: "Whole-Person Combining & Bilateral Factor" },
      { kind: "paragraph", text: "VA disability percentages do not add linearly; each successive disability applies only to the remaining non-disabled ('efficient') portion of the veteran, ordered from highest percentage to lowest." },
      { kind: "paragraph", text: "Under 38 CFR § 4.25, each intermediate combination is rounded to the nearest whole integer before combining the next disability, and the final combined value is rounded to the nearest 10% (values ending in 5 round upward)." },
      { kind: "paragraph", text: "When paired left and right arms or paired left and right legs are service-connected, 38 CFR § 4.26 combines those bilateral ratings first, adds 10% of that combined value, and applies the bonus whenever it produces an equal or higher final rating." },
      { kind: "formula", label: "38 CFR § 4.25 Step", expression: "Combined_k = round(Combined_{k-1} + (100 - Combined_{k-1}) * Rating_k / 100)", notes: "Final VA rating rounds to nearest 10%; e.g. 64% -> 60%, 65% -> 70%." },
      { kind: "heading", level: 2, id: "step-by-step", text: "Working Through Two Ratings" },
      { kind: "paragraph", text: "Start with the highest rating. A veteran rated 50% for one condition is treated as 50% able. A second rating of 30% applies to the remaining 50%, which adds 15 points. The combined value is 65%, and it rounds up to 70%. Simple addition would have given 80%." },
      { kind: "paragraph", text: "The order of the ratings does not change the result much, but the regulation fixes it: from the most severe to the least. Each step in the table is rounded to a whole number before the next rating is applied." },
      { kind: "heading", level: 2, id: "bilateral-example", text: "Working Through the Bilateral Factor" },
      { kind: "paragraph", text: "The factor applies when both arms, both legs, or paired muscles are affected. The ratings for the two sides are combined first. Ten percent of that value is then added to it, not combined with it." },
      { kind: "paragraph", text: "Suppose the right leg is rated 20% and the left leg 10%. They combine to 28%. One tenth of that is 2.8, so the value for both legs becomes 30.8%, which rounds to 31%. That figure is then combined with any other ratings as if it were a single disability. With a separate rating of 50%, the result is 66%, which rounds to 70%." },
      { kind: "paragraph", text: "Paragraph (d) of the rule deals with a side effect. In some combinations, leaving one or more paired disabilities out of the bilateral calculation gives a higher result. The rating agency then leaves them out and combines them separately. The calculator applies the factor only when it does not lower the final rating." },
      { kind: "heading", level: 2, id: "high-ratings", text: "Why High Ratings Are Hard to Raise" },
      { kind: "paragraph", text: "Each new rating applies to a smaller remainder. At a combined value of 90%, another 50% rating adds only five points and gives 95%, which rounds to 100%. A further 10% rating at that level would add a single point and leave the final rating at 90%." },
      { kind: "paragraph", text: "A veteran whose combined rating is below 100% may still be paid at that rate if service-connected disabilities prevent substantially gainful work. Under 38 CFR § 4.16 this generally requires one disability rated at 60% or more, or a combined rating of 70% or more with at least one disability at 40%." },
      { kind: "heading", level: 2, id: "limits-of-the-math", text: "What the Calculator Does Not Decide" },
      { kind: "paragraph", text: "The calculator combines ratings that have already been assigned. It does not assign a rating to a condition. That depends on medical evidence and on the diagnostic codes in the rating schedule." },
      { kind: "paragraph", text: "The same symptoms cannot be rated twice under different diagnoses. This rule, in 38 CFR § 4.14, is known as the avoidance of pyramiding. Special monthly compensation for certain losses is paid under separate rules and is not part of the combined rating." },
      { kind: "heading", level: 2, id: "rating-and-payment", text: "From Rating to Payment" },
      { kind: "paragraph", text: "The final rating sets the monthly payment. Congress sets the payment rates, and they normally rise with the Social Security cost-of-living adjustment. Veterans rated 30% or more receive additional amounts for a spouse, children, or dependent parents. VA publishes the current payment tables. This page covers the rating only, because the combining rules do not change when payment rates do." },
      { kind: "paragraph", text: "A rating of 0% is still a finding that a condition is service-connected. It adds nothing to the combined value." },
    ],
  }),
  utilityPage({
    slug: "cpi-u-purchasing-power",
    title: "Inflation Calculator: Purchasing Power Since 1970",
    metaDescription: "Calculate historical U.S. dollar purchasing power, cumulative inflation, and compound annual inflation from 1970 to 2025 using BLS CPI-U annual averages.",
    agency: "BLS",
    sources: [
      source("BLS", "U.S. Bureau of Labor Statistics — CPI-U All Urban Consumers (CUUR0000SA0)", "https://www.bls.gov/cpi/"),
    ],
    leadSummary: "Measure U.S. dollar purchasing power across years using the official Bureau of Labor Statistics Consumer Price Index for All Urban Consumers (CPI-U, 1982–84 = 100).",
    blocks: [
      { kind: "heading", level: 2, id: "cpi-methodology", text: "Official BLS CPI-U Ratio Methodology" },
      { kind: "paragraph", text: "The Bureau of Labor Statistics publishes CPI-U (series CUUR0000SA0) to measure average change over time in prices paid by urban consumers for a representative basket of goods and services." },
      { kind: "paragraph", text: "To express a base-year dollar amount in target-year dollars, multiply the original amount by the ratio of the target-year CPI-U index to the base-year CPI-U index." },
      { kind: "paragraph", text: "Unlike CPI-W (used by Social Security for annual COLAs) or Chained CPI-U (used by the IRS for income tax bracket indexing under IRC § 1(f)), the headline CPI-U covers all urban households, about 88% of the U.S. population." },
      { kind: "formula", label: "Purchasing Power Ratio", expression: "AdjustedAmount = OriginalAmount * (CPI_Target / CPI_Base)", notes: "Index base period: 1982–1984 = 100.0." },
      { kind: "heading", level: 2, id: "reading-the-result", text: "Reading a Result" },
      { kind: "paragraph", text: "An item that cost $100 at 2000 prices would cost $186.96 at 2025 prices, if its price had moved exactly with the index. The reverse is also true: $186.96 in 2025 buys what $100 bought in 2000." },
      { kind: "paragraph", text: "The calculator also gives an annual rate. It is the constant yearly increase that would turn the first index value into the second. Actual inflation was higher in some years and lower in others." },
      { kind: "paragraph", text: "Dividing the later index by the earlier one is all the formula needs. The base period of 1982 to 1984 only sets the scale, so changing it would not change any result." },
      { kind: "heading", level: 2, id: "annual-averages", text: "Annual Averages and Single Months" },
      { kind: "paragraph", text: "This page uses annual averages. They suit amounts that were earned or spent over a year, such as a salary. A comparison between two particular months can give a slightly different figure, because prices move within a year." },
      { kind: "paragraph", text: "The 2025 average has a gap. BLS did not publish an index for October 2025, when a lapse in federal funding stopped data collection. The figure used here is the average of the eleven published months. There is no 2026 value yet, because the December 2026 index is not published until January 2027." },
      { kind: "heading", level: 2, id: "what-it-measures", text: "What the Index Measures" },
      { kind: "paragraph", text: "The index follows the price of a market basket of goods and services. Each category in it, such as housing or transportation, is weighted by how much consumers spend on it. The spending figures come from the Consumer Expenditure Survey, which the Census Bureau carries out for BLS. Housing has the largest weight, at more than 40% of the total." },
      { kind: "paragraph", text: "For homeowners the index does not use house prices or mortgage payments, because buying a home is treated as an investment. It uses owners' equivalent rent, an estimate of what owners would pay to rent their own homes. BLS works it out from the rents of comparable units. It asks about each rent only once every six months, so changes in the rental market reach the index slowly. This rent has a weight of about 23% in the CPI and about 11% in the price index for personal consumption expenditures, which the Commerce Department publishes. That is one reason the two measures of inflation can differ." },
      { kind: "heading", level: 2, id: "personal-inflation", text: "Why Your Own Costs May Differ" },
      { kind: "paragraph", text: "The index is an average. A household that rents, drives long distances, or has high medical bills may see its costs rise faster or slower. This calculator uses only the national average." },
      { kind: "heading", level: 2, id: "which-index", text: "Which Version Is Used Where" },
      { kind: "paragraph", text: "Federal law uses several related indexes. Savings bonds and inflation-protected Treasury securities use the CPI-U without seasonal adjustment. Social Security uses the CPI-W. Tax brackets use the Chained CPI-U, which allows for shoppers switching between products as prices change and usually rises a little more slowly." },
      { kind: "paragraph", text: "BLS also publishes the index with regular seasonal movements removed, which makes one month easier to compare with the next. This calculator uses the unadjusted index, which is the one that federal benefits and savings bonds follow." },
      { kind: "paragraph", text: "The index values used here come from the BLS public data series and are published to three decimal places from 2007 on. Earlier years were published to one decimal place, so results for those years are slightly less precise." },
    ],
  }),
];

const linkTo = (page: PageSourceDocument): InternalLink => ({ href: page.urlPath, label: page.title });

/** Suggestions need every title, so they are added once all 30 pages exist. */
const utilityPages = [...WAVE1_UTILITY_PAGES, ...WAVE2_UTILITY_PAGES];
export const ALL_UTILITY_PAGES: readonly PageSourceDocument[] = utilityPages.map((page) => ({
  ...page,
  relatedLinks: RELATED[page.slug]!.map((slug) => linkTo(utilityPages.find((p) => p.slug === slug)!)),
}));

type NeutralPageInput = Pick<PageSourceDocument, "urlPath" | "slug" | "title" | "metaDescription" | "leadSummary" | "blocks"> & Partial<Pick<PageSourceDocument, "updatedUtc">>;

function neutralPage(input: NeutralPageInput): PageSourceDocument {
  return {
    updatedUtc: PUBLISHED_UTC,
    ...input,
    plane: "neutral_site",
    cohort: "neutral",
    agency: "LatestBreaking",
    publishedUtc: PUBLISHED_UTC,
    deskLocalDate: DESK_DATE,
    attribution: { kind: "not_applicable" },
    sensitiveEvent: "none",
    sources: [],
  };
}

function calculatorLinks(slugs: readonly string[]): readonly InternalLink[] {
  return slugs.map((slug) => {
    const page = ALL_UTILITY_PAGES.find((p) => p.slug === slug);
    if (!page) throw new Error(`No calculator page '${slug}'`);
    return linkTo(page);
  });
}

/** The home page shows the newest briefs, and as many calculators. */
const HOME_HIGHLIGHTS = 3;
const HOME_CALCULATORS = ["federal-income-tax-brackets", "social-security-claiming-breakeven", "payroll-withholding-tables"] as const;

const latest = (dates: readonly UtcTimestamp[]): UtcTimestamp => dates.reduce((a, b) => (a > b ? a : b), PUBLISHED_UTC);

const REVISION_LABELS: Readonly<Record<RevisionClass, string>> = {
  our_bug: "Our error",
  agency_correction: "Corrected by the agency",
  new_vintage: "Revised by the agency",
  cancelled: "Withdrawn",
};

/** Every revision of every brief, newest first. The page is written by the records, not by hand. */
function correctionLog(briefs: readonly PageSourceDocument[]): readonly ContentBlock[] {
  const rows = briefs.flatMap((p) => (p.revisionNotes ?? []).map((r) => ({ ...r, title: p.title }))).sort((a, b) => (a.atUtc < b.atUtc ? 1 : -1));
  if (rows.length === 0) return [{ kind: "paragraph", text: "No release brief has been corrected or revised yet." }];
  return [{ kind: "table", caption: "Corrections and revisions to release briefs", headers: ["Date", "Brief", "Kind", "What changed"], rows: rows.map((r) => [deskDateOf(r.atUtc), r.title, REVISION_LABELS[r.class], r.note]) }];
}

/** `briefs` is newest first. Tests pass their own. */
export function buildNeutralPages(briefs: readonly PageSourceDocument[] = STEP0_NEWS_PAGES): readonly PageSourceDocument[] {
  const highlights = briefs.slice(0, HOME_HIGHLIGHTS);
  const newestBrief = latest(briefs.map((p) => p.publishedUtc));
  return [
    neutralPage({
      urlPath: "/",
      slug: "home",
      title: "U.S. Federal Data, Calculators & Release Briefs",
      metaDescription: "Free U.S. tax, Treasury, Social Security, Medicare, VA, and pay calculators, with briefs on scheduled federal data releases.",
      updatedUtc: newestBrief,
      leadSummary: "LatestBreaking is an independent, free-to-read U.S. publication. It offers calculators built on published federal rules and briefs on scheduled federal data releases.",
      blocks: [
        {
          kind: "cohort_links",
          highlights: {
            utility: calculatorLinks(HOME_CALCULATORS.slice(0, highlights.length)),
            news: highlights.map(linkTo),
          },
        },
        { kind: "heading", level: 2, id: "how-it-works", text: "Free to Use" },
        { kind: "paragraph", text: "Both sections are free, need no account, and can be read with JavaScript turned off." },
        { kind: "callout", title: "Open-source math", body: "Every calculator uses our MIT-licensed federal math library, and each constant in it names the official document it came from." },
      ],
    }),
    neutralPage({
      urlPath: "/tools/",
      slug: "tools-index",
      title: "Federal Calculators & Reference Tables",
      metaDescription: "All 30 calculators and reference tables: federal tax, Treasury, Social Security, Medicare, VA, student aid, federal pay, and home loans.",
      leadSummary: "Each calculator runs in your browser in an isolated frame. Nothing you type leaves your device, and every page has a static table for browsers without JavaScript.",
      blocks: [
        ...TOPICS.flatMap((topic): readonly ContentBlock[] => [
          { kind: "heading", level: 2, id: topic.id, text: topic.name },
          { kind: "link_list", ordered: false, items: calculatorLinks(topic.slugs) },
        ]),
      ],
    }),
    neutralPage({
      urlPath: "/news/",
      slug: "news-index",
      title: "Federal Release Briefs",
      metaDescription: "Briefs on scheduled federal releases, such as consumer prices, the jobs report, and the Treasury's quarterly refunding.",
      updatedUtc: newestBrief,
      leadSummary: "Briefs on scheduled federal data releases, written from the agencies' own publications.",
      blocks: [
        { kind: "heading", level: 2, id: "briefs", text: "Release Briefs" },
        { kind: "link_list", ordered: false, items: [...briefs, FACT_SHEET_FIXTURE].map(linkTo) },
      ],
    }),
    neutralPage({
      urlPath: "/about",
      slug: "about",
      title: "About LatestBreaking",
      metaDescription: "Who publishes LatestBreaking, how it is funded, and its independence from the government.",
      leadSummary: "LatestBreaking is an independent private U.S. publication that explains federal rules and scheduled federal data releases.",
      blocks: [
        { kind: "paragraph", text: "LatestBreaking is not affiliated with, endorsed by, or operated by any U.S. government agency. Calculators and articles cite federal statutes, regulations, and agency notices." },
        { kind: "paragraph", text: "The site is free to read. It has no paid tier, no affiliate links, no user accounts, and no advertising. If advertising is ever added, this page will say so." },
      ],
    }),
    neutralPage({
      urlPath: "/methodology",
      slug: "methodology",
      title: "How We Check the Math",
      metaDescription: "How formulas and text are traced to federal sources, tested, and checked again before each release.",
      leadSummary: "Every formula is traced to a section of the U.S. Code, a federal regulation, or an agency notice.",
      blocks: [
        { kind: "paragraph", text: "The math lives in an open-source library. Each constant records its source document, where the figure appears in it, and the date it was checked, and automated tests recompute published examples." },
        { kind: "paragraph", text: "Reference tables and worked examples are generated from the same constants as the calculators, so they cannot disagree." },
        { kind: "paragraph", text: "Every title, description, sentence, table, and formula on the calculator pages and in the release briefs is recorded with what it rests on: a passage in a law, a regulation, or an agency page, figures from an agency's data service or release, arithmetic that the tests repeat, or the plain sense of the text around it. Every day a script reads the official documents again and reports any passage that has changed or disappeared." },
        { kind: "paragraph", text: "In a release brief, each figure is stored with the document it was read from, its period, and the day it was published. The words for up and down are chosen from the sign of the figure, so they cannot contradict it." },
        { kind: "paragraph", text: "These checks are automated, and no person reviews the pages. A check can confirm that a figure or a rule matches its source. It cannot confirm that an explanation is complete or fits a particular case, so each page links to the official documents, and those decide." },
      ],
    }),
    neutralPage({
      urlPath: "/editorial-policy",
      slug: "editorial-policy",
      title: "Editorial Independence & Sources",
      metaDescription: "Our editorial standards: official sources, disclosed use of AI, automated checks, and open corrections.",
      leadSummary: "We work from federal agency records, say when a page is written with AI, and say when no person has reviewed it.",
      blocks: [
        { kind: "paragraph", text: "The calculator pages and release briefs are written with AI, and each one says so. We do not use invented author names or AI-generated images of real events." },
        { kind: "paragraph", text: "No person reviews these pages before they are published, and each one is labeled that way. For the same reason the site carries no advertising: it would need a named person to review a page and sign its exact contents first." },
        { kind: "paragraph", text: "Calculators give general information. They are not personalized tax, legal, or financial advice." },
      ],
    }),
    neutralPage({
      urlPath: "/corrections",
      slug: "corrections",
      title: "Corrections",
      metaDescription: "How LatestBreaking corrects its own errors and separates them from revisions by an agency.",
      updatedUtc: latest(briefs.flatMap((p) => (p.revisionNotes ?? []).map((r) => r.atUtc))),
      leadSummary: "We keep our own errors separate from an agency's data revisions, and we date every update.",
      blocks: [
        ...correctionLog(briefs),
        { kind: "paragraph", text: "When an agency revises a figure, the brief keeps the figure it first reported and adds a dated note with the new one. When the error is ours, the note says so." },
        { kind: "paragraph", text: "To report an error, write to the address on our contact page with the page address and the official figure you are comparing." },
      ],
    }),
    neutralPage({
      urlPath: "/privacy",
      slug: "privacy",
      title: "Privacy Policy & Your Privacy Choices",
      metaDescription: "What LatestBreaking records, why it sets no advertising cookies, and how to set a privacy choice in advance.",
      leadSummary: "LatestBreaking has no accounts and no advertising, and it never receives what you type into a calculator.",
      blocks: [
        { kind: "paragraph", text: "Calculators run entirely in your browser, in a frame that cannot make network requests. The numbers you type never leave your device." },
        { kind: "paragraph", text: "The site carries no advertising, loads no advertising scripts, and sets no advertising cookies. If that changes, this page will say so before it happens." },
        { kind: "paragraph", text: "Our own page log records the page, the time, whether the visit came from the United States, and the kind of site that linked here, such as a search engine. It does not record IP addresses, browser details, cookies, or the address of a linking page on another site. Cloudflare, which hosts the site, keeps the page counts for three months." },
      ],
    }),
    neutralPage({
      urlPath: "/contact",
      slug: "contact",
      title: "Contact",
      metaDescription: "How to reach the editorial, corrections, and legal desks.",
      leadSummary: "Write to us about corrections, source updates, accessibility, or legal notices.",
      blocks: [
        { kind: "paragraph", text: "Editorial and corrections: editorial@latestbreaking.com. Legal and privacy requests: legal@latestbreaking.com." },
      ],
    }),
    neutralPage({
      urlPath: "/calendars",
      slug: "calendars",
      title: "2027 Federal Release Calendars",
      metaDescription: "Calendar files for 2027 CPI, jobs, GDP, and personal income releases, federal tax deadlines, Federal Reserve meetings, and other federal dates.",
      leadSummary: "Calendar files you can import or subscribe to. Agencies can change dates, so check the linked agency page before relying on one.",
      blocks: [
        {
          kind: "link_list",
          ordered: false,
          items: [
            { href: "/calendars/bls-cpi-jobs-2027.ics", label: "Consumer Price Index and Employment Situation", note: "All 24 releases in 2027" },
            { href: "/calendars/bea-gdp-income-2027.ics", label: "Gross Domestic Product and Personal Income and Outlays", note: "All 24 releases in 2027" },
            { href: "/calendars/irs-tax-2027.ics", label: "Federal tax filing and estimated payment deadlines", note: "2027" },
            { href: "/calendars/federal-releases-2027.ics", label: "Federal Reserve, savings bond, and Social Security dates", note: "2027" },
          ],
        },
        { kind: "paragraph", text: "CPI, jobs report, GDP, and personal income dates come from the 2027 release schedule that the Office of Management and Budget published for the principal federal economic indicators. All four are released at 8:30 a.m. Eastern Time." },
        { kind: "paragraph", text: "The Federal Reserve Board treats each meeting date as tentative until the meeting before it. The Social Security date is our estimate, based on the release date for the September CPI." },
      ],
    }),
  ];
}

/** Links from a brief to the calculators its release matters for. They show only while no page can carry ads (T-61). */
const withCalculators = (pages: readonly PageSourceDocument[], briefs: readonly BriefDocument[]): readonly PageSourceDocument[] =>
  pages.map((page, i) => ({ ...page, crossCohortLinks: calculatorLinks(briefs[i]!.calculators) }));

/** The whole site for a set of briefs. The Fact Sheet links to the live ones, so it stays out of other sets. */
export function sitePages(briefs: readonly BriefDocument[], removed: ReadonlySet<string> = new Set()): readonly PageSourceDocument[] {
  const news = withCalculators(briefPages(briefs), briefs);
  const live = briefs === NEWS_BRIEFS ? [FACT_SHEET_FIXTURE] : [{ ...FACT_SHEET_FIXTURE, relatedLinks: [] }];
  // Removed briefs leave before the lists are made, so the next one moves up.
  const pages = [...buildNeutralPages(news.filter((p) => !removed.has(p.urlPath))), ...ALL_UTILITY_PAGES, ...news, ...live];
  return withRecordedDates(withoutRemoved(pages, removed));
}

export function getAllStep0Pages(): readonly PageSourceDocument[] {
  return sitePages(NEWS_BRIEFS, new Set(loadTakedowns().map((t) => t.path)));
}
