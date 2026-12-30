# SPEC AMENDMENT: 2026-12-24, NEWSROOM (automated ad-free briefs, evidence for every surface, atomic releases)

**Status:** Binding. The owner approved every change below on 24 December 2026.
**Applies to:** the documents named in `SPEC_AMENDMENT_2026-12-23.md`, that amendment, and `SPEC_AMENDMENT_2026-12-24.md`.
**Precedence:** R3.0's ad rule > this amendment > `SPEC_AMENDMENT_2026-12-24.md` > `SPEC_AMENDMENT_2026-12-23.md` > `SPEC_AMENDMENT_2026-12-20.md` > earlier text.
**Unchanged:** R3.0, B3's launch without ads, and human approval of every change to code, gates, workflows and trust files.

## What changes

| Rule | Before | Now |
|---|---|---|
| B6 | No more briefs. | Two lanes. **Lane A** turns scheduled releases into briefs with fixed templates and typed facts, and no model: CPI, jobs, personal income and PCE, the first GDP estimate, and FOMC decisions. The Social Security increase and the yearly limits have no template yet. They wait for a person, who updates the page that states them. **Lane B** has a model write from a closed fact pack, for rules and laws, with at most 1 brief a day and 3 a week. |
| R3.1, R3.8 | A dispatch is never published directly. | An **ad-free** brief that passes the nine checks in D2 may be published directly. An automated brief never carries ads. |
| R3.6 | Rate decisions are signed by a person, forever. | A template without a model may state the target range, the change, the vote and the date, on a page without ads. It says nothing about reasons or what comes next. |
| AGT-04 | A person approves every deploy. | Unchanged for code. The content lane (D4) is exempt: it builds with code that a person approved, copies JSON only, never runs anything from it, checks staging, and then switches one pointer. |
| T-61, R3.13 | No links between calculators and news. | Suspended while no key registry exists, because then no page can carry ads and Step 0 is not running. The moment a registry is loaded, the compiler leaves the links out and the gate refuses any. Both states are tested. |
| A6 | 1 MB and 5 seconds for every fetch. | Limits for each source (`packages/newsroom/src/registry.ts`), still enforced by `safeFetchOfficial`: a pinned public address, an exact host list for every redirect, no redirect for a POST. gzip is allowed for `www.ecfr.gov` alone, which serves nothing else, with the same cap on what comes out. |
| CODEOWNERS | All of `/content/`. | `/content/signatures/`, `/content/attributions.json`, and the evidence ledger. Briefs and takedowns are data that strict readers check. |

## D1. Every text a reader sees has evidence

- A brief is JSON (`content/briefs/`), read by a strict parser that refuses unknown fields. Each title, description, lead, sentence, heading, caption and cell is a **claim** with a basis: quoted passages, typed facts, a definition, or a label. A surface without a basis cannot be written down.
- A figure is never typed. It is a **fact** with a value, unit, period, basis and edition, and a change word ("rose", "fell") comes from the sign of the fact.
- The ledger for calculators (`content/evidence.json`) covers the same surfaces.
- A page keeps its address for good. The old addresses `/news/release-0N-…` redirect to the new ones.

## D2. Decisions and checks

- **Order:** scheduled releases, then six gates (source, lasting text, topic, excluded class, freshness, new key), then pages that already state the figure, then a score. 65 or more is a new brief, 45 to 64 waits, less is dropped. Each drop has a named reason.
- **The nine checks:** (1) every surface has evidence; (2) no figure or magnitude word from a model; (3) every figure matches its fact; (4) direction, limits, negation and certainty match; (5) passages are whole sentences of the document; (6) a second official surface confirms the headline figure; (7) copying and craft limits; (8) a different model finds support, and can only take away; (9) planted errors are caught, or the whole run is void.
- **Shadow first:** a template goes live after 3 clean releases in shadow at its present version, and Lane B after 60. Replays of old releases do not count. An error sends it back.
- `NEWSROOM_MODE` is `off`, `shadow` or `live`. Anything else means `shadow`.

## D3. Lane B

- The writing model has no tools. Requests have a fixed set of fields, and one address. Its answer has room for words, fact IDs and passage IDs only. Addresses, headings, links, sources and topics come from code (T-37).
- Caps: $0.75 for an event and $3 for a day, reserved before each call and never paid back. At most 12 unfinished drafts (T-51).
- `newsroom/models.lock.json` pins the models, prices and prompts. A change starts Lane B in shadow again.
- **Limit:** nobody labels these briefs, so their true error rate is unknown. `scripts/evaluate-verifier.ts` measures how many of 200 planted errors are caught. The rules alone catch every false number and date and no changed subject, so the second model carries that part. Run it with `--model` before Lane B leaves shadow.

## D4. Releases

- Every file of a release sits under `releases/{id}/` in R2. `current.json` names the live one, and one conditional write switches it. A deploy that stops halfway leaves the old release live. A rollback moves the pointer back, uploads nothing, and never brings back a page that was taken down.
- Pages, scripts, feeds and the sitemap all come from the release that the pointer names. There are no Workers Static Assets any more (replaces the delivery part of A2).
- **Content lane** (`release-content.yml`): builds with the code of the live release and the JSON of the `content` branch, checks the changed briefs against their sources, stages, checks, and promotes. If the live check fails, it undoes itself.
- **Takedown** (`takedown.yml`): adds the page to the pointer. The Worker then answers `410` and cuts the page out of lists, feeds and the sitemap at once. Each takedown has its own concurrency group.
- A page leaves the site only by a takedown. A build that lacks a live page, or that is older than the last switch, is refused.
- A release checks the sources of the text it changes. The daily check still covers everything and opens an issue, but it no longer holds up an unrelated release.

## D5. The pipeline and its walls

- Two clocks start each ten-minute slot: a Cloudflare cron (`edge/clock`) and GitHub's schedule. A create-only write decides which run does the work.
- Untrusted text is read only in a container without network, secrets or a writable disk. No job holds two of these: the private bucket, the model key, the right to write to the repository. Drafts pass between jobs sealed, because artifacts of a public repository are public.
- Every step is a create-only object, so a run that stops is finished by the next one. Three failed tries end an event, and a hold ends after 72 hours.
- The `newsroom-status` issue shows counts and source names each day, and on Mondays the scheduled releases that were missed or seen late.
- A revision by an agency adds a dated note to the brief and keeps the first figure (R3.5). `/corrections` is built from those notes.

## D6. Governance

- The public repository holds only what the site needs. Plans, audits and model debates stay on the owner's disk, listed in `.gitignore`. Stage 0 refuses a public tree that holds one of them or a path of a personal computer.
- Every GitHub environment accepts `main` only. The weekly drift check compares that with `ops/branch-protection.json`.
- Tests and mutants use fixtures, never a live brief or a fixed number of pages, so a new month never needs a change to a gate.

**Tested where:** T-04, T-20, T-32, T-37, T-51, T-61, and the `newsroom-*`, `lane-b`, `releases*`, `content-lane` and `briefs` suites. **Not tested:** nothing here has run against a real Cloudflare account, GitHub's runners or a real model.
