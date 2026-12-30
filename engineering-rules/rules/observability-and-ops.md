# Observability and operations

This file extends SKILL_ISSUES "## Shutdown and resources" and "## Errors". FINAL §10 (telemetry and alerts), D-02 (staffing table, out-of-hours paging limited to takedown, publish-halt and ad-policy kill) and D-66 (paging thresholds) are binding and are not restated.

### OPS-01 — MUST give every paging alert an SLO, a named staffed owner, and a runbook link in the alert payload; an alert without all three is a ticket, not a page
Why: a 2–5 person team cannot answer pages that have no owner or procedure (D-02). An alert nobody can act on trains people to ignore alerts.
Example: `alert: takedown_not_purged_5m; slo: takedown visible ≤ 5 min, 99%/30d; owner: legal-ops-oncall; runbook: ops/runbooks/takedown.md`.
Enforced by: a CI lint over `ops/alerts/*.yaml` that requires `slo`, `owner` and `runbook` for `severity: page`; FINAL §12 "fire every alert once in staging".
Source: SRE-SLO, SRE-MON, SRE-ALERT.

### OPS-02 — MUST write one append-only audit event for every signature, control record, key-registry change, takedown, ads on/off change, alert send, deploy, edge-config apply and gate override, with actor, target, before and after hashes, and a correlation ID
Why: the R3.0 and R3.10 chain of custody must survive a dispute. Logs from the CDN or CI vendor are not under our retention.
Example: `ops.security_and_policy_audit(id uuid, at timestamptz default now(), actor text, action text, target text, before_sha256 bytea, after_sha256 bytea, correlation_id uuid)`, covered by DATA-01.
Enforced by: a T-44 test that runs each action once and asserts exactly one event; DATA-01's append-only test.
Source: ASVS5 (16.3.1, 16.3.2, 16.4.2), 800-53r5 (AU-9, AU-10), CS-LOG.

### OPS-03 — MUST emit structured JSON logs with `correlation_id`, `principal`, `job_kind`, `document_id` and `publish_seq` at every I/O boundary, and MUST NOT log email addresses, raw IPs, tokens, cookies, keys or model prompts that contain source text
Why: the plans trace a publish across the worker, gate, compiler, edge and alerts. Without one ID, an incident cannot be reconstructed. PII in logs breaks the deletion promises.
Example: `{"level":"info","msg":"publish.committed","correlation_id":"…","principal":"svc_zone3","document_id":"…","publish_seq":4812}`.
Enforced by: a redaction test that runs the subscribe, confirm and publish fixtures and greps all captured log output for the fixture email, IP and token (0 hits).
Source: CS-LOG, ASVS5 (16.2.5), CWE (532), SRE-MON.

### OPS-04 — MUST exercise every kill switch (ads off, publish halt, freeze, takedown, alert stop) in staging at least monthly, and record the time from action to effect against its SLO
Why: a kill switch that is never tried fails when it is needed. D-75 and D48 make ads-off automatic and risk-decreasing, so it must also be fast.
Example: `ops/drills/2027-01-kill-switches.md`: ads off took 38 s at the edge, takedown took 2 min 10 s to show `410`.
Enforced by: an OPS ticket that fires when the drill record is older than 31 days.
Source: SRE-RELENG, SRE-SLO.

### OPS-05 — MUST hold a blameless postmortem with a regression test for: any R3.0 breach, any missed takedown SLO, any duplicate or unapproved alert send, any data loss, and any gate that was bypassed
Why: these are the failures that cost the business its AdSense account, legal standing or subscribers. Each needs a test so it cannot recur.
Example: `ops/postmortems/2027-02-03-ads-on-mismatched-page.md` links the PR that adds the failing T-53 fixture.
Enforced by: human review (the owner signs off each postmortem); TEST-02's mutation of the new regression test.
Source: SRE-POSTMORTEM, SSDF (RV.2.2).
