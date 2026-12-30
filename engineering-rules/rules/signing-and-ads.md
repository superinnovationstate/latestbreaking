# Signing and ads: enforcing R3.0

R3.0 (FINAL_PLAN.md:88) is the invariant: **no ad code on any page whose exact live content hash a named human editor has not signed.** The rules below make it machine-checkable. They hold whether the editor side runs on Strapi or on a workbench. Gates: T-41, T-53, T-59, T-61.

### SIG-01 — MUST compute every R3.0 content hash with the one canonicalizer module, `packages/signing/canonical.ts`
Why: the plan once had two hash definitions, CMS fields (T-41) and rendered bytes (R3.0, T-53) (PLAN_REVIEW F04). Two definitions let a page pass one check and fail the other.
Example: good: the cockpit, the compiler, T-41, T-53 and T-61 all call `canonicalHash(page)`. Bad: T-41 hashes `headline+bodyBlocks` JSON while T-53 hashes HTML.
Enforced by: an ESLint `no-restricted-imports` rule that allows `node:crypto` `createHash` in `packages/signing/**` only; T-53 PR tier; a golden-vector test of fixed input bytes against a fixed SHA-256.
Source: ASVS5 (11.1.2), 800-53r5 (AU-10), PLAN_REVIEW F04.

### SIG-02 — MUST make a signature a verifiable digital signature over a domain-separated message, never a hash written into a list
Why: "its current hash is in the signed list" (FINAL_PLAN.md:309) lets anyone who can write the list turn ads on.
Example: the message is UTF-8 JSON with sorted keys and no whitespace: `{"v":1,"purpose":"latestbreaking/r3.0/sign","url":…,"plane":"editorial_dispatch","contentHash":…,"sensitiveEvent":false,"editorId":…,"keyId":…,"signedAt":RFC3339,"nonce":16+ random bytes}`.
- **Step 0:** an Ed25519 signature (RFC 8032, `crypto.sign(null, msg, key)`).
- **From Phase 0:** a WebAuthn assertion from a hardware authenticator with user verification. The challenge is SHA-256(message), and the message embeds a server-random nonce. The stored record keeps `authenticatorData`, `clientDataJSON`, `signature` and `credentialId`, so the compiler can re-verify offline.

Bad: `signed.json` lists hashes. Also bad: an HMAC whose key the build server holds.
Enforced by: T-53 (2), plus new cases: a forged signature, a wrong `purpose`, a different `url` and a revoked key each yield 0 ad tags.
Source: WEBAUTHN3 (§13.4.3), RFC (8032), NODE-CRYPTO, 800-63B-4 (§2.3.2), ASVS5 (9.1.1–9.1.3, 11.6.1), CWE (347).

### SIG-03 — MUST NOT let CI, servers or agents hold an editor private key, or add, enable or extend a key in the editor key registry
Why: a signature proves a named human only if no machine can produce one.
Example: the registry (`keyId → editorId, publicKey, validFrom, revokedAt`) changes only through an owner-signed R3.10 control record, which is applied after its 10-minute delay. Revocation is risk-decreasing and applies at once. Step 0 software keys live on the editor's own device, never in the repo or CI secrets.
Enforced by: T-59, with a new case: a registry row without a valid owner control record is ignored by the verifier. Also the secret-inventory check (SEC-08): no secret of kind `editor-signing-key` may exist.
Source: 800-53r5 (AC-5, AC-6), CS-KEY, 800-63B-4.

### SIG-04 — MUST emit every ad byte only between ad-inserter markers, and the bytes between markers MUST equal a rendering of the closed ad-markup grammar
Why: T-53 removes the marker regions before hashing (FINAL_PLAN.md:450). Any other text placed between markers would therefore go live unsigned.
Example: between `<!--ad:begin slot=art_1-->` and `<!--ad:end-->` there may be only the per-slot `<style>`, the label, `<ins …>`, and on the first slot only the loader `<script>`. Each must byte-match the template filled from the registry. Markers never nest. Their count equals the slot plan. A `<p>` between markers fails the build.
Enforced by: a compiler assertion, plus a T-53 PR-tier case that smuggles a paragraph between markers and must fail.
Source: ADS-CODE, CWE (345), PLAN_REVIEW F03.

### SIG-05 — MUST NOT ship `adsbygoogle`, `googlesyndication`, `ca-pub-` or `data-ad-` in any script, module or stylesheet reachable from a page without a valid signature
Why: a shared ad-loader bundle on a Fact Sheet is "ad code emitted" under R3.0, even if it never fills.
Example: good: the ad scheduler is its own content-hashed file, referenced only by the loader `<script>` inside the first marker. Bad: the scheduler sits in `app.js`, which every page loads.
Enforced by: T-53 PR case (6), which walks every file reachable from each unsigned page and fails on any ad string, and T-53's daily production run of the same check.
Source: ADS-CODE, PLAN_REVIEW F06.

### SIG-06 — MUST fail closed: any verifier error, unknown key, revoked key, hash mismatch, or `sensitiveEvent` that is true or absent yields 0 ad bytes for that page and a logged event
Why: a `catch` that continues the build with ads on is a silent R3.0 breach.
Example: `const result = verifyPageSignature(page); if (result.kind !== 'valid') { return emitWithoutAds(page, result); }`. The result is a discriminated union, and there is no `try` around the call that returns "valid".
Enforced by: the type `VerifiedSignature` (see STY-01); T-53 fault-injection cases for each failure kind; and OPS-02 audit events.
Source: TOP10-25 (A10), ASVS5 (16.3.2).

### SIG-07 — MUST make `sensitiveEvent` rise-only in the database, and clear it only through a signed R3.10 control record
Why: R3.16 D10 makes the flag rise-only. Application code alone cannot keep that promise.
Example: a `BEFORE UPDATE` trigger raises an error when `OLD.sensitive_event AND NOT NEW.sensitive_event`, unless the session role is `legal_ops_clear` and the statement carries a valid control-record id.
Enforced by: T-40, and a new T-44 case in which the runtime role's attempt to clear the flag errors.
Source: PG-DOCS, 800-53r5 (AC-5).

### SIG-08 — MUST NOT load framework runtime chunks (Next.js or React) on a Utility page or its calculator document
Why: R3.0's Utility row hashes every same-origin script the page loads. A same-day framework security patch would then void every Utility page signature and remove its ads, which gives an incentive to delay patches.
Example: good: a static HTML page, plus a calculator document that loads only `/tools/{slug}/a/{sha384}.mjs` files written for that calculator. Bad: the calculator as a `'use client'` island.
Enforced by: T-53 PR tier case (4a). A dependency URL under `/_next/` on a `/tools/` page or calculator document fails, and so does a calculator import graph that reaches `node_modules`.
Source: PLAN_REVIEW F05, MDN-SRI.

### SIG-09 — MUST re-verify live bytes after every deploy, after every CDN or edge configuration change, and daily, then remove ad code from any mismatching page within 1 hour
Why: CDN body-rewriting features change live bytes after signing (CF-BODY). The daily check alone leaves a window of up to 25 hours.
Example: the CI job `edge-apply` ends by running `t53:production`. Nothing counts as "done" until that job is green.
Enforced by: the T-53 production tier, wired as a required post-step of the deploy and edge-config pipelines.
Source: CF-BODY, 800-53r5 (CM-3).

### SIG-10 — MUST reject a control record that is unsigned, replayed or out of sequence, and MUST time its delay with the database clock
Why: R3.10 delays and dual signatures mean nothing if a record can be replayed, or if its timestamp comes from the caller.
Example: `control_records(seq BIGINT UNIQUE, nonce BYTEA UNIQUE, effective_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '10 minutes', …)`. Readers apply only rows with `effective_at <= now()`.
Enforced by: T-59, including the R3.16 D15 concurrency case.
Source: SSDF (PS.1.1), 800-53r5 (AU-10), CWE (367).
