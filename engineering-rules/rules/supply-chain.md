# Supply chain and CI/CD

This file extends SKILL_ISSUES "## Dependencies". The baseline rules still bind: lockfile, frozen install, blocked install scripts, release cooldown, verified package names, `npm audit`, pinned action SHAs. The rules below add what the baseline lacks.

### SUP-01 — MUST pin runtimes and frameworks as a policy ("latest patch of a supported line"), generated from advisory data, never as a hand-typed minor version
Why: T-01 pins "latest 16.4.x" and "latest 5.65.x" (FINAL:2320). On 11 Dec 2026 `next` `latest` is 16.5.1 and `@strapi/strapi` is 5.66.0. A hand-typed pin goes stale within days, and agents then "fix" T-01 by pinning old minors.
Example: T-01 fails when an installed version of `node`, `next`, `react`, `@strapi/strapi`, `pg`, `undici` or any other lockfile package matches an OSV advisory whose fix is older than the SUP-03 SLA. It also fails when Node is not on an LTS line listed in NODE-SCHED.
Enforced by: T-01, rewritten to run `osv-scanner` on the lockfile plus a KEV join, with no version literals in the gate.
Source: OSV-SCANNER, CISA-KEV, NODE-SCHED, NEXT-NPM, STRAPI-REL, SSDF (RV.2.2), TOP10-25 (A03).

### SUP-02 — MUST set `strict-allow-scripts=true` (npm 12) or keep `strictDepBuilds` true (pnpm), and MUST run `npm audit signatures` in CI
Why: npm 12 blocks dependency lifecycle scripts by default but only warns (NPM-CONFIG12). The baseline's "keep install scripts blocked" needs the strict flag to fail the install.
Example: `.npmrc` contains `strict-allow-scripts=true` and `min-release-age=1`. `package.json` `allowScripts` lists each approved package with a comment explaining why.
Enforced by: a CI job that runs `npm ci && npm audit signatures`, and CODEOWNERS on `.npmrc` and `package.json` (AGT-02).
Source: NPM-CONFIG12, PNPM-SETTINGS, CS-NPM, NPM-PROV.

### SUP-03 — MUST apply KEV-listed and critical patches the same day, and every other security release of Node, Next.js, React, Strapi, PostgreSQL, PgBouncer or Valkey within 72 hours
Why: FINAL §0.2 sets 72 h, which is tighter than the baseline's "within a week". The Node release of 9 Dec 2026 is rated HIGH (NODE-SEC-DEC).
Example: Renovate opens the PR with `minimumReleaseAge` bypassed for `vulnerabilityAlerts`. The PR merges once the gates are green. Whoever misses the SLA writes an incident ticket.
Enforced by: T-01 (time-based failure) and a daily OPS ticket for any open security PR older than its SLA.
Source: CISA-KEV, RENOVATE-MRA, NODE-SEC-DEC, SSDF (RV.2.2).

### SUP-04 — MUST deploy only artifacts built by CI from a protected-branch commit, with provenance verified before deploy and an SBOM stored for each build
Why: agents can produce plausible-looking build outputs. Provenance ties every deployed byte to reviewed source.
Example: the build job runs `actions/attest@v4` (`id-token: write`, `attestations: write`) and writes a CycloneDX or SPDX SBOM. The deploy job runs `gh attestation verify` and refuses on failure. Staging and production receive the same artifact digest.
Enforced by: a deploy-pipeline step that aborts when verification fails, and branch protection (AGT-02).
Source: SLSA12 (Build L2), GH-ATTEST, SSDF (PS.2.1, PS.3.1, PS.3.2), ASVS5 (15.1.2), SRE-RELENG.

### SUP-05 — MUST default every workflow to `permissions: {}`, grant per job only what that job needs, and never use `pull_request_target`
Why: a token with write access in a job that runs agent-authored code is a poisoned-pipeline path (CICD-SEC-4).
Example: `jobs.test.permissions: {contents: read}`. Cloud access goes through OIDC short-lived roles, never static keys. Production secrets live only in a deployment environment that requires a human reviewer.
Enforced by: OpenSSF Scorecard (Token-Permissions, Dangerous-Workflow, Pinned-Dependencies) in CI at a score of 10 on those checks,
Source: GH-SECURE-USE, SCORECARD, CICD-TOP10, CS-CICD, SSDF (PO.3.2).

### SUP-06 — MUST NOT add a runtime or dev dependency without a human-approved entry in `ops/dependencies.md` (name, purpose, why the platform is not enough, registry link checked, licence)
Why: agents invent package names and attackers register them. The baseline asks the agent to verify; this rule adds a human decision.
Example: `| zod | 4.x | schema parsing at every boundary | platform has none | npmjs.com/package/zod checked 2026-12-11 | MIT |`.
Enforced by: a CI diff check: any new name in the lockfile's root dependencies without a ledger row fails. CODEOWNERS on the ledger.
Source: SSDF (PS.3.2), ASVS5 (15.2.4), TOP10-25 (A03).

### SUP-07 — MUST NOT load any third-party script on any page except the AdSense loader and a certified CMP, and those two only on pages that SIG-05 and SEC-04 allow
Why: every third-party script on an ad page can read the whole DOM, and it does not change the signed hash.
Example: the compiler keeps an allowlist of script hosts (the loader host from the hash-pinned ad-markup manifest, plus the CMP host). An analytics tag, font loader or A/B SDK fails the build.
Enforced by: a T-02 scan of every `script[src]` host in the build output against the allowlist.
Source: CS-3PJS, ASVS5 (3.6.1), CWE (829).
