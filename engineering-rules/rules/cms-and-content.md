# CMS, content and the AI pipeline

Rules marked **[Option 1]** are retired, because Strapi is gone (`SPEC_AMENDMENT_2026-12-20.md` A2). The editorial checks (T-38–T-56) are defined in FINAL_PLAN and are not restated here.

### CMS-01 — MUST store every public text field as plain text or as a typed block from the closed block list; no field holds HTML or Markdown that is rendered as markup
Why: a free-markup field is an XSS sink and a way to smuggle copy past the T-39 and T-55 checks.
Example: `bodyBlocks` is the FINAL §2.2 dynamic zone. A Markdown "rich text" field is not added, even for `/about` pages.
Enforced by: a schema snapshot test (Strapi content-type JSON or workbench schema) that fails on any `richtext`, `blocks` or HTML-typed attribute; SEC-01.
Source: CS-XSS, ASVS5 (1.3.1).

### CMS-02 — MUST let the server set `origin`, `plane`, `monetization`, `sensitiveEvent`, `reviewedBy` and every timestamp; agent-facing write endpoints parse an explicit field projection and reject everything else
Why: mass assignment is how an agent token sets `monetizationPolicy` (R3.16 D34, D74).
Example: `const draft = AgentDraft.parse(pick(body, AGENT_DRAFT_FIELDS))`, where `AgentDraft` is a `z.strictObject`. **[Option 1]** `rest.strictParams`, `documents.strictParams` and `documents.strictRelations` are set to `true` in `config/api` (STRAPI-API).
Enforced by: T-37 (strip and 403 cases), plus a config snapshot test of `config/api`.
Source: CS-MASS, ASVS5 (15.3.3), STRAPI-API.

### CMS-03 — MUST parse every model response at a boundary into a typed draft, and MUST NOT let model output choose links, images, labels, monetization, plane or recipients
Why: model output is untrusted input that may carry prompt-injected instructions (R3.11, FINAL_PLAN §F R7).
Example: the writer returns `{proseBlocks: string[], claimRefs: ClaimId[]}`, parsed with `strictObject` and bounded lengths. Everything else is assembled from typed facts by deterministic code.
Enforced by: T-37 (50 injection payloads), T-55 and T-47's ban on verdict booleans.
Source: ASVS5 (V2), CWE (345).

### CMS-04 — MUST version model ID, prompt text, decoding parameters and tool list (always empty for writers) in the repo, and MUST run the golden eval and red-team suites on every change to them
Why: a model or prompt change is a code change to the newsroom. Providers also retire or alter model IDs.
Example: `newsroom/models.lock.json` records `{writer: {model: "…", promptSha256: "…", maxOutputTokens: 1200, tools: []}}`. Its diff triggers FINAL_PLAN §D.8 suites (200 bundles + 60 traps; nightly red-team).
Enforced by: CI path filter that makes the eval job required when `newsroom/models.lock.json` or `newsroom/prompts/**` changes; T-50 calibration record.
Source: SSDF (PW.8.2), SSDF (PO.3.2).

### CMS-05 — MUST restrict writing-agent processes to network egress to the model endpoint only, with zero tool definitions in every request
Why: R3.11 says "no tools and no network", but the process must reach the model API; the rule makes the intended boundary testable.
Example: writer container egress policy allows only the model provider host via the egress proxy; a request builder asserts `tools.length === 0`.
Enforced by: a T-37 case that inspects recorded writer requests (0 tools) and an egress test (any other host refused).
Source: ASVS5 (13.2.4), CS-SSRF.

### CMS-06 — MUST NOT add any image-generation model, SDK or API call, and MUST NOT add any source that is another news outlet to the ingestion registry
Why: fixed owner decisions: no photorealistic AI images of real events; AI drafts from primary sources and never rewrites other outlets.
Example: bad: adding an image-generation SDK "for chart thumbnails"; bad: a wire or outlet RSS feed in `source-registry`.
Enforced by: T-43 (0 generative image SDKs; dependency denylist in T-02) and T-39 (0 bytes of other outlets' prose); human approval of every new source (skill `add-ingestion-source`).
Source: GSC (spam policies: scaled content abuse), ADS-REPL.
