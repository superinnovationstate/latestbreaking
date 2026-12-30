# Edge and caching

FINAL §0.4.8 is binding: the public read path is immutable HTML on object storage behind the CDN, with a signed edge manifest. These rules make that operable. The edge is a Cloudflare Worker that serves R2 (`SPEC_AMENDMENT_2026-12-20.md` A2).

### EDGE-01 — MUST serve public HTML only as files compiled ahead of time; no origin compute renders a public page, and `packages/compiler` is the only renderer
Why: static export does not support Cache Components, proxy, `headers()`, Server Actions or ISR (NEXT-EXPORT). FINAL §3.1/§3.2 (`cacheComponents`, Valkey `cacheHandler`) and gates T-03, T-07 and T-31 describe a server that §0.4.8 removed.
Example: good: `pnpm run build:site` writes `dist/`, and the result is uploaded under its own release prefix. Bad: any server that renders HTML for a request.
Enforced by: T-02, which refuses a framework, CMS or cache server in any manifest, the lockfile or an import; T-61 keeps HTML out of Static Assets. The removed-server gates are retired in `gates/registry.yaml` (TEST-01).
Source: NEXT-EXPORT, PLAN_REVIEW F07.

### EDGE-02 — MUST keep every edge behaviour (headers, cache keys, redirects, tombstones, kill switch, `Server-Timing` geo, body-rewriting features) as reviewed configuration code applied only by CI
Why: a dashboard toggle can break R3.0 byte equality (SIG-09), CSP (SEC-04) or GPC handling (T-60) with no diff to review.
Example: `edge/` holds the Worker/VCL and rules as code. Manual changes are allowed only for risk-decreasing incident actions (ads off, takedown, under-attack mode), and each must be back-ported to `edge/` within 1 business day.
Enforced by: a nightly drift job that compares the live config export with `edge/` and opens a ticket on any difference; CODEOWNERS on `edge/` (AGT-02).
Source: 800-53r5 (CM-3), SRE-RELENG.

### EDGE-03 — MUST send `Cache-Control: no-transform` on pages with ads and calculator frames, and keep every CDN feature that changes response bodies off for all HTML
Why: Cloudflare lists body-modifying features such as email obfuscation, Rocket Loader, the Web Analytics beacon and automatic HTTPS rewrites; `no-transform` opts out (CF-BODY). Any of them changes the bytes T-53 hashes. Ad-free pages leave `no-transform` out, because it also stops compression (`SPEC_AMENDMENT_2026-12-24.md` C4).
Example: a page with ads sends `private, no-cache, no-transform`, a frame `public, max-age=3600, no-transform`, and an ad-free page `public, max-age=60`.
Enforced by: the SEC-04 edge-config header test, `scripts/audit-cf-zone.ts` before each production deploy, plus SIG-09's post-change T-53 run.
Source: CF-BODY, RFC (9110).

### EDGE-04 — MUST serve every non-HTML asset from a URL that contains its content hash, with `max-age=31536000, immutable`, and MUST never serve different bytes at an existing asset URL
Why: SRI, the signed hash and the cache all assume that a URL names exactly one byte sequence.
Example: `/a/3fa9…c1.mjs`. A change produces a new name. The object store bucket enables object lock or deny-overwrite on `a/*`.
Enforced by: a deploy step that refuses an upload whose key already exists with a different digest; a T-53 PR-tier check that every dependency URL contains its own digest.
Source: MDN-SRI, CWE (494).

### EDGE-05 — MUST drop the whole query string from the cache key of static HTML, and MUST confirm in the chosen vendor's documentation that the plan tier supports it before the edge is chosen
Why: FINAL §0.4.13 D-12 depends on it. Cloudflare documents "Ignore query string" only for Enterprise and pay-as-you-go plans (CF-RULES); whether other plans support it is UNVERIFIED.
Example: vendor choice record: `cache key ignores query: yes, plan X, doc URL, fetch date`. T-10 then sends `?x=<random>` and expects the same cached object.
Enforced by: T-10 (staging-release tier), and the edge choice record, which needs human approval.
Source: CF-RULES, FASTLY-SK.

### EDGE-06 — MUST promote the same compiled artifact from staging to production; environment differences live only in edge config and the runtime-injected signed manifest
Why: a rebuild for production produces bytes nobody tested or signed. FINAL D-24 already moves the AdSense client ID out of the build.
Example: the deploy references the artifact by digest (`sha256:…`). Production differs from staging only in the edge variables (ad client ID insertion, ads.txt).
Enforced by: SUP-04 provenance verification; T-35's 0 `ca-pub-` in staging and CI HTML.
Source: SLSA12, SRE-RELENG.
