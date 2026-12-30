# Security

This file extends SKILL_ISSUES "# Security" (Authentication and authorization, Injection, XSS, CSRF, SSRF, Secrets). It does not restate those rules. It adds the risks specific to this project: untrusted feeds and PDFs, LLM output, ad pages that cannot carry a nonce CSP, the calculator sandbox, and editors who sign.

### SEC-01 — MUST NOT render CMS, feed or LLM text through any HTML sink; JSON-LD is the only `dangerouslySetInnerHTML` allowed
Why: this content model has no raw-HTML field (FINAL §2.2 `bodyBlocks`), so a sanitizer path for content would be unused attack surface. This is tighter than the baseline's DOMPurify allowance.
Example: good: `<p>{block.text}</p>`. Bad: `marked(block.text)` followed by `dangerouslySetInnerHTML`, even when the output goes through DOMPurify.
Enforced by: T-02 (an AST ban on `dangerouslySetInnerHTML` outside `packages/render/jsonLd.tsx`) and T-29.
Source: CS-XSS, ASVS5 (1.3.1), CWE (79).

### SEC-02 — MUST build every rendered `href` and `src` from a typed source record (absolute `https:` URL, parsed at ingestion), never from LLM output
Why: R3.11 says links come only from typed facts. A model that can emit a URL can be steered by prompt injection.
Example: the `SourceRef` parser stores a URL only if `new URL(raw).protocol === 'https:'` and the URL is at most 2,048 characters. The URL comes from the source registry. The prose block may only carry `[C3]` claim chips.
Enforced by: T-55 (extended to reject `://` and `www.` in the prose block) and T-37 injection cases.
Source: CS-XSS, CWE (79), CWE (829).

### SEC-03 — MUST parse untrusted bytes (PDF, HTML, XML/XBRL, CSV, ZIP, images) in a child process that has no database credentials, no network access, and caps on bytes, time and memory
Why: a crafted file can exploit a parser. Before FINAL_PLAN §D.6 "Parser sandbox" (PLAN_REVIEW F11), Zone 1's parsers ran with database write grants and no limits on XML entities or decompression.
Example: the archivist stores raw bytes, then runs `execFile(parser, [path], { timeout: 30_000, maxBuffer: 8 << 20 })` in a container with `--network none` and a 512 MB memory cap. The parser emits JSON on stdout, the parent `strictObject`-parses it, and the parent alone inserts the rows. The XML parser has DTDs and external entities off. The decompressed size is capped at 50 MB and at 100× the input.
Enforced by: T-46 "Parser sandbox", with fixtures for a billion-laughs XML, a zip bomb and a 2 GB PDF, among others. Each must be refused within its limits, with 0 rows written. The container spec is reviewed under AGT-02.
Source: ASVS5 (13.2.4), CWE (400, 770), CS-SSRF.

### SEC-04 — MUST send a hash-based strict CSP on every page class that can never carry ads, and MUST deliver ad-page headers from edge configuration
Why: AdSense supports only nonce-based strict CSP (ADS-CSP). Immutable static pages cannot carry per-response nonces, so ad pages keep FINAL §3.2's nonce-free directives. Pages that never carry ads have no such constraint.
Example:
- Fact Sheets, neutral pages, `/alerts/*`, `/privacy` and editor tools get `script-src 'sha384-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'`. A static page delivers this as a compiler-emitted `<meta http-equiv>`; editor tools deliver it as a header.
- Ad-capable templates get the FINAL §3.2 header set from the edge config.
- Static export cannot set headers (NEXT-EXPORT), so no CSP lives in `next.config` `headers()`.

Enforced by: an edge-config test that fetches one URL of each route class and asserts the exact header set, and a T-02 ban on `headers()` in `next.config`.
Source: CSP3, CS-CSP, ASVS5 (3.4.3), ADS-CSP, NEXT-EXPORT, TT.

### SEC-05 — MUST serve each calculator as its own URL document with its own header CSP, sandboxed with `allow-scripts` only, and never as `srcdoc`
Why: a `srcdoc` document inherits the parent's policy container (WHATWG-HTML), and the ad-page CSP has no `script-src`. An origin-wide `script-src` would also admit any other same-origin script.
Example: `<iframe sandbox="allow-scripts" src="/tools/fpl/calc/9f3c….html">`, whose response carries `default-src 'none'; script-src https://www.example.com/tools/fpl/a/; style-src https://www.example.com/tools/fpl/a/; connect-src 'none'; img-src 'none'; form-action 'none'; base-uri 'none'`. Every `<script type=module>` carries `integrity` and `crossorigin="anonymous"`. Data ships as JS modules, because the `json` destination is governed by `connect-src` (CSP3).
Enforced by: T-61 (calculator function and canary privacy, in three engines) and the edge-config header test.
Source: CSP3, WHATWG-HTML, MDN-SRI, CS-HTML5, CS-3PJS, ASVS5 (3.6.1).

### SEC-06 — MUST fetch arbitrary URLs only with `undici.request()` through the egress proxy, pinned to a validated IP, with redirects followed by hand (at most 3 hops, each re-validated) and a body cap
Why: `fetch()` decompresses automatically and has no switch to turn that off (UNDICI). That defeats R3.16 D76 / FINAL D-52. Every redirect hop is a new SSRF target.
Example: resolve the host, then reject the URL if any answer is private, loopback, link-local, CGNAT or a metadata address. Connect to the checked IP. Discard the body unread if `content-encoding` is not `identity`. Cap the body at 1 MB and the call at 5 s with an `AbortSignal`. Ingestion fetches only exact hosts listed in `source-registry.allowedHostnames`.
Enforced by: T-46 and the new T-04 cases: a `br` body is not decoded; a rebinding host, a redirect to 169.254.169.254, and a redirect to a non-allowlisted host are all refused.
Source: CS-SSRF, ASVS5 (1.3.6, 13.2.5), UNDICI, CWE (918).

### SEC-07 — MUST put every editor and admin surface (CMS admin, workbench, review cockpit) behind phishing-resistant authentication with a hardware authenticator, off the public internet
Why: an editor's session can sign pages that earn money. Passwords and OTP codes can be phished, while AAL3 requires a non-exportable key with phishing resistance (800-63B-4 §2.3.2).
Example: the admin host sits behind an identity-aware proxy that requires a WebAuthn hardware key. Strapi's own SSO is a paid feature (STRAPI-SSO), so the proxy is the default for Option 1. The public CDN has no route to the admin.
Enforced by: a staging-release check that an unauthenticated request to the admin host from outside the proxy gets no Strapi response, plus human review under AGT-02.
Source: 800-63B-4, STRAPI-SSO, ASVS5 (V6), 800-53r5 (AC-6).

### SEC-08 — MUST keep a committed secret inventory (`ops/secrets.yaml`: name, kind, owner, store, rotation period, blast radius; never values), and every runtime secret MUST come from that store
Why: the plans name KMS keys, service tokens, mTLS certificates, HMAC keys, AdSense OAuth, ESP keys and signing keys, but say nowhere where any of them lives.
Example: `- name: alerts-email-hmac-v1, kind: hmac-key, store: kms, rotation: never-without-reindex, blast: subscriber blind index`.
Enforced by: a CI check that every env/secret reference in code and deploy config appears in the inventory and vice versa; push protection plus the baseline secret scanner.
Source: CS-SECRETS, ASVS5 (13.3.1, 13.3.2), GH-PUSHPROT, CWE (798).

### SEC-09 — MUST give each process that reads untrusted bytes or LLM output a database role with no DELETE or TRUNCATE anywhere, UPDATE only on columns named in `ops/expected-grants.sql`, and no access to the signing, control-record or `alerts` schemas
Why: R3.16 D04, D09 and D64 already fix three tables one at a time. A role-level rule stops the fourth.
Example: `svc_zone1` and `svc_zone2` get `INSERT` on their own `ops.*` tables, and `svc_zone1` also gets `UPDATE` on the `ops.story_clusters` clustering columns only, never `cluster_state` (D64). A test enumerates `information_schema.role_table_grants` and compares the result with an expected list.
Enforced by: T-44 "Grant snapshot", which fails on any grant not in `ops/expected-grants.sql`.
Source: 800-53r5 (AC-6), ASVS5 (V8), PG-DOCS.
