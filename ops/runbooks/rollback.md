# Runbook: Roll back a release (`SPEC_AMENDMENT_2026-12-24-NEWSROOM` D4)

**SLO:** the earlier release is live within 5 minutes. **Owner:** `owner`.

A release whose live check fails undoes itself. Use this when a problem shows later.

```bash
gh workflow run rollback.yml -f target_env=production                            # the release before the live one
gh workflow run rollback.yml -f target_env=production -f release_id=<32 digits>  # any release still in the bucket
```

The run first lists the releases that are there: the last 10, and always the live one and the one before it. It then moves one pointer, waits 90 seconds, checks every live page and file, and keeps the manifest for the 6-hour monitor.

- **Takedowns stay in force.** A rollback cannot bring back a page that was taken down.
- **The Worker's own code does not change.** If the Worker is the problem, revert the commit and run `deploy-edge.yml`.
- **Once edge manifests are signed (Step 0), go back at most three code releases.** The Worker knows the calculator frames of the four newest manifests. For an older release, sign its manifest first: `node scripts/sign-edge-manifest.ts --env production --manifest <its build-manifest.json>`.
- **The next release goes forward again.** Fix the cause before you run `deploy-edge.yml` or `release-content.yml`. After a rollback, the content lane builds with the code of the release that is live now.

From a computer with the R2 credentials: `node scripts/rollback.ts --env production --list`, then the same without `--list`.

**Drill:** roll back staging once before the first production deploy, and then once a quarter (`ops/drills/README.md`).
