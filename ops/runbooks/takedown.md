# Runbook: Legal / Privacy Page Takedown (`OPS-01` / `DATA-05`)

**SLO:** the URL answers `HTTP 410 Gone` within 5 minutes.
**Owner:** `owner`. A takedown takes effect on upload and removes the page's ads with it.

## The normal way: one command, no key

```bash
gh workflow run takedown.yml -f path=/news/<slug> -f case=<case number>
```

1. The page is added to the live release pointer. Within a minute it answers `410`, and the Worker cuts its title and lead out of every list, feed and the sitemap.
2. The takedown is written to `content/takedowns.json` on the `content` branch, and a content release builds the site without the page.

The case number is public. Never put a name or the reason in it. The run has its own concurrency group, so a waiting deploy or another takedown cannot cancel it, and it skips every check that could fail for another reason.

If GitHub is down, run the first step from a computer that has the R2 credentials: `node scripts/takedown.ts --env production --path /news/<slug> --case <case number>`.

**One wrong statement:** correct the brief on the `content` branch with a revision note of the class `our_bug`, and run `release-content.yml`. For a calculator page, cut the sentence with a pull request and run `deploy-edge.yml`. Both check only the sources of the text that changed, so an unrelated source cannot hold them up.

**To bring a page back:** remove it from `content/takedowns.json` on both `main` and `content`, build, and deploy with `node scripts/deploy-edge.ts --env production --content --restore /news/<slug>`. No workflow can do this.

## The signed way, for a record that nobody can change

Use it as well when the takedown is a legal order, or when somebody else may hold the deploy credentials. It needs the owner control key, and it wins over everything in the release bucket. Set up the shell and download the control bucket as in `ops/runbooks/kill-ads.md`, step 1.

1. Sign the takedown. Earlier takedowns are carried over. Add `--genesis` only for the first takedown ever.

   ```bash
   node scripts/kill-ads.ts --takedown /news/<slug> --reason "<case-id>" --state-dir ./control $KEYS
   ```

   Keep personal details out of the reason: the record is permanent.
2. Upload the record first, then its journal entry. The command prints both names.

   ```bash
   aws s3api put-object --bucket latestbreaking-control --key "<printed key>" --body "./control/<printed key>" --if-none-match "*" $R2
   aws s3api put-object --bucket latestbreaking-worm-journal --key "journal/tombstone-<n>.json" --body "./control/journal/tombstone-<n>.json" --if-none-match "*" $R2
   ```
3. Wait 60 seconds and check that `curl -sI https://latestbreaking.com/<path>` answers `410`.
4. Run the normal way too, so that the next release does not build the page.

A journal entry cannot be changed or deleted afterwards: every deploy locks the bucket. A restore from backup must replay the journal before it serves traffic (`T-63`). Otherwise the page would come back.

If the Worker cannot read or verify the signed list, and has no earlier copy, it answers `503` for every page, feed and the sitemap instead of risking a removed one. The log then shows `tombstones_unavailable`.
