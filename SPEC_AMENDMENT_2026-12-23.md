# SPEC AMENDMENT: 2026-12-23 (ad-free launch, evidence instead of review, 2027 figures)

**Amended by:** `SPEC_AMENDMENT_2026-12-24.md`, which replaces B2 points 1 and 2.
**Status:** Binding. The owner delegated these product, policy and engineering decisions on 23 December 2026, and said that no person will review pages.
**Applies to:** `FINAL_PLAN.md`, `FINAL_MASTER_SPEC.md`, `AD_PLACEMENT_SCIENCE_SPEC.md`, `SPEC_AMENDMENT_2026-12-20.md`, `engineering-rules/`, `ops/`.
**Precedence:** R3.0's ad rule > this amendment > `SPEC_AMENDMENT_2026-12-20.md` > earlier text.
**Unchanged:** R3.0. No ad code runs on a page whose exact content a named person has not signed.

## B1. 2027 figures: publish what is official, name what is not

Each annual constant in `packages/federal-math/data/` is keyed by year, and the build does not compile until every listed year has figures. Pages state a 2027 figure only if an agency has published it as final.

| Published for 2027 and in use | Not published on 23 December 2026 |
|---|---|
| Income tax brackets, standard deductions, capital gains, credits, estate and gift (IRS) | Standard mileage rates (IRS) |
| Withholding tables, retirement and HSA limits (IRS) | Poverty guidelines (HHS), normally in January |
| Wage base, bend points, earnings test, COLA (SSA) | General Schedule and military pay tables (the President's pay order) |
| Part A, Part B, Part D and IRMAA (CMS) | Pell Grant amounts for 2027–28 (Education) |
| Conforming loan limits (FHFA) | |

- **Unpublished figures:** the page keeps the 2026 figures, says that the 2027 ones are not out, and gives no forecast. The pay pages also report the plan the President sent to Congress (House Document 119-189) and call it a plan.
- **Noticing publication:** `content/evidence.json` lists every awaited figure with the official page to watch and a date by which to look again. The check in B2 fails when a figure appears or the date passes.
- **Which year opens first:** pages about a return (income tax, capital gains, self-employment, credits) open on 2026 until the April 2027 deadline. Pages about the coming year open on 2027.

## B2. Evidence replaces the second reader

**Supersedes** the "YMYL review" bullet of `FINAL_PLAN.md` R3.13 as a condition for publishing. It remains a condition for ads (B3).

1. `content/evidence.json` holds one entry for each paragraph and list on every calculator page, brief and Fact Sheet. It is tied to the text by SHA-256, so an edited paragraph fails the tests until it is checked again.
2. An entry names its basis: a quoted passage in an official document, BLS data, arithmetic that the tests repeat, or the page's own scope. Entries that a script cannot recheck are limited to a known list.
3. `pnpm run check:evidence` reads the current text of the law, the regulations and the agency pages, and compares every BLS figure with the BLS public API. It runs daily and before each release.
4. **Limit:** the check proves that a passage exists. It does not prove that the paragraph draws the right conclusion from it. Every page therefore says that no person reviewed it, and links its sources.

## B3. The site launches without ads

**Reason.** Google's Publisher Policies list "Automatically generated content without manual review or curation" as an example of replicated content on which Google-served ads are not allowed (`support.google.com/publisherpolicies/answer/11190248`, read 23 December 2026). The pages are written by AI, and no person reviews them. Automated checks are not manual review, so signing around the rule would misstate the facts to Google.

- **Now:** no AdSense application, no publisher ID in any environment, no ad code on any page. `scripts/deploy-edge.ts` refuses a release that contains ads. The site text says it carries no advertising.
- **Kept:** the ad code, signing and gates stay in the repository and stay tested. Ads need a registered reviewer, an owner key and a signature for each page, as before.
- **Step 0:** the eRPM test in R3.13 does not start. `step0/PREREGISTRATION.json` stays unchanged and unsigned, and its schedule of 15 briefs binds nothing until it is signed.
- **What launch measures:** US pageviews and search impressions. If the calculator pages stay under 4,000 US pageviews in 90 days, an ad test could not have been measured under R3.13's own minimum, and more ad work is not worth doing.

## B4. D18 and D54: the rule is "no ad request", not "no push"

`AD_PLACEMENT_SCIENCE_SPEC.md` D18, D54 and §7.1 said that a hidden unit is "never pushed". `packages/ad-boot` makes one `push` for each unit, hidden ones included.

**The code is right, and the text changes.** AdSense hands each push to a unit in its own order, so a single push for the visible unit could be spent on the hidden one before it. Google documents that a unit whose class is `display:none` in a media query makes no ad request (`support.google.com/adsense/answer/9183363`). The binding rule is therefore: a hidden unit is `display:none`, it causes no ad request, and nothing is pushed when no unit is visible. T-34 and T-36 check this.

## B5. Browser measurements use Chrome, with no new package

- T-22, T-32, T-34 and T-61 run in Chrome or Edge over the DevTools protocol (`tests/integration/`), on every page. They cover layout shift, sideways scrolling, 200% zoom, reading without JavaScript, ad geometry, calculator results and calculator privacy.
- **Playwright is declined.** It would change the pinned lockfile. Firefox and WebKit are therefore not measured, and the gates say so.
- **Stryker is declined.** `gates/mutants/` already covers every safety gate.
- **Look again** if a reader reports a fault in Firefox or Safari, or before ads are turned on.

## B6. Release briefs

- The three briefs cover real releases: the CPI and the jobs report for November 2026, and the Treasury's November 2026 refunding. BLS figures come from sourced constants, never from typed prose (R3.3).
- When BLS publishes a newer month, the check in B2 fails until the brief is updated.
- No further briefs are planned. Each one needs a source that a script can recheck, and most agency news pages do not offer one.

## B7. Legal and policy position

`ops/compliance/R3.15-counsel-and-insurance-checklist.md` listed nine topics as blocked until a lawyer signs off. For an ad-free site that gives general information, sells nothing and collects no data, they no longer block launch. Each topic now names the control in the code. **No lawyer has reviewed the site, and it has no insurance.** The record says so.

Counsel becomes a condition again before any of these: ads, email alerts, lead generation or referrals, personalized output, or accounts.

`ops/compliance/adsense-11190248-policy-reading.md` said that no page may compile without a human reviewer and human-written text. Pages do compile, ad-free, and AI wrote them. The document now states what holds: those layers are conditions for ads, not for publishing.

## B8. Deployment

- `scripts/deploy-edge.ts` deploys to Cloudflare over its REST API. `wrangler` is declined, and `edge/worker/deployment.ts` replaces `wrangler.toml`.
- An ad-free release needs no signing key: with an empty control bucket the Worker serves every page without ads. The owner key is needed only for the kill switch, signed takedowns and ads. Without it, a page is taken down by removing it from the catalog and deploying.
- `ops/runbooks/launch.md` holds the exact commands.

## B9. What does not change

- **Human approval of protected paths** (R3.0, `CODEOWNERS`, `ops/branch-protection.json`) stays. It protects the ad and signing code from the agents that write it, so an agent should not be the one to remove it.
- **Reviewer names, credentials and signatures are never invented.** `ops/compliance/R3.13-ymyl-reviewers.json` lists no one.
