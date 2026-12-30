---
name: add-ad-bearing-page-type
description: Use when adding or changing any page template, route class or composite page (front, hub, live blog, /docs, /data, /tools utility page, Editorial Dispatch variant) that may ever carry AdSense code, or when changing what the R3.0 content hash covers. Not for ad-free Fact Sheet templates, which never carry ad code.
---

# Add or change an ad-bearing page type

R3.0 is the invariant: no ad code on any page whose exact live content hash a named editor has not signed. This is a high-stakes task under SKILL_ISSUES "# Rigor".

## Steps

1. **Read first:**
   - FINAL_PLAN.md R3.0 table (line ~92) and R3.14 T-53;
   - APS §0.5 and §0.5.7 D15 (`/docs` and `/data` are ad-free by default);
   - `engineering-rules/rules/signing-and-ads.md` in full;
   - SEC-04 and SEC-05 in `rules/security.md`.
2. **Classify the page** before writing code. Write the answer in the PR:
   - Its `PublishPlane` kind. A Fact Sheet stops here: it has no ads by type.
   - Its R3.0 table row and the exact byte set its hash covers.
   - Whether it is composite. Composite pages stay ad-free until composite hashing exists.
   - Whether it is `ymyl`.
   - Whether `sensitiveEvent` can rise on it.
3. **Hash coverage:** extend `packages/signing/canonical.ts` only (SIG-01). Add golden vectors. Do not hash framework runtime chunks (SIG-08).
4. **Ad bytes:**
   - Emit them only through the ad inserter, between markers, from the closed grammar (SIG-04).
   - Keep loader and scheduler files out of shared bundles (SIG-05).
   - The planner and slot geometry come from APS §7.1 (T-34–T-36, T-57, T-58).
5. **Fail closed:** the template must render correctly with no ads when verification returns anything but `valid` (SIG-06). Add a fixture for each failure kind.
6. **Headers:**
   - Add the route class to `edge/` with its CSP and `no-transform` (SEC-04, EDGE-03).
   - If the class can never carry ads, give it the strict hash CSP.
7. **Tests:**
   - T-53 PR-tier cases: signed page has ad tags; unsigned has 0; a one-byte change in each dependency gives 0; a paragraph smuggled between markers fails the build.
   - Add the mutants to `gates:mutants` (TEST-02).
   - Run T-34, T-35 and T-36 on a fixture of the new template.
   - Run T-61 if it is a Step 0 page.
8. **Registry:** update `gates/registry.yaml` if a gate's scope changed. A change to the gate definition itself goes in a separate PR (AGT-03).
9. **Verify:** run `npm run check`, the T-53 PR tier and the mutants. After deploy, the T-53 production tier must be green before anyone calls the change done (SIG-09).
10. **Report:** write the AGT-06 verification report, list the rule IDs, and request independent review (AGT-07). The PR touches AGT-02 paths, so the owner must approve it.

## Stop and ask the owner if
- The page needs the hash to exclude any content byte.
- Ads would appear on `/docs`, `/data`, fronts, hubs or live blogs. That is a risk-increasing R3.10 control change.
- Any step would weaken R3.0.
