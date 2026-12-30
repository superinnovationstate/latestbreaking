# Runbook: The newsroom (`SPEC_AMENDMENT_2026-12-24-NEWSROOM`)

**Owner:** `owner`. The daily report is the GitHub issue `newsroom-status`. A comment on it means that something new needs a person.

## Switches without a deploy (Owner Law 4)

| Switch | Values | Effect |
|---|---|---|
| `cadence` | `10`, `25`, `45`, `60`, `paused` | Minutes between two runs. `10` holds until the first change. `paused` stops new runs and publishes nothing, and keeps the mode for later. |
| `mode` | `off`, `shadow` (draft), `live` (direct) | The same modes as `NEWSROOM_MODE` below. **The stricter of the two holds**, so `live` needs both. |

```bash
gh workflow run newsroom-control.yml -f cadence=paused          # or in the browser: Actions, Newsroom Switches, Run workflow
gh workflow run newsroom-control.yml -f cadence=25 -f mode=shadow
gh workflow run newsroom-control.yml                            # only shows what is in force
```

- **When it holds:** at the next tick of the clock, within 5 minutes. A run that is already going stops before it records a brief, and its events wait for the first run after the pause. A brief that has already left for `release-content.yml` still goes live: cancel that run, or take the page down.
- **Whom it obeys:** the owner's account alone. With the bucket's key in the environment, `node scripts/newsroom.ts control --cadence paused` does the same from a computer.
- **What it is:** each change is a new object `control/{number}.json` in the bucket `latestbreaking-newsroom`. The newest holds and none is overwritten. If the newest cannot be read, nothing runs until you set both switches again.
- **Not affected:** takedowns, the kill switch, the source check and code releases. The backup clock of GitHub starts only two runs an hour, whatever the cadence.

## Limits (repository variables)

| Variable | Values | Effect |
|---|---|---|
| `NEWSROOM_MODE` | `off`, `shadow`, `live` | `off` stops the newsroom. `shadow` does everything except publish. `live` publishes templates that have earned it. Unset or misspelled means `shadow`. |
| `LANE_B` | `on` | Lets a model write briefs about rules and laws, at up to $3 a day. Unset means that no model is ever called. |

To stop at once: pause it as above. If that workflow itself fails, `gh variable set NEWSROOM_MODE --body off` stops every run that has not begun, and any going run from publishing if it has not read the variable yet. Pages that are live stay live.

## What the report can ask for

| Line | What to do |
|---|---|
| No run in the last 2 hours | Look at the runs of `newsroom-sense.yml`. If there are none, check that the workflow is enabled, and look at the cron runs of `latestbreaking-newsroom-clock` in Cloudflare. An expired dispatch token stops only the first clock. |
| Missed: `bls:cpi:2026-11` | The agency may have moved the date, or its feed may be down. Read the agency's page. The next run picks the release up by itself once the feed shows it. |
| Resting after three failures | The source refuses us or is down. It gets one try every six hours. If its page has a new form, its adapter needs a change (`packages/newsroom/src/adapters/`). |
| An agency announced a figure for a page | Update the calculator's data and evidence with a normal pull request. |
| The checking model missed a planted error | Keep Lane B in shadow. Run `node scripts/evaluate-verifier.ts --model`, and read which kind it misses. |

## Going live, in this order

1. **Reachability, the first 7 days in shadow.** GitHub's runners have other addresses than your computer, and some agencies may refuse them. The report lists every source that fails. A source that never works from there needs another way in, or `mode: "off"` in the registry.
2. **Lane A.** Each template needs 3 clean releases in shadow, which takes about three months for monthly ones. Then set `NEWSROOM_MODE` to `live`. The switch `mode` allows that unless you have set it lower. A template that has not earned it stays in shadow by itself.
3. **Read what shadow wrote.** The briefs are in the private bucket under `briefs/`. If one is wrong, record it, and the count starts again:

   ```bash
   node scripts/newsroom.ts reject --event bls:cpi:2026-12 --track bls-cpi@1 --reason "wrong month in the lead"
   ```

   A brief that is already live is corrected on the `content` branch with a dated note of the class `our_bug`.
4. **Lane B.** Set `ANTHROPIC_API_KEY`, `NEWSROOM_SEAL_KEY` and a monthly limit on the API workspace. Run `node scripts/evaluate-verifier.ts --model`: it has to catch every false number and direction, and 95% of the rest. Then set `LANE_B` to `on`. It needs 60 clean shadow runs, so read them as they come.

If search traffic to `/tools/` falls after Lane B goes live, switch `LANE_B` off first.
