# Email alerts

The alerts system is required by a fixed owner decision and must carry no ads. FINAL §9.4, §0.4.6 and D-23, D-26 and D-70 are binding design. These rules close the gaps between them. Gate: T-33.

### MAIL-01 — MUST give the public alert endpoints (subscribe, confirm, unsubscribe, unsubscribe-by-email) one response body, status and timing class whether or not the address exists
Why: D-26's unsubscribe-by-email form sends a link "only to an address with an active row" (FINAL:375). If its response differs, anyone can test whether an address is subscribed.
Example: every outcome returns `303 → /alerts/check-email`. The mail send runs from the outbox, so response time does not depend on it.
Enforced by: an extended T-33 case that, for a known and an unknown address on each endpoint, asserts identical status, body bytes, and p95 latency within 50 ms.
Source: ASVS5 (V6), RFC (8058).

### MAIL-02 — MUST reject unsafe methods on the alert endpoints unless `Sec-Fetch-Site` is `same-origin` (or `Origin` matches exactly when the header is absent), except the RFC 8058 one-click POST, which is authorised by its signed token
Why: the baseline's CSRF rule applies, but mail clients send the one-click POST cross-site with no cookies, so it needs a token-based exception that is spelled out.
Example: `/api/alerts/unsubscribe` accepts `List-Unsubscribe=One-Click` POSTs with a valid `u` token from any site. `/api/alerts/subscribe` requires same-origin.
Enforced by: T-33 cases: a cross-site subscribe returns 403; a cross-site one-click POST with a valid token unsubscribes; a cross-site one-click POST with a tampered token returns 400 and changes nothing.
Source: MDN-HEADERS, RFC (8058), ASVS5 (V3).

### MAIL-03 — MUST create `alert_send` only from a human Editor action, and MUST show the editor the exact subject and body bytes that will be sent before the action is accepted
Why: fixed owner decision (human-controlled alerts) and R3.3 (numbers stay out of model prose). An alert summary drafted by a model would otherwise reach inboxes unseen.
Example: the "Send breaking alert" dialog renders the final MIME text. Its SHA-256 is stored in `alerts.sends.body_sha256`, and the sender refuses to send if the rendered body differs.
Enforced by: T-37 (agent principals cannot write `alert_send` or `alerts.*`) and a new T-33 case where a body changed after approval means no send.
Source: 800-53r5 (AC-5), CWE (345).

### MAIL-04 — MUST keep alert mail authenticated and compliant: SPF and DKIM (2048-bit), DMARC aligned with the From domain (RFC 9989), RFC 8058 headers, a visible unsubscribe link, and unsubscribes applied at once
Why: Gmail and Yahoo require these of bulk senders, and the bulk status is permanent once reached (GMAIL). RFC 7489 is obsolete; cite RFC 9989.
Example: DMARC starts at `p=none` with aggregate reports. It moves to `p=quarantine` after 30 days of clean, aligned reports.
Enforced by: the T-33 staging-release tier (DNS and header checks), plus the §0.4.6 spam-rate circuit breaker (stop at 0.30%).
Source: GMAIL, YAHOO, RFC (9989, 6376, 7208, 8058).

### MAIL-05 — MUST store a key version with every keyed hash (`email_hmac`, `ip_hmac`, token hashes), and MUST NOT rotate the suppression-list key without a recorded re-index plan
Why: the suppression list outlives the deleted addresses (FINAL:2182), so its HMAC cannot be recomputed after rotation. An unversioned rotation silently re-opens suppressed addresses.
Example: `email_hmac BYTEA NOT NULL, hmac_key_version SMALLINT NOT NULL`, and lookups compute the HMAC under every live key version.
Enforced by: a migration lint (every `*_hmac` column has a sibling `*_key_version`); SEC-08's inventory row for each key.
Source: CS-KEY, ASVS5 (11.1.2).
