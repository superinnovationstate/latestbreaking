# Runbook: Launch the ad-free site

Everything here is configuration. The code, tests and workflows are in the repository. No signing key, AdSense account or reviewer is needed (`SPEC_AMENDMENT_2026-12-23.md` B3, B8).

**Tested so far:** the deploy tools run against stand-ins that follow the documented APIs of Cloudflare, R2 and GitHub (`tests/unit/deploy-edge.spec.ts`, `releases-r2.spec.ts`, `content-lane.spec.ts`). Nothing has run against a real account, so deploy staging first, and roll it back once.

## 1. GitHub

The repository is public. Plans, audits and debates stay on your disk: `.gitignore` names them, and Stage 0 refuses a public tree that holds one.

```bash
OWNER=<github-user>; REPO=$OWNER/latestbreaking
sed -i "s/@LB-HUMAN-OWNER/@$OWNER/g" CODEOWNERS
node scripts/verify-stage0.mjs                            # the line "public-tree" has to say PASS
git add -A && git status --short                          # read the list once: no plan, audit or p.html
git commit -m "Initial commit"
gh repo create "$REPO" --public --source . --push         # attestations are free on public repositories
GH_TOKEN=$(gh auth token) REPO=$REPO node scripts/check-branch-protection.ts --apply
gh secret set GOVERNANCE_AUDIT_READ_TOKEN --env governance-audit   # fine-grained token: Administration, read-only
```

`--apply` protects `main` and creates every environment in `ops/branch-protection.json`, each limited to `main`. Without that limit, a workflow on any other branch could read the environment's secrets. GitHub sets no reviewer this way. Add yourself to `production` under Settings, Environments, and then run the same command without `--apply`. It has to report no difference, and the weekly drift check repeats it.

**Pull requests by a second account.** `main` needs one approval from a code owner, and GitHub does not let you approve your own pull request. Create a free machine account, for example `<github-user>-bot`, and invite it with the role *Write*. Agents and tools push branches and open pull requests as that account, and you approve and merge. Never list it in `CODEOWNERS`, and give it no environment secret.

```bash
gh auth login                  # once, as the bot account
git switch -c <topic> && git push -u origin <topic> && gh pr create --fill
gh auth switch                 # back to your own account, to review and merge
```

## 2. Cloudflare

1. Add the domain `latestbreaking.com`, and turn on Workers Paid and R2.
2. Turn off everything that changes pages on their way (`EDGE-03`): Email Obfuscation, Rocket Loader, Automatic HTTPS Rewrites, Polish, Mirage, Speed Brain, Web Analytics auto-injection, and under Bots the JavaScript detections and AI Labyrinth. The production deploy checks every one of them and stops if one is on.
3. Turn on Workers Analytics Engine (Workers & Pages, Analytics Engine), which counts the pageviews.
4. Create the buckets `latestbreaking-site-staging`, `latestbreaking-site` and `latestbreaking-newsroom`.
5. Create the API tokens with the scopes in `ops/secrets.yaml`: three Cloudflare API tokens, and one R2 token (Object Read & Write) for each of the three buckets.

```bash
gh variable set CLOUDFLARE_ACCOUNT_ID --body <account id>
gh variable set CLOUDFLARE_ZONE_ID --body <zone id>
gh variable set INDEXNOW_API_KEY --body "$(node -p 'crypto.randomUUID()')"
gh variable set NEWSROOM_MODE --body shadow
for e in staging production; do gh secret set CLOUDFLARE_DEPLOY_API_TOKEN --env "$e"; done
for e in staging production content-production; do                      # staging: its own token. The other two share one
  gh secret set SITE_R2_ACCESS_KEY_ID --env "$e"; gh secret set SITE_R2_SECRET_ACCESS_KEY --env "$e"
done
gh secret set NEWSROOM_R2_ACCESS_KEY_ID --env newsroom; gh secret set NEWSROOM_R2_SECRET_ACCESS_KEY --env newsroom
gh secret set NEWSROOM_DISPATCH_TOKEN --env production                  # fine-grained token, this repository, Actions: write only
gh secret set CLOUDFLARE_ZONE_AUDIT_TOKEN --env production
gh secret set CLOUDFLARE_ANALYTICS_READ_TOKEN --env step0-telemetry
gh variable set LIVE_ORIGIN --env staging --body https://staging.latestbreaking.com
gh variable set LIVE_ORIGIN --env production --body https://latestbreaking.com
```

Do not set `ADSENSE_PUBLISHER_ID`, and do not set `LANE_B` yet (`ops/runbooks/newsroom.md`).

## 3. Deploy

```bash
node scripts/deploy-edge.ts --env staging --dry-run      # after pnpm run build:site and build:worker
gh workflow run deploy-edge.yml -f target_env=staging
# Merge any small change of a page, and deploy staging again, so that there is a release to go back to.
gh workflow run rollback.yml -f target_env=staging       # the rehearsal
gh workflow run deploy-edge.yml -f target_env=production
gh variable set LIVE_ORIGIN --body https://latestbreaking.com   # starts the 6-hour live check and the weekly pageview totals
```

The workflow runs every check, compares the text with the official sources, uploads the release beside the old one, switches to it, and then reads every live page and file and compares them with the build. If that fails, it goes back by itself. The first release has nothing to go back to.

A release is named after its contents, so a second deploy of the same pages makes no new one.

## 4. After launch

- Point `editorial@latestbreaking.com` and `legal@latestbreaking.com` at a mailbox before the production deploy, because the contact page lists them.
- Submit `https://latestbreaking.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
- Rehearse a takedown on staging: `node scripts/takedown.ts --env staging --path /news/<slug> --case drill-1`.
- The `newsroom-status` issue appears the next day. `ops/runbooks/newsroom.md` says what each line means, and how the newsroom goes live.
- When `source-watch` fails, its GitHub issue names the page and what changed. Correct the data or text, update `content/evidence.json`, run `node scripts/update-page-dates.ts`, and deploy.
- When the live check fails, its issue names the page or file. Follow `ops/runbooks/t53-mismatch.md`.
- If the check says that the BLS API refused the request, register for a free key at `https://data.bls.gov/registrationEngine/` and run `gh secret set BLS_API_KEY`. GitHub's runners share their addresses, so others can use up the daily limit.
- The "Weekly pageviews" issue gets one comment every Monday. After 90 days, compare the US total with B3's limit of 4,000.
- GitHub may turn off scheduled workflows after 60 days without repository activity, and it sends an email first. `gh workflow enable source-watch.yml` turns one back on.

## 5. Before Step 0 only

None of this is part of the ad-free launch. Once the variable `ADSENSE_PUBLISHER_ID` is set, every production deploy checks points 2 to 4 and stops if one is missing. `scripts/deploy-edge.ts` still refuses pages with ads until B3 is lifted.

1. **Change `/privacy` first.** It says that pageview counts are kept for three months, and the archive keeps the log for 180 days.
2. **Pageview archive.** Create an R2 token (Object Read & Write) for `latestbreaking-worm-journal` alone, and a Cloudflare token with *Logs Write* and *Workers R2 Storage Write*. Run this once, from your own computer:

   ```bash
   export CLOUDFLARE_ACCOUNT_ID=<id> CLOUDFLARE_LOGPUSH_API_TOKEN=<token> LOGPUSH_R2_ACCESS_KEY_ID=<id> LOGPUSH_R2_SECRET_ACCESS_KEY=<secret>
   node scripts/pageview-archive.ts --apply      # locks the bucket, makes the one job, and checks both
   node scripts/pageview-archive.ts              # checks only
   ```

   Give CI a second token that only reads: `gh secret set CLOUDFLARE_LOGPUSH_API_TOKEN --env production`.
3. **Google's crawlers.** Turn Bot Fight Mode off, because no rule can skip it. Add a custom WAF rule before every rule that blocks: expression `ip.src.asnum eq 15169`, action *Skip*, with all remaining custom rules, all managed rules and, if the zone has it, Super Bot Fight Mode.
4. **Edge manifest.** Put the public key into `trust/edge_pubkeys.json` (`release_manifest_pubkeys`), and deploy it. Then set `RELEASE_MANIFEST_ED25519_PRIVATE_KEY`, `CONTROL_R2_ACCESS_KEY_ID` and `CONTROL_R2_SECRET_ACCESS_KEY` in the environment `production`. From then on the Worker serves a calculator only if one of the four newest manifests lists its frame.

## 6. The calculator library on npm

`node scripts/build-federal-math.ts` makes the package in `build/us-federal-math`. Look at it with `npm pack --dry-run ./build/us-federal-math`, and publish it with `npm publish ./build/us-federal-math`. The folder `packages/federal-math` is private on purpose: it holds TypeScript, which Node does not run from `node_modules`.
