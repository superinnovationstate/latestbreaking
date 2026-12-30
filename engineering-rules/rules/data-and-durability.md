# Data and durability

This file extends SKILL_ISSUES "# Durability" (Idempotency, Concurrency, Migrations, Retries). Those rules bind unchanged. The register fixes (R3.16 D56–D66, FINAL §0.4.13 D-04, D-08, D-64, D-65) are binding plan text and are not restated here. Rules marked **[Option 1]** apply only if Strapi + PgBouncer + Valkey is kept.

### DATA-01 — MUST make every table that a gate, audit or signature check reads as evidence append-only for all runtime roles: REVOKE plus a trigger, not a comment
Why: R3.16 D66 fixes two audit tables. Evidence tables keep being added: signatures, control records, key registry, revision ledger, snapshot fetches, publication records.
Example: `REVOKE UPDATE, DELETE, TRUNCATE ON ops.page_signatures FROM PUBLIC, svc_compiler;` plus a `BEFORE UPDATE OR DELETE` trigger that raises an error. A correction inserts a new row.
Enforced by: a T-44 test that loops over every table tagged `-- evidence` in the migrations and asserts that UPDATE and DELETE fail for each runtime role.
Source: 800-53r5 (AU-9), ASVS5 (16.4.2), PG-DOCS.

### DATA-02 — MUST build the edge manifest as a pure function of one database snapshot of the publication, redirect and takedown rows, through one writer, with a conditional write on the manifest version
Why: two concurrent publishes or takedowns that each read manifest v5 and write v6 lose one entry. A lost takedown is a legal failure (FINAL:313).
Example: the manifest worker holds the `manifest` lease (fenced per the baseline). It reads all rows in one `REPEATABLE READ` snapshot, builds the manifest from it, records the highest `publish_seq` it saw, and writes `manifest/v{n+1}.json` with a create-only condition. Only then does it swap the pointer, with a compare-and-swap on `n`. A failed CAS rebuilds from the database.
Enforced by: T-31's manifest race test (FINAL §0.4.8): 50 concurrent publishes plus 5 takedowns must all appear in the final manifest. Takedowns stay visible at the edge in under 1 minute.
Source: CWE (367), RFC (9110, conditional requests), PLAN_REVIEW F09.

### DATA-03 — MUST connect directly to PostgreSQL, not through PgBouncer, for migrations, `LISTEN`, session `SET` and session advisory locks; pooled code MUST use only transaction-scoped state (`SET LOCAL`, `pg_advisory_xact_lock`) [Option 1]
Why: PgBouncer's transaction mode never supports `SET`/`RESET`, `LISTEN` or session advisory locks (PGB-FEATURES). The scheduler's `listenClient` (FINAL_PLAN.md:1272) and the migration `lock_timeout` (D-65) depend on them.
Example: `DATABASE_URL_DIRECT` is used only by `listenClient` and the migration runner. `DATABASE_URL` points at PgBouncer.
Enforced by: T-00 (`SHOW lock_timeout` = 5s inside DDL), plus a T-46 test that runs the NOTIFY round-trip while PgBouncer is in the path. A lint rule bans `SET ` without `LOCAL` and `pg_advisory_lock(` in app code.
Source: PGB-FEATURES, PG-DOCS.

### DATA-04 — MUST NOT rely on Strapi's Document Service joining a database transaction unless a test aborts that transaction and finds zero rows written [Option 1]
Why: Strapi documents transactions as experimental (STRAPI-TX).
Example: R3.16 D61 already moves the publication record into a transaction owned by the worker. Any other cross-call atomicity claim needs its own abort test.
Enforced by: T-05, extended to cover every call site that passes a `trx`.
Source: STRAPI-TX.

### DATA-05 — MUST record every hard deletion of personal data, every takedown and every key revocation in a deletion journal kept outside database backups, and MUST replay that journal after any restore before the database serves traffic
Why: restoring a backup brings back subscriber PII that was hard-deleted, taken-down pages and revoked keys (FINAL §0.4.15).
Example: `journal/deletions/2026-12-11.ndjson` in WORM object storage, one line per `{email_hmac, deleted_at}` or `{short_id, takedown_at}`. `restore.sh` applies it and then refuses to finish if a journal entry still matches a row.
Enforced by: gate T-63 (FINAL §0.4.15), the restore drill, asserts that zero journaled rows survive.
Source: PG-PITR, ASVS5 (V14), PLAN_REVIEW F10.

### DATA-06 — MUST run PostgreSQL with continuous WAL archiving (PITR), and MUST run a timed restore drill at least every 90 days
Why: the database holds signatures, audit history and subscriber consent proof. FINAL §0.4.15 sets the backup and restore plan.
Example: a quarterly job restores to a scratch instance at a chosen time, replays the DATA-05 journal, runs T-00 and row-count checks, and records the time to recover against the RTO in FINAL §0.4.15 (gate T-63).
Enforced by: the drill job's record in `ops/drills/` (an OPS ticket fires when it is overdue), and human sign-off of the RPO/RTO.
Source: PG-PITR, SRE-SLO.

### DATA-07 — MUST give every table that grows with events a retention rule (batch purge job or a documented keep-forever reason) in the same migration that creates it
Why: D-64 adds outbox purging after the fact. Snapshot fetches, security events, receipt refusals and RUM rollups grow the same way.
Example: `-- retention: delete delivered rows older than 30 days, batches of 10k (job: purge_outbox)`. Or: `-- retention: forever (legal evidence, counsel O4)`.
Enforced by: a migration lint that rejects `CREATE TABLE` without a `-- retention:` line.
Source: CWE (400), SSDF (PW.8.2).
