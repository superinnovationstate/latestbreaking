# SPEC AMENDMENT — 2026-12-20 (Rev 2 Triple-Verified Stage 0 Consolidation)

**Status:** Binding pre-code consolidation amendment (Stage 0, Step 0.2)
**Applies to:** `FINAL_PLAN.md` (Rev 3), `FINAL_MASTER_SPEC.md` (Rev 5), `AD_PLACEMENT_SCIENCE_SPEC.md` (Rev 3), `engineering-rules/`
**Amended by:** `SPEC_AMENDMENT_2026-12-23.md`, which wins where the two differ. It defers the AdSense timeline in A8 and the wrangler configuration.
**Precedence:** Immutable Owner Laws & Supreme Invariant (`FINAL_PLAN.md` R3.0) > Live Primary-Source Evidence (verified 2026-12-20) > This Amendment > Prior Spec Revisions.
**Supersedes:** All conflicting passages listed below (superseded text remains in archive files as the historical record and MUST NOT be implemented per `AGT-05`).

---

## 1. Contradiction & Open-Finding Closures (`C1–C6`, `F12–F22`, Triple-Verified Audit)

### A1. Deletion of `APS` §0.5.2 House-Card Timeout Swap & Exact AdSense Policy Labels (`C1`, `CRIT-02`, `HIGH-01`)
- **Superseded:** `AD_PLACEMENT_SCIENCE_SPEC.md` §0.5.2 instruction to abandon a pending `<ins class="adsbygoogle">` on timeout and swap in a house fallback card. This directly violates Google AdSense *Modifications of AdSense ad code* (`answer/1354736`, verified 2026-12-20).
- **Binding Rule:**
  1. Zero timed slot abandonment, zero pending-`<ins>` mutation, zero house-card swaps.
  2. Above-the-fold desktop slots reserve exact fixed breakpoint geometry (`CLS = 0.000`) and never collapse.
  3. Below-the-fold slots collapse **strictly** via CSS `ins.adsbygoogle[data-ad-status="unfilled"] { display: none !important; }` (`answer/10762946`), with AdSense UI *Fill empty in-page ads* set to **OFF** (`answer/3234887`).
  4. Ad labels MUST read verbatim **`"Advertisements"`** (or `"Sponsored Links"`) per `answer/1346295` / `K4`; singular `"Advertisement"` is forbidden.
  5. Responsive ad CSS class names MUST match `^[A-Za-z][A-Za-z0-9_]*$` (e.g., `lb_slot_{id}` — hyphens forbidden per `answer/9183363`), with per-slot inline `<style>` emitted strictly inside the slot's closed ad-marker region (`D45`).
  6. Binding `APS` geometry & density limits remain intact: **`<= 20%` mobile / `<= 25%` desktop** (`T-58`), **`>= 48 CSS px`** interactive halo clearance (`D-37`), **zero mobile above-the-fold ads** (first mobile slot strictly after paragraph 3 AND `>= 640px` below `[data-article-body-start]`, `D34`), desktop rail guard `min-height: 720px` (`D18`), breakpoint resize lock `[data-apx-bp]` (`D54`), and `waitForLcpCurtain` (`D46`).

### A2. Single Zero-Runtime Static Press & Permanent Stack Purge (`C2`, `MED-06`, `HIGH-03`)
- **Superseded:** Next.js `output: 'export'` for news pages (`FINAL_MASTER_SPEC.md` §0.4.8), Strapi 5, Valkey, PgBouncer, and any dynamic `/search` route during Step 0.
- **Binding Rule:**
  1. ALL public HTML routes (`/`, `/tools/*`, `/news/*`, `/privacy`, neutral pages) compile through **one** zero-runtime TypeScript Static Press (`packages/compiler`) — satisfying `D-19` (*"exactly one page renderer"*) and `SIG-08` (`F05`).
  2. **Zero `.html` files** are ever placed in Cloudflare Workers Static Assets; all HTML routes are served from R2 strictly through the Cloudflare Worker (`edge/worker`). Workers Static Assets holds non-HTML assets only (`.js`, `.css`, `.woff2`, `.ics`, `ads.txt`, `robots.txt`, IndexNow key).
  3. **Step 0 omits `/search` (`F13` / `EDGE-01` / `D-12`):** The 45-page Step 0 site navigates via static `/tools/` and `/news/` directory pages with zero client JS. No-JS `/search` is introduced only in Phase 0+ after Step 0 clears its gate.
  4. **Section nav activation (`LOW-02`):** The 10-section nav (`ai` listed first per `FINAL` §0.4.14) activates in Phase 0+. During Step 0, navigation strictly respects `R3.13` cohort isolation (zero cross-links between `/tools/*` and `/news/*`; neutral pages link to both cohorts from symmetric pre-registered positions alternating by day).

### A3. Formal `T-53` Amendment — Edge Nonce & Production `ca-pub-` Injection Inside Closed Markers (`C4`, `CRIT-01`, `CRIT-04`)
- **Binding Rule:**
  1. Compiled/staging HTML MUST contain **0 occurrences of `ca-pub-`** (`D-24`, `EDGE-06`, `T-35`).
  2. Production edge (`edge/worker`) injects production `ca-pub-...`, per-request 128-bit cryptographic CSP nonce (`answer/16283098`), and edge-detected `data-restrict-data-processing="1"` (`Sec-GPC: 1` or first-party `lb_rdp=1` cookie) **strictly inside closed ad-marker regions** (`<!--ad:begin slot=...-->...<!--ad:end-->`).
  3. **Zero `304 Not Modified` on nonce-stamped monetized HTML (`CRIT-01`):** Per RFC 9111 §§3.2/4.3.4 and Fetch §4.6, `304` overwrites cached CSP headers while leaving cached HTML with the prior nonce. Therefore, when `adsAllowed === true`, the Worker MUST omit `ETag`/`Last-Modified`, ignore `If-None-Match`, and always return `200 OK` with **`Cache-Control: private, no-cache, no-transform`** (preventing CSP-nonce desync AND preserving browser **bfcache**). Non-US, kill-switched, and ad-free pages carry `script-src 'none'` and retain `ETag`/`304` with `Cache-Control: public, max-age=60, no-transform`.
  4. **Cloudflare zone body transforms (`EDGE-03`):** Email Obfuscation, Rocket Loader, Automatic HTTPS Rewrites, Web Analytics auto-beacon, Polish, and Mirage MUST be verified **OFF** via CI/post-deploy API check.
  5. **Amended `T-53` Production Verification:** Live verification fetches production HTML, strips closed ad-marker regions, and asserts byte-for-byte SHA-256 match against the editor-signed `R3.0` composite hash; inside each closed marker, `T-53` verifies exact match against the closed ad-markup template modulo validated `[A-Za-z0-9+/=]{22,24}` nonce, configured production `ca-pub-`, and optional `data-restrict-data-processing="1"`.

### A4. Formal `R3.10` Amendment — Step 0 YubiKey `ed25519-sk` with Explicit SSHSIG FIDO `UP+UV` Flags Enforcement (`C5`, `CRIT-03`)
- **Context:** `FINAL_PLAN.md` R3.0 specifies raw RFC 8032 Ed25519 for Step 0 and WebAuthn hardware authenticators from Phase 0. Adopting YubiKey 5 `ed25519-sk` on Day 1 provides hardware PIN + physical touch presence immediately, but `man.openbsd.org/ssh-keygen` confirms `allowed_signers` does **not** enforce `verify-required` on raw `sk-ssh-ed25519@openssh.com` keys (only on SSH certificates).
- **Binding Rule:**
  1. Step 0 supports `ed25519-sk` hardware signing (`ssh-keygen -t ed25519-sk -O resident -O verify-required`) **ONLY** when `packages/signing` runs BOTH `ssh-keygen -Y verify -n latestbreaking/r3.0/sign` AND a deterministic SSHSIG binary flags parser asserting `(fidoFlags & 0x05) === 0x05` (both User Presence `0x01` and User Verification `0x04` set). Any signature lacking `UV` fails closed (0 ad bytes).
  2. Every `R3.0` signature signs the **compile-then-sign exact `R3.0` composite hash** (rendered HTML outside closed ad markers + every same-origin document, script, module, stylesheet, and data file) computed exclusively by `packages/signing/canonical.ts` (`SIG-01`).
  3. The `R3.10` owner-signed key registry (`trust/key_registry.json`) enforces a **10-minute `notBefore` activation delay** on newly added keys and **immediate revocation** on `revokedAt`.

### A5. Calculator Sandbox Hardening (`C6`, `CRIT-06`, `F19`, `SEC-05`)
- `/tools/calc/{slug}/frame.html` MUST be served by the Worker from R2 with:
  ```http
  Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src https://latestbreaking.com/tools/calc/{slug}/; style-src https://latestbreaking.com/tools/calc/{slug}/; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https://latestbreaking.com
  Cross-Origin-Resource-Policy: same-origin
  Referrer-Policy: no-referrer
  ```
- No `'self'` (eliminating Chromium W3C CSP3 §2.2.2 `self-origin` leak), no `img-src`, no origin-wide `script-src`, and **NO `Integrity-Policy` header** (WebKit Bug 326340).
- `/tools/calc/{slug}/*.(js|css)` serves `Access-Control-Allow-Origin: *` + `Cross-Origin-Resource-Policy: cross-origin` + `Cache-Control: public, max-age=31536000, immutable`.

### A6. Zero-Decompression Live `.gov` Fetcher & Ingestion Hardening (`CRIT-05`, `F15`, `D-52`, `SEC-06`)
- Live `.gov` fetchers use `undici.request()` with `Accept-Encoding: identity` and **reject non-`identity` `Content-Encoding` responses unread** (protecting native C Brotli/zlib decoders against `CVE-2026-111497`-class memory corruption).
- Hard `1 MB` body cap, `5s` `AbortSignal`, exact per-agency `allowedHostnames` (never `*.gov`/`*.mil` wildcards), DNS-resolved IP pinning rejecting RFC 1918 / loopback / link-local / CGNAT / ULA / metadata ranges, and manual redirect following capped at 3 re-validated hops.
- Forced bulk archives (e.g., DoD DTMO BAH ZIPs) are decompressed exclusively inside an unprivileged `--network=none` container (or checksummed manual verified ingestion during Step 0 if `travel.dod.mil` WAF blocks CI).

### A7. Privacy, CMP & Non-US Crawler Verification (`C3`, `HIGH-02`, `HIGH-05`, `D-05`)
- **US-first Step 0 loads ZERO CMP** (`answer/14126816`). Fake "TCF v2.4" references in `w4_redteam_raw.md` are struck; future UK/EEA expansion uses **IAB TCF v2.3** placed at end of `<body>`.
- Edge Worker reads `Sec-GPC: 1` and first-party opt-out cookie `lb_rdp=1` (managed at `/privacy` per `D-05`/`D47`) and stamps `data-restrict-data-processing="1"` onto `<ins>` before first byte, with `ad-boot` checking `navigator.globalPrivacyControl` as defense-in-depth.
- Non-US requests strip all closed ad markers (`script-src 'none'`), while preserving `ads.txt` and `<meta name="google-adsense-account" content="ca-pub-...">` (0 ad scripts, 0 cookies) so Google AdSense site verification succeeds from any datacenter. Cloudflare WAF/Bot Fight Mode MUST exempt verified Google crawler ASN `AS15169`.

### A8. Step 0 Calendar, Edge PV Denominator, Provenance & M1 Scope (`CRIT-07`, `CRIT-08`, `CRIT-09`, `HIGH-04`, `HIGH-08`)
- **AdSense Submission Timing Reconciled:** Supersedes the Day 14 application rule in `FINAL_PLAN.md` R3.13 L410 for Wave 1/Wave 2 staging: submit for AdSense review once all 30 Utility pages + neutral pages + first 3 News briefs are live (~Day 35), yielding a realistic Stage 3 span of **Days 18–155+** (hard cap Day 188 including 3–28d AdSense review + 90–120d live window + 4d finalized lag).
- **Edge PV Denominator (`CRIT-07`):** Cloudflare **Workers Logpush** (included on Workers Paid `\$5/mo` up to 10M reqs/mo) exports every `GET 200` US HTML PV (excluding `HEAD`, `Sec-Purpose: prefetch|prerender`, and the hash-pinned bot-UA list, bucketed in `America/Los_Angeles`) to an R2 bucket with **Object Lock / WORM retention `>= 180 days`**.
- **AdSense Reporting API v2 (`HIGH-08`):** Pulls MUST specify `reportingTimeZone=GOOGLE_TIME_ZONE` (`America/Los_Angeles`) and join strictly on immutable `CUSTOM_CHANNEL_ID` (`reportingDimensionId`) and `AD_UNIT_ID` (never `ACCOUNT_TIME_ZONE` or mutable `CUSTOM_CHANNEL_NAME`).
- **Provenance Tier (`CRIT-08`):** Single-repo `actions/attest@v4` on the **public** static-press release repo delivers **SLSA v1.0 Build Level 2** (`SUP-04`, free on GitHub Free/Pro/Team; zero unpublished drafts or secrets ever committed).
- **M1 Release Twins (`CRIT-09`):** Deferred out of Step 0 (Owner Pre-Flight Decision #5). Step 0 runs clean 30 Utility + 15 News cohorts + M2 GSC Search-Impression Futures.
- **Database Pin (`F22`, `MED-08`):** Zero DB in Step 0; Phase 0+ PostgreSQL major version (`18.x` vs `19.x`) is pinned when Phase 0 begins, using a `FOR UPDATE SKIP LOCKED` transactional outbox with `NOTIFY` strictly as a latency wakeup hint.
- **Rejected CVE Struck:** `CVE-2026-118170` (cited in `m6_arch_raw.md`, rejected 1 Dec 2026) is struck from all normative specs.

---

## 2. Owner-Responsibility Map & Realistic Staffing SLAs (`D-02`)

Because the public surface is 100% static/edge on Cloudflare Workers + R2 (zero origin servers, zero DB, zero 24/7 origin paging in Step 0), a solo/2-person team enforces these binding SLAs:

| Incident Class | Severity | SLO | Owner | Mechanism |
| :--- | :--- | :--- | :--- | :--- |
| Emergency Ad Kill-Switch (`global` or `--slug`) | `page` | `<= 5 min` visible at edge | `owner` | Offline Ed25519-signed `kill-sheet.json` -> R2 upload (`<= 60s` isolate TTL) |
| Legal / Defamation / Privacy Takedown (`410`) | `page` | `<= 5 min` visible at edge | `owner` | Signed tombstone update in `manifest.json` + R2 WORM deletion journal (`DATA-05`) |
| `T-53` Live Production Hash / Marker Mismatch | `page` | `<= 60 min` ad code stripped | `owner` | Automated 6-hour `T-53` cron + post-deploy check triggers automatic/manual kill-sheet |
| KEV / Critical Runtime Security Patch (`SUP-03`) | `ticket` (same-day) | `<= 24 h` | `owner` | CI `osv-scanner` + Renovate `vulnerabilityAlerts`; static utility pages unaffected (`SIG-08`) |
| Non-Critical Security Patch (`SUP-03`) | `ticket` | `<= 72 h` | `owner` | Scheduled patch PR + full Stage 1/2 CI gate re-run |
| Step 0 `T-61` Daily Reconciliation Drift (`> 1%`) | `ticket` | `<= 24 h` (auto-marks incident day) | `owner` | Daily AdSense API v2 vs R2 WORM Logpush check |

---

## 3. AI & Ad Crawler Policy Matrix (`D-68`, `HIGH-02`)

Enforced via committed `robots.txt` (Step 0 crawl exception approved 10 Dec 2026 applies strictly to the 45 Step 0 cohort pages + neutral pages + `ads.txt` + sitemaps + `.ics` calendars):

| User-Agent / Crawler | Access Policy | Rationale |
| :--- | :--- | :--- |
| `Mediapartners-Google` | **ALLOW** (all Step 0 cohort & neutral pages; WAF/ASN `AS15169` exempt) | Required for AdSense contextual evaluation & policy review (`answer/1346295`, `HIGH-02`) |
| `Google-Display-Ads-Bot` | **ALLOW** (all Step 0 cohort & neutral pages; WAF/ASN `AS15169` exempt) | Required for Google display ad landing-page quality checks |
| `Googlebot`, `Bingbot`, `DuckDuckBot`, `Applebot` | **ALLOW** (cohort + neutral pages; `Disallow: /tools/calc/*/frame.html`, `Disallow: /r/`) | Core organic search discovery (`R3.13` crawl exception) |
| `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot` | **ALLOW** (search citation indexing) | Drives organic citation discovery with attributed links |
| `GPTBot`, `CCBot`, `Google-Extended`, `ClaudeBot`, `Bytespider`, `meta-externalagent` | **DISALLOW** (training/bulk scraping bots) | Protects original human-authored YMYL analysis while preserving search indexing |
