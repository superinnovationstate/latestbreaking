# Engineering rules for LatestBreaking

These are the binding engineering rules for every AI agent and human who builds or maintains this news site. They turn the plans' safety invariants into rules a machine can check, and they add what the owner's baseline standard lacks. That covers supply chain, CI/CD, edge, signing, CMS, email, operations and the agent workflow. **Written:** 11 Dec 2026. **Research ledger:** `SOURCES.md`. **Plan review:** `PLAN_REVIEW.md`. Both, and the plans that the rules cite, are private working files that the owner keeps outside this public repository.

## Precedence (highest first)
1. **The safety floor:**
   - FINAL_PLAN R3.0, the ad rule: no ad code on any page whose exact live content hash a named editor has not signed.
   - The fixed owner decisions: free articles; optional email alerts; AdSense only; the owner controls cadence and draft/direct mode; AI drafts from primary sources only and never rewrites other outlets; no synthetic personas; no photorealistic AI images of real events; no ads in email; no bought traffic.
   - The owner's constitution §0 (`~/.gemini/AGENTS.md`): epistemic truth, no verification gaming, a stop before destructive actions.
2. **These rules** (`rules/*.md`).
3. **The baseline:** the owner's general standard `SKILL_ISSUES.md`, also kept outside this repository. These rules reference it by heading and never restate it.
4. **General defaults** (constitution §1–§6).

Two further notes:
- On **formatting**, the repo's committed formatter and linter config wins over everything above.
- For **plan content**, follow FINAL_PLAN R3.0–R3.16, then FINAL §0.4 (including §0.4.13), then APS §0.5 (including §0.5.7), then the older sections. Never implement text marked "Superseded" or "Delete" (AGT-05).

**Stack:** closed by `SPEC_AMENDMENT_2026-12-20.md` A2. One zero-runtime static press (`packages/compiler`) renders every page, and a Cloudflare Worker serves it from R2. There is no Next.js, React, Strapi, PgBouncer or Valkey. Rules marked **[Option 1]** are retired and stay only as a record. T-02 refuses these packages.

## Where these rules deviate from the baseline, and why
| Baseline rule (SKILL_ISSUES) | Project rule | Evidence |
|---|---|---|
| "Enable `cacheComponents` and `partialPrefetching` in new apps" (Data and caching) | Do not enable them for the public site. It is a static export (EDGE-01). | Static export supports neither (NEXT-EXPORT, 2 Dec 2026). FINAL §0.4.8 makes the public path static. |
| "use nonces with `'strict-dynamic'` on fully dynamic apps and hash-based CSP otherwise" (XSS) | Ad-capable static pages send no `script-src` (FINAL §3.2). Every page that can never carry ads gets a hash-based strict CSP (SEC-04). | AdSense documents only nonce-based strict CSP (ADS-CSP, snippet). Immutable static pages carry no nonce. AdSense under a hash-based CSP is UNVERIFIED. |
| `dangerouslySetInnerHTML` allowed with DOMPurify output (XSS) | No HTML sink at all for CMS, feed or model text; JSON-LD is the only exception (SEC-01). | The content model has no raw-HTML field. This is tighter, not contradictory. |
| Security patches "within a week" (Dependencies) | Within 72 h; KEV-listed and critical patches the same day (SUP-03). | FINAL §0.2 is tighter. |
| "Keep install scripts blocked" (Dependencies) | Plus `strict-allow-scripts=true` (SUP-02). | npm 12 only warns by default (NPM-CONFIG12). |

## Load map: read these before you start
A full read of every file takes about 35–40 minutes. A typical task needs the README plus 2–4 files, about 10–15 minutes.

| Task touches | Read |
|---|---|
| Anything | this README, `rules/ai-agent-workflow.md` |
| Page templates, the compiler, ads, hashing, signing, control records | `rules/signing-and-ads.md`, `rules/security.md` (SEC-01, SEC-04, SEC-05), `rules/edge-and-caching.md`; skill `add-ad-bearing-page-type` |
| Feeds, parsers, fetchers, the egress proxy | `rules/security.md` (SEC-03, SEC-06, SEC-09), `rules/cms-and-content.md`; skill `add-ingestion-source` |
| The model, prompts, the drafting pipeline, CMS schema or endpoints | `rules/cms-and-content.md`, `rules/security.md` |
| SQL, migrations, roles, backups | `rules/data-and-durability.md`; skill `schema-migration` |
| CDN, headers, redirects, takedowns, deploys | `rules/edge-and-caching.md`, `rules/signing-and-ads.md` (SIG-09) |
| Email alerts | `rules/email-alerts.md`, `rules/data-and-durability.md` (DATA-05) |
| Dependencies, CI workflows, build, release | `rules/supply-chain.md` |
| Gates and tests | `rules/testing-and-verification.md`; skill `change-a-gate` |
| Logging, alerting, runbooks, incidents | `rules/observability-and-ops.md` |
| TypeScript style specific to this project | `rules/code-style.md` |
| Pre-merge review of a high-stakes PR | skill `security-review-diff` (in a fresh context) |

## Rule format
Each rule is written as:
- `### ID — MUST|MUST NOT …`
- `Why:` one sentence
- `Example:` a good/bad snippet or a concrete case
- `Enforced by:` the tool, test, gate or reviewer that checks it
- `Source:` IDs from `SOURCES.md`

You can find any rule with `grep -n "^### SIG-" rules/*.md`.

**ID prefixes:**
- SIG: signing and ads
- SEC: security
- SUP: supply chain
- DATA: data and durability
- EDGE: edge and caching
- CMS: CMS and content
- MAIL: email alerts
- OPS: observability and operations
- TEST: testing
- AGT: agent workflow
- STY: code style

## Pre-merge checklist (one page)
This adds to the SKILL_ISSUES "# Pre-merge Checklist". Run both.

Scope and process
- [ ] The PR has a `Rules:` line, a stakes tier, and the AGT-06 verification report, including what did not run.
- [ ] No gate, test, threshold, registry or CODEOWNERS change is mixed with product code (AGT-03).
- [ ] High-stakes PR: an independent fresh-context review is attached (AGT-07), and the owner approves any protected path (AGT-02).
- [ ] Conflicts found in the plans are listed with file:line, not resolved by guessing (AGT-05).

R3.0 and ads
- [ ] Hashing happens only in `packages/signing/canonical.ts`. Signatures are verified cryptographically against the key registry and fail closed (SIG-01, SIG-02, SIG-06).
- [ ] Ad bytes appear only between grammar-checked markers on signed pages. No ad string is reachable from an unsigned page (SIG-04, SIG-05).
- [ ] Any deploy or edge-config change is followed by a green T-53 production run (SIG-09).

Security and supply chain
- [ ] No HTML sink for content. Rendered URLs come from typed source records (SEC-01, SEC-02).
- [ ] Untrusted bytes are parsed in the capped, credential-less child process. Outbound fetches use the guarded `undici.request()` path (SEC-03, SEC-06).
- [ ] New secrets are in `ops/secrets.yaml`. New grants are in `ops/expected-grants.sql` (SEC-08, SEC-09).
- [ ] New dependencies have a ledger row. Workflows have `permissions: {}` by default. No new third-party script was added (SUP-05, SUP-06, SUP-07).

Data, edge, email, operations
- [ ] New tables have a `-- retention:` line. Evidence tables are append-only. PII deletions are journaled (DATA-01, DATA-05, DATA-07).
- [ ] Edge changes are made as code. HTML carries `no-transform`. Asset URLs are content-hashed (EDGE-02, EDGE-03, EDGE-04).
- [ ] Alert endpoints give one response for every outcome. Sends need human approval of the exact body (MAIL-01, MAIL-03).
- [ ] Logs carry a correlation ID and no PII. Audit events are written for every OPS-02 action (OPS-02, OPS-03).

Verification
- [ ] Every touched safety gate has a mutant that turns it red (TEST-02).
- [ ] `gates/registry.yaml` matches the gate tests (TEST-01).

## Skills
These are in `skills/<name>/SKILL.md`, in Claude Code format. To make them auto-load, copy or symlink them into the repo's `.claude/skills/`.

| Skill | Use it for |
|---|---|
| `add-ad-bearing-page-type` | any template or route that can carry ads |
| `add-ingestion-source` | a new feed, file or API source, or a new parser |
| `schema-migration` | any DDL, role, grant or backfill |
| `change-a-gate` | adding, changing or retiring a gate |
| `security-review-diff` | the independent pre-merge review |

## Files that the rules expect to exist in the product repo
These are created as the code is built. Until a file exists, its rule is enforced by human review.
- `packages/signing/`
- `gates/registry.yaml`
- `ops/secrets.yaml`
- `ops/expected-grants.sql`
- `ops/dependencies.md`
- `ops/alerts/*.yaml`
- `ops/drills/`
- `ops/branch-protection.json`
- `edge/`
- `newsroom/models.lock.json`
- `CODEOWNERS`
