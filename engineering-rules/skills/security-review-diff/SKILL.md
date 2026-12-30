---
name: security-review-diff
description: Use before merging any PR labelled high-stakes (auth, signing, ads, edge, CI, migrations, alerts, ingestion, secrets, dependencies), and as the independent review of AGT-07. Run it in a fresh context with only the diff and engineering-rules/, not the author's reasoning.
---

# Security review of a diff

## Inputs
Load these and nothing else:
- `git diff <base>...HEAD`;
- `engineering-rules/` (README, then the files the load map names for the touched paths);
- SKILL_ISSUES.md "# Security", "# Durability" and "# Pre-merge Checklist".

Do not read the PR discussion until your findings are written.

## Procedure

1. **Map the reachable surface.** For each changed entry point (route, endpoint, job, CLI, workflow, edge rule), write who can reach it and what they can send.
2. **Check R3.0.** Does the diff touch hashing, signature verification, the ad inserter, the ad-markup manifest, bundles reachable from unsigned pages, edge body handling, or `sensitiveEvent`? If so, check SIG-01 to SIG-10 one by one, and attack them:
   - smuggle content between markers;
   - put an ad string in a shared bundle;
   - send a verifier exception;
   - use a revoked key;
   - flip a CDN toggle.
3. **Attack the state changes.** Walk each one through the baseline's four attacks:
   - a second run interleaved at every `await`;
   - a crash between writes;
   - a duplicate delivery;
   - a lease that expires mid-operation.

   Add the project-specific ones:
   - a manifest CAS race (DATA-02);
   - an alert double-send (MAIL-03, T-33).
4. **Untrusted input.** Feeds, PDFs, model output and form posts must be parsed at a boundary with caps (SEC-03, CMS-03). URLs must not reach `fetch()` unguarded (SEC-06). No HTML sinks are allowed (SEC-01).
5. **Privileges.** Check new grants (SEC-09), secrets (SEC-08 inventory), workflow `permissions` (SUP-05), new dependencies (SUP-06), and new third-party scripts (SUP-07).
6. **Gate integrity.** Flag any gate, test, threshold, registry or CODEOWNERS change mixed with product code (AGT-03), and any test that cannot fail (TEST-02).
7. **Logging.** Check for PII or secrets in logs (OPS-03), and for missing audit events on the OPS-02 actions.

## Output
One table: finding | file:line | concrete trigger | blast radius | severity (Fatal/Major/Minor) | minimal fix | label (Observed/Inferred).

After the table, list the rules you checked and found satisfied, one line each. Do not pad. If nothing is found, say so and list what you checked.
