# Testing and verification

This file extends SKILL_ISSUES "# Testing" (what to test, what not to fake, honest reporting). FINAL §0.4.13 D-30 (gate tiers: PR, staging-release, nightly, manual) is binding.

### TEST-01 — MUST keep one machine-readable gate registry, `gates/registry.yaml`, as the only list of gates in force; each entry names its ID, the spec section that defines it now, its tier, a human owner, and its test path
Why: superseded gate text still sits in the normative tables. T-41 and T-44 still require planted faults, T-51 still sets the 7-day `noindex`, T-40 still uses the graduation ledger, and T-03, T-07 and T-31 still assume SSR (FINAL_PLAN.md:1447–1458; FINAL:2322–2351). Agents build what the tables say.
Example: `- id: T-48; defined_by: FINAL_PLAN R3.7; tier: pr; owner: managing-editor; test: tests/gates/t48.spec.ts`. `T-07: status: retired (FINAL §0.4.8)`.
Enforced by: a CI check that every `status: active` entry has a test file whose `describe` title starts with its ID, and that every gate-titled test has an entry.
Source: SSDF (PW.8.2), PLAN_REVIEW F12.

### TEST-02 — MUST mutation-test every safety gate: for each gate, a committed mutant of the guarded code or fixture MUST turn that gate red
Why: a gate that passes on broken code is worse than no gate, because it reports safety that does not exist. AI-written tests often assert the implementation rather than the invariant.
Example: for T-53, these mutants each make CI red: flip one byte of a signed page; drop `sensitiveEvent=false`; include `adsbygoogle` in a shared bundle. A gate whose mutants all survive counts as missing.
Enforced by: a `gates:mutants` CI job (required on PRs touching `packages/signing`, `gates/**` or `edge/**`) that runs each mutant and expects failure.
Source: SSDF (PW.8.2), CWE (345).

### TEST-03 — MUST keep the PR tier hermetic: no network, no live AdSense, CDN or ESP, and no production slot IDs or `ca-pub-` values outside the T-61 staging fixture
Why: D-30 tiers the gates, and APS Z9 forbids automated live-ad loads. A network call makes the PR tier flaky and can create invalid traffic.
Example: AdSense is replaced by a local mock loader that asserts on push calls. The AdSense Management API checks (T-61) run only in the staging-release tier with `adsense.readonly`.
Enforced by: PR jobs run with outbound network blocked except the package registry mirror; T-35 0 `ca-pub-` in CI HTML.
Source: ADS-API, ADS-CHAN, SSDF (PW.8.2).
