# Runbook: Emergency Ad Kill-Switch (`OPS-01` / `OPS-04`)

**SLO:** ads gone from the affected pages within 5 minutes. The Worker picks up a new record within 60 seconds of upload.
**Owner:** `owner`, human only. Stopping ads takes effect on upload. Bringing them back always waits 10 minutes (R3.10).

## What you need
- The offline owner control key (`owner-control.pem`) and its public half (`owner-control.pub.pem`). This is an Ed25519 software key, because the Worker cannot verify a FIDO key.
- R2 credentials for the bucket `latestbreaking-control`, set up as an AWS CLI profile. The commands below use:

```bash
export MSYS_NO_PATHCONV=1   # Git Bash only: stops /news/... from being rewritten to a Windows path
R2="--endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com --region auto"
KEYS="--private-key-file owner-control.pem --public-key-file owner-control.pub.pem"
```

## Procedure
1. Download the whole control bucket. The next record builds on it, so a partial copy is refused.

   ```bash
   aws s3 sync s3://latestbreaking-control ./control $R2
   ```
2. Sign one record. Add `--genesis` only for the first kill-sheet ever.

   ```bash
   node scripts/kill-ads.ts --global --reason "<incident-id>" --state-dir ./control $KEYS
   node scripts/kill-ads.ts --slug /news/<slug> --reason "<incident-id>" --state-dir ./control $KEYS
   ```

   Killing one page keeps every earlier kill, and a global stop, in place.
3. Upload the new file under the key the command printed. `--if-none-match` refuses to replace an existing record. If it fails with `412 PreconditionFailed`, someone else signed first: delete your local file and start again at step 1.

   ```bash
   aws s3api put-object --bucket latestbreaking-control --key "<printed key>" --body "./control/<printed key>" --if-none-match "*" $R2
   ```
4. Wait 60 seconds. Open the page from a US address and check that the `Content-Security-Policy` header says `script-src 'none'` and the HTML contains no `adsbygoogle`.

## If the key or the upload is not available
Remove the `ADSENSE_PUBLISHER_ID` variable from the Worker in the Cloudflare dashboard and deploy that change. With no publisher ID the Worker serves every page without ads.

## Bringing ads back
Only after the cause is fixed and live T-53 passes. Upload as in step 3. The change starts 10 minutes after signing.

```bash
node scripts/kill-ads.ts --lift --reason "<incident-id> resolved" --state-dir ./control $KEYS
node scripts/kill-ads.ts --lift-slug /news/<slug> --reason "<incident-id> resolved" --state-dir ./control $KEYS
```

`--lift` ends the global stop only. Pages that were killed one by one stay killed until `--lift-slug`.

## Setup, once
- Every full deploy locks `latestbreaking-control` for good (`CONTROL_LOCKS` in `edge/worker/deployment.ts`), so no record can be replaced or deleted.
- **If a broken or stray object got in,** the Worker stops trusting the list and answers 503. Remove the lock rule in the Cloudflare dashboard, delete that one object, and deploy again. The deploy puts the lock back.
- The first kill-sheet is `--lift --genesis`. Until a kill-sheet exists, the Worker shows no ads at all.
