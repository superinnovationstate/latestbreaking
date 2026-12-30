---
name: schema-migration
description: Use when writing or reviewing any database migration, new table, column, constraint, index, role or grant (ops, alerts, publication, signing or Strapi-side tables), or any backfill.
---

# Schema change or migration

The baseline SKILL_ISSUES "## Migrations" and "## Concurrency" apply in full. This skill adds the project specifics.

## Steps

1. **Contract first.** Write the high-stakes Pre-Edit Contract in the PR:
   - the invariants and the constraint that enforces each;
   - which roles can read and write;
   - the expand → migrate → contract steps;
   - the rollback.
2. **Placement:**
   - Custom DDL lives in `db/ops-migrations/` (or `db/alerts-migrations/`).
   - It runs through the external runner as a deploy step, connected **directly** to PostgreSQL, not through PgBouncer, with `SET lock_timeout = '5s'` (D-65, DATA-03).
   - **[Option 1]** It runs after Strapi's schema sync and never as a Strapi migration.
3. **Every new table:**
   - A `-- retention:` line (DATA-07).
   - PK, FKs, `NOT NULL` and `CHECK` constraints.
   - `timestamptz` columns.
   - IDs as `uuid` (D35).
4. **Evidence tables** (signatures, control records, audit, receipts, ledgers, snapshots, publication records):
   - Tag with `-- evidence`.
   - REVOKE UPDATE, DELETE and TRUNCATE from runtime roles, plus a blocking trigger (DATA-01).
   - Add the table to the T-44 loop.
5. **Grants:**
   - Least privilege, column-level where needed (D64).
   - Update `ops/expected-grants.sql` (SEC-09).
   - Untrusted-input roles get no UPDATE or DELETE.
6. **Keyed hashes** get a `*_key_version` sibling column (MAIL-05).
7. **Live tables:**
   - `CREATE INDEX CONCURRENTLY` one statement per file, outside any transaction; drop the `INVALID` index on failure.
   - Add constraints `NOT VALID`, then `VALIDATE CONSTRAINT`.
   - Backfill in resumable batches of at most 10k rows.
8. **Personal data:** a column holding PII must be covered by the DATA-05 deletion journal and must never be logged (OPS-03).
9. **Verify:**
   - T-00 (empty-DB boot, migrations twice).
   - The T-44 append-only and grant tests.
   - A restore-drill dry run, if the change touches PII or evidence tables.
10. **Report** with AGT-06. Migrations of evidence tables are AGT-02 protected paths.
