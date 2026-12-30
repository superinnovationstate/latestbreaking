# Code style (project additions only)

SKILL_ISSUES "# Syntax & Style", "# TypeScript" and "# Tooling" bind unchanged, and the repo's committed formatter config wins on formatting. This file adds only what the project needs on top.

### STY-01 — MUST make the ad emitter take a branded `VerifiedSignature` that only `verifyPageSignature` can construct; there is no boolean such as `adsAllowed`, `isSigned` or `monetized` anywhere
Why: a boolean can be set by anyone. A branded type produced by one function makes "ads without verification" a compile error.
Example: `declare const verified: unique symbol; export type VerifiedSignature = {readonly [verified]: true; contentHash: string; keyId: string}`. Code outside `packages/signing` cannot construct one without a cast, and `no-unsafe-type-assertion` forbids that cast.
Enforced by: `tsc`; typescript-eslint `no-unsafe-type-assertion` (already in the baseline config); an extension of R3.16 D36's lint that bans `*Passed`, `*Verified`, `*Valid` and `*Allowed` booleans in gate and compiler inputs.
Source: ASVS5 (9.1.1), CWE (347).

### STY-02 — MUST model the publish plane, monetization and alert state as closed discriminated unions shared from `packages/contracts`, with `assertNever` at every branch
Why: R3.1 defines `PublishPlane` as a type. A copy of that type in another package drifts, and a new plane must fail compilation everywhere it is not handled.
Example: `switch (plane.kind) { case 'fact_sheet': …; case 'editorial_dispatch': …; default: return assertNever(plane); }`.
Enforced by: `tsc` with `@typescript-eslint/switch-exhaustiveness-check` (baseline config); `no-restricted-syntax` banning a string-literal type `'fact_sheet'` outside `packages/contracts`.
Source: SSDF (PW.7.2).

### STY-03 — MUST write timestamps as RFC 3339 UTC in data and logs, and MUST name the time zone in every field that buckets by day (`dayInAdsenseTz`, `deskLocalDate`)
Why: Step 0 days use the AdSense reporting time zone, alert caps use the desk's time zone, and leases use the database clock (R3.13; FINAL §9.4). An unnamed "day" is a bug waiting at midnight.
Example: `{"at":"2026-12-11T14:03:22Z","dayInAdsenseTz":"2026-12-11"}`.
Enforced by: boundary schemas that accept only a UTC (`Z`-suffixed) RFC 3339 string; human review.
Source: RFC (3339).
