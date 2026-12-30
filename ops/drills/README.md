# Operational Drills Log (`OPS-04` & `T-63`)

## Required Cadence
1. **Monthly Kill-Switch Drill (`OPS-04`, `<= 31 days`):** Exercise `kill-ads --slug`, `kill-ads --global`, and takedown `410` in staging; record elapsed seconds from signed upload to edge effect against the `<= 5 min` SLO.
2. **Pre-Launch & Quarterly Rollback Drill (`SPEC_AMENDMENT_2026-12-24-NEWSROOM` D4):** Run `rollback.yml` on staging, and record the seconds from the start of the run to the restored page.
3. **Pre-Launch & 90-Day Backup/Restore Drill (`T-63` / `DATA-05` / `DATA-06`):** Check that the locks of the journal bucket are on (`JOURNAL_LOCKS` in `edge/worker/deployment.ts`; every deploy sets them). Restore R2 artifacts into a fresh bucket, replay the WORM deletion/revocation journal, and re-verify every R3.0 signature and the signed edge manifest before serving traffic.

## Drill Record Template (`YYYY-MM-<drill>.md`)
- **Date (RFC 3339 UTC):**
- **Operator:**
- **Drill Type:** `kill-switch` | `rollback` | `t63-restore`
- **Action-to-Effect Duration:**
- **SLO Result:** `PASS` | `FAIL`
- **Evidence / Correlation IDs:**
