# Runbook: `T-53` Production Hash or Marker Mismatch (`SIG-09` / `OPS-05`)

**SLO:** Remove ad code from every affected URL within `<= 60 minutes` of detection.
**Owner:** `owner`.

## Procedure
0. **Ad-free site:** no page has ad code to remove. A release whose live check fails goes back by itself. If the 6-hour monitor found the difference (its issue names each page and file), start at step 2. If readers see something wrong meanwhile, run `ops/runbooks/rollback.md`.
1. **Immediate Containment (`<= 5 min`):** Run `ops/runbooks/kill-ads.md` (`--slug` for one page, `--global` if a shared file or a Cloudflare zone transform is suspected). The Worker already refuses ads on a page whose stored bytes differ from the signed manifest, and logs `ads_refused`, so a mismatch seen live points to a change after the Worker.
2. **Diagnose Cause:**
   - Check Cloudflare zone settings (`EDGE-03`): verify Email Obfuscation, Rocket Loader, Auto HTTPS Rewrites, Web Analytics auto-beacon, Polish, and Mirage are ALL OFF.
   - Run `LIVE_ORIGIN=https://latestbreaking.com ADSENSE_PUBLISHER_ID=<id> BUILD_MANIFEST_PATH=<deployed manifest> node scripts/verify-t53-live.ts`. The deployed manifest is the `deployed-manifest-production` artifact of the newest run of `deploy-edge.yml`, `release-content.yml` or `rollback.yml`. The script names the page and what differs.
   - Check whether a shared stylesheet/asset changed without re-signing (`T-53` PR case 3) or whether an ad string leaked into an unsigned page (`SIG-05`).
3. **Remediate & Re-Verify:** Fix root cause via PR, re-sign if content/shared asset legitimately changed, deploy via protected CI, and require green post-deploy `T-53` production run before lifting kill-sheet.
4. **Blameless Postmortem (`OPS-05`):** Any confirmed R3.0 breach MUST produce an owner-signed postmortem in `ops/postmortems/` linked to a new failing `T-53` regression fixture & mutant.
