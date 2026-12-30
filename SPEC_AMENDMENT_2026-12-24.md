# SPEC AMENDMENT: 2026-12-24 (calculator accuracy, accessibility, delivery, evidence by sentence, operations, discovery)

**Status:** Binding. The owner approved the seven steps below in full and delegated the decisions inside them.
**Applies to:** the documents named in `SPEC_AMENDMENT_2026-12-23.md`, and that amendment itself.
**Precedence:** R3.0's ad rule > this amendment > `SPEC_AMENDMENT_2026-12-23.md` > `SPEC_AMENDMENT_2026-12-20.md` > earlier text.
**Unchanged:** R3.0, R3.13's cohort isolation (T-61), and B3's launch without ads.

## C1. Calculator results are checked against answers that do not come from the code

- `tests/unit/calculator-oracles.spec.ts` compares every row a reader sees with an agency's printed example, or with an answer worked out by hand from the rule. Cases go through the form fields, so a wrong field or label fails too.
- `pnpm run gates:sweep` changes every operator, rounding call and number in `packages/federal-math/src`, one at a time. A change that no test notices fails the run, unless `gates/mutants/sweep-accepted.json` lists it with the reason it is harmless. An entry that no longer applies also fails the run.
- **Limit:** the sweep covers the library's logic, not the figures in `packages/federal-math/data/`. Those are tied to their sources by `statutory-consistency.spec.ts`.

## C2. What the calculators now include

| Page | Change |
|---|---|
| Income tax | People aged 65 or older or blind, and the deduction for seniors in 26 U.S.C. 151(d)(5)(C): $6,000 for each person, 2025 through 2028, less 6% of modified AGI above $75,000 ($150,000 joint). Each spouse has their own $6,000, and people who file separately get none. The page says that deductions for tips, overtime and car loan interest are left out. |
| Payroll | Every Form W-4 step, the Step 2 checkbox schedules, wages already paid this year, and Additional Medicare Tax. |
| Required distributions | Birth year and distribution year, instead of an age that could contradict the birth year. |
| Treasury bills | The 6-week bill, 366-day years, and yields taken from the price rounded to six places, as 31 CFR 356 appendix B prescribes. |
| Social Security claiming | Ages 63 and 66, full retirement age by birth year, and no birth years before 1943, whose delayed credits follow other rates. |
| Military pay | The columns of the pay table ("Over 6"), because a whole number of years does not say which side of a line a member is on. |
| FAFSA | Family farms, small businesses and family fishing businesses are named as excluded assets (20 U.S.C. 1087vv). |
| Poverty guidelines | Households of up to 20, as the text already said. |

A test compares the limits stated in the text with the limits of the fields.

## C3. Accessibility is a tested property

- `tests/integration/accessibility-browser.spec.ts` runs in Chrome or Edge on every page and in every calculator. It checks names, headings, contrast, target size, keyboard order, visible focus, sideways scrolling, error messages and announcements against WCAG 2.2 AA.
- Every field is checked against its own limits before anything is computed. The message names the field and the accepted range.
- **Limit:** a script finds only part of what matters, and no person has tested the site with a screen reader. Firefox and WebKit are not measured (B5).

## C4. Delivery

- **`no-transform` (changes EDGE-03):** it stays on pages with ads and on calculator frames, whose exact bytes are signed. Ad-free pages no longer carry it, because it also stopped Cloudflare from compressing them. The live T-53 check still compares every page's hash, so an unwanted rewrite is still found, and it now fails if an ad-free page arrives uncompressed.
- **One address for each page:** another spelling (`/tools`, `/about/`, `/About.html`) is redirected in one step, only to an address that has a page, and always on this site.
- **Edge cache (EDGE-05):** the Worker's entry point connects Cloudflare's cache. Takedowns are checked before the cache, and a visitor who may see ads never gets a cached copy. A deploy reaches every reader within 60 seconds.
- ETags are compared weakly, because Cloudflare weakens them when it compresses.

## C5. Evidence for each sentence (replaces B2 points 1 and 2)

1. `content/evidence.json` gives every sentence its own basis: passages in official documents, a PDF held to its SHA-256, a calculation that the tests repeat, BLS data, or scope.
2. "Scope" is for definitions, consequences of nearby sentences, and what a page leaves out. A sentence with an amount or a percentage can never be scope.
3. A quote has to be a statement and not a heading. On pages that agencies rewrite, it may not contain a year or an amount that the site does not state, so a yearly update does not raise a false alarm.
4. Nothing rests on a search result or on a page that a script cannot read. Sentences without better support were cut.
5. **Limit (unchanged from B2 point 4):** the check proves that a passage exists. Whether the sentence follows from it was judged by the AI that wrote the page.

## C6. Operations

- **Mutants run in parallel jobs** (`.github/workflows/mutants.yml`), for pull requests and for releases. The required check `verify-all` passes only when every part passes.
- **The daily source check** keeps one GitHub issue: opened on a failure, rewritten when the problems change, closed when all is well.
- **BLS requests:** each run makes two instead of seven. It compares every monthly figure, and one decade of the final CPI-U averages, so a week covers them all. A refusal by the BLS API still fails the check, but no longer hides the other results.
- **Schedules:** GitHub turns off schedules in a public repository after 60 days without activity. The daily job asks GitHub to keep each scheduled workflow on. GitHub does not document whether that restarts the 60 days, so this is **not proven**. A deploy never depends on it, because a release runs the source check itself.
- **Takedowns:** a release started with a `takedown_reason` skips the source check and logs who, when and why. Every other check still runs.
- **Pageviews:** the Worker counts readers' pageviews in Cloudflare Workers Analytics Engine: path, section, US or not, and kind of referrer. It stores nothing about the reader. Cloudflare keeps the data for three months, and a weekly job posts the totals to one GitHub issue. This replaces the Logpush job in the launch runbook as the way to measure B3's 4,000 pageviews.

## C7. Discovery

- Titles are at most 60 characters and name the subject before any legal reference.
- `/tools/` groups the calculators by topic. Each calculator page suggests three others, and each brief suggests briefs. Suggestions come from a list of slugs in the same cohort, and the compiler refuses any other (T-61).
- The home page highlights the same number of pages from each cohort, in the day's order (R3.13).
- Pages carry breadcrumbs, Open Graph tags, an icon and a link to their own cohort's feed.
- `content/page-dates.json` holds each page's dates beside a hash of its content. A date moves only when the content does. After an edit, run `node scripts/update-page-dates.ts`.
- **Bundles:** a calculator's file now contains only the constants it uses, so a new figure for one page leaves the others' signed bytes alone (R3.13).
