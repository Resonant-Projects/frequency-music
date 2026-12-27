# Implementation Plans

Six improve-skill waves live here. Each executor: read the plan fully before
starting, honor its STOP conditions, and update your row when done. In waves 4
and 5, a DONE row with a commit passed all gates and the independent review.

- **Wave 1 (2026-07-07)** at `a30f10c`, plans 001–010. Only 008 remains active.
- **Wave 2 (2026-07-15)** at `86f0751`, plans 011–015. All DONE 2026-07-18.
- **Wave 3 (2026-11-09)** at `cf4a8174`, plans 017–024. All DONE 2026-11-10. (016 was
  used informally for a lint cleanup; the number is skipped.)
- **Wave 4 (2026-12-12)** at `0f37b7ac`, plans 025 through 036. 031 and 032 were rewritten on 2026-12-26 in a simpler form. All DONE.
- **Wave 5 (2026-12-25)**, plans 037 through 052, audited at `94b30731`. It also rewrote 028, 029 and 030 and refreshed 035. All DONE. 053 covers what the pull request reviews found afterwards.
- **Wave 6 (2026-12-26)** at `eea1feb7`, plans 054 through 057: the Weekend Pick and its cleanup.

Waves 1 to 3 are archived:
[status ledger for 1 and 2](./archive/ledger-waves-1-2.md),
[their findings not planned](./archive/ledger-not-planned-waves-1-2.md) and
[Wave 3, with findings not planned](./archive/ledger-wave-3.md). Cross-repo
plan status is in `docs/plans/README.md`.

## Standing constraints for every plan

- `vpx convex codegen|dev|deploy|run` and the `bunx convex` equivalents
  contact the LIVE self-hosted backend. No plan here requires them; executors
  never run them. Deploying a Convex change is operator-gated.
- A new Convex module with registered functions is added by hand to
  `convex/_generated/api.d.ts` and `harness/modules.ts`.
- `AUTH_BYPASS_ENABLED=true` in production is intentional (decision log
  2026-07-16). Do not file plans to disable it.
- Never commit with `--no-verify`. If the size hook blocks a file, report it.

## Wave 6 (2026-12-26): the Weekend Pick

The `weekly-brief` agent wrote a second Weekly Turn that nothing stored. Keith chose to finish it in a more useful form, and approved the [design](https://uwl7g19xsvp8.postplan.dev/v/2) on 2026-12-26 with these answers: the agent picks one experiment to make, it picks a different recipe each week, and the trial lasts three Fridays.

| Plan | Title | Priority | Effort | Risk | Depends on | Status |
|------|-------|----------|--------|------|------------|--------|
| [054](./054-store-weekend-picks.md) | Store one Weekend Pick for each Friday's Weekly Turn | P1 | M | LOW | none | DONE 2026-12-26 in `8601622d`, [#414](https://github.com/Resonant-Projects/frequency-music/pull/414), merged and deployed. Review also made a pick count as heard only after a person's session |
| [055](./055-choose-weekend-pick.md) | Let the `weekly-brief` agent choose the Weekend Pick | P1 | M | MED | 054 | DONE 2026-12-26 in `84bb9403`, [#415](https://github.com/Resonant-Projects/frequency-music/pull/415), merged; the worker runs its image. Review added that the agent may decline when no claim says enough. The first production run saved a pick in 19 seconds |
| [056](./056-show-weekend-pick.md) | Show the Weekend Pick on the Weekly Turn page | P1 | S | LOW | 054 | DONE 2026-12-26 in `8c26cffd`, [#416](https://github.com/Resonant-Projects/frequency-music/pull/416), merged and live. Review made a blank source title keep its link. `WEEKEND_PICK_ENABLED` is `true` since 2026-12-26 |
| [057](./057-remove-deepagents.md) | Remove the unused `deepagents` package and the `braces` patch | P2 | S | LOW | 055 | DONE 2026-12-27 in `b8c488b6`. The worker still needs the new image |

Release order: 054 and a backend deploy, 055 and its worker image, 056, then the setting. 057 needs one more worker image.

## Wave 5 (2026-12-25): execution order and status

These plans cover findings 2 to 15 of the 2026-12-25 audit, issue #327 and one measurement. Finding 1 is the rewritten 028. The bug and security fixes were tried in a scratch copy first: their tests failed on the original code and passed with the change. Each plan lists its own decisions, defaults and stop conditions.

All merged on 2026-12-26. The backend runs `c6b7df77`, which contains every plan of waves 4 and 5. The agent image is rolled out separately, so the worker part of 040 reaches production only with its next rollout. 047 changes the operator's `publish` script and works as soon as `publish` runs from an updated checkout.

Keith approved the wave on 2026-12-25 with these answers:

- **028**: the workflow definitions change in place.
- **039**: the Weekly Turn reports all new work of the week, also when the active campaign has theses.
- **042**: the "Export public snapshot" button goes. The plan was rewritten for that.
- **037, 042 and 048**: this repository is public, so commit each of these plan files only together with its fix.

| Plan | Title | Priority | Effort | Risk | Depends on | Status |
|------|-------|----------|--------|------|------------|--------|
| [037](./037-gate-detail-reads.md) | Require a signed-in reader for detail and Weekly Turn reads | P1 | S | LOW | none | DONE 2026-12-25 in `a7235ae3`, [#384](https://github.com/Resonant-Projects/frequency-music/pull/384), merged. The ledger test is stricter than in the plan: it also catches queries that return whole records through their validators |
| [038](./038-keep-draft-decisions.md) | Keep draft decisions intact when the queue updates | P1 | S | LOW | none | DONE 2026-12-26 in `3badf9cd`, [#391](https://github.com/Resonant-Projects/frequency-music/pull/391), merged. The three new browser tests fail on the old page |
| [039](./039-include-recent-work-in-weekly-turn.md) | Report this week's drafts in the Weekly Turn | P1 | S | LOW | none | DONE 2026-12-25 in `eb0fa68a`, [#388](https://github.com/Resonant-Projects/frequency-music/pull/388), merged. A test fails if the job stops passing its window |
| [040](./040-count-real-transcript-failures.md) | Count only real video failures against a transcript | P1 | S | LOW | none | DONE 2026-12-25 in `c54df9ed`, [#387](https://github.com/Resonant-Projects/frequency-music/pull/387), merged. The run summary also counts streams that have not started |
| [041](./041-sync-edited-claims.md) | Carry claim corrections into the claim rows | P1 | M | MED | none | DONE 2026-12-25 in `72c7014a`, [#389](https://github.com/Resonant-Projects/frequency-music/pull/389), merged. The code links old to new rows in order when their counts match, which the plan's step 2 does not show |
| [042](./042-retire-editorial-export-button.md) | Remove the "Export public snapshot" button | P2 | S | LOW | [028](./028-extract-pasted-transcripts.md) | DONE 2026-12-25 in `b5da2e1f`, updated in `7214d637`, [#386](https://github.com/Resonant-Projects/frequency-music/pull/386), merged |
| [043](./043-show-feed-poll-failures.md) | Show why a feed brings nothing | P2 | S | LOW | none | DONE 2026-12-25 in `a5b9d460`, [#390](https://github.com/Resonant-Projects/frequency-music/pull/390), merged. The line on `/ingest` was checked in a rendered page |
| [044](./044-scan-past-drafted-correspondences.md) | Offer every undrafted Correspondence to the drafter | P2 | S | LOW | none | DONE 2026-12-25 in `5d1b00a8`, [#392](https://github.com/Resonant-Projects/frequency-music/pull/392), merged. The new test fails on the old code |
| [045](./045-fix-live-update-form-bugs.md) | Stop live updates from breaking open forms | P2 | M | LOW | none | DONE 2026-12-25 in `22046458`, [#393](https://github.com/Resonant-Projects/frequency-music/pull/393), merged. All gates passed. The independent review left one P2 open on purpose, see the follow-ups |
| [046](./046-smoke-start-agent-image.md) | Start the agent worker before publishing its image | P2 | S | LOW | none | DONE 2026-12-25 in `4caef124`, [#395](https://github.com/Resonant-Projects/frequency-music/pull/395), merged. Three broken workers each failed the image build |
| [047](./047-restart-media-worker.md) | Always restart the media worker after publishing essays | P2 | S | MED | none | DONE 2026-12-25 in `dfc34b99`, [#396](https://github.com/Resonant-Projects/frequency-music/pull/396), merged. The plan lists four rare cases that can still leave the worker stopped. Watch the first real `publish` to its end |
| [048](./048-show-transcript-on-signer-card.md) | Show the transcript that a signed listening session will store | P3 | S | LOW | none | DONE 2026-12-25 in `0e2e329d`, [#397](https://github.com/Resonant-Projects/frequency-music/pull/397), merged. It passed all gates and the independent review |
| [049](./049-guard-operator-text-scripts.md) | Make operator text scripts safe and honest about failures | P2 | M | LOW | none | DONE 2026-12-25 in `7983cb0f`, [#400](https://github.com/Resonant-Projects/frequency-music/pull/400), merged. The exit-code lines have no test |
| [050](./050-skip-replaced-media-jobs.md) | Do not requeue a media job that a newer one replaced | P2 | S | LOW | none | DONE 2026-12-25 in `77e1b6fe`, [#398](https://github.com/Resonant-Projects/frequency-music/pull/398), merged. The rule covers older identical jobs too, not only newer ones |
| [051](./051-accept-trailing-off-transcripts.md) | Accept transcripts whose speaker trails off | P3 | S | LOW | [028](./028-extract-pasted-transcripts.md) | DONE 2026-12-25 in `f89f217b`, updated in `3f564288`, [#385](https://github.com/Resonant-Projects/frequency-music/pull/385), merged. Parked Sources are not released, see the plan's last section |
| [052](./052-measure-atlas-read-headroom.md) | Measure how close the home atlas is to its read limit | P1 | S | LOW | none | DONE 2026-12-25 in `640ab57c`, [#399](https://github.com/Resonant-Projects/frequency-music/pull/399), merged. The production numbers are missing until Keith runs the report's two queries |
| [053](./053-close-review-test-gaps.md) | Close the gaps that the pull request reviews found | P2 | S | LOW | none | DONE 2026-12-26 in `b1c23900` and `0b9c726b`, [#410](https://github.com/Resonant-Projects/frequency-music/pull/410), merged. A skipped Source no longer counts as extracted. Three missing tests, and the sign-in test no longer depends on the speed of the runner |

### Follow-ups without a plan

- After 045, a title that someone types and undoes by hand while a save runs still counts as unsaved. If the campaign is then renamed elsewhere, the next save restores the old title. Filed as [#394](https://github.com/Resonant-Projects/frequency-music/issues/394).
- After 037, `docs/service-identity-inventory.md` does not list `scripts/langsmith/export-outcomes.ts` and `scripts/export-eval-datasets.ts` as users of the bypass secret, and the header of `export-outcomes.ts` does not name it.
- After 029, `docs/feature-map/operations.md:17` still says that the web unit tests are not in `verify`. After 026, 030, 033 and 036, `synthesis.md:14`, `research.md:14` and `:21`, and `operations.md:14` there describe the old behavior. After 035, so do `docs/plans/2026-10-13-16-webmcp-readiness.md:83` and `.impeccable/surfaces/web-src-routes-zodiac-3d-tsx.md:37`.
- The smoke test in `publish-agent-image.yml` says `! command -v npm`. Under `sh -e` a failing `!` command does not stop the script, so that check never fails. The next check, for npm's folder, does work. The file has 34 bytes left under the size limit.
- After 031, a few rare cases still need a person. A server that stops in the middle of a publish leaves the unfinished page in Notion. Two publishes of one Turn at the same time, for example from two tabs, can make two pages, and the app records only one of them. If the page is complete but saving its id fails, the next publish makes a second page. The time limit of a request ends when Notion starts to answer, so a stalled answer is not cut off. The message about a busy Notion does not say how long to wait.
- After 053, no test checks that the batch extraction passes `retry: false`. Without that option a failed paid call could run twice.
- After 032, `docs/frequency-backend-deployment-preparation.md:36` and `docs/frequency-candidate-semantic-review.md:152` and `:422` list the `sources` indexes without the new one. They were already incomplete.
- After 049, `docs/service-identity-inventory.md` still says that `smart-fetch` takes the bypass secret from `convexClient.ts`. It then takes it only through `scripts/lib/ingest.ts`, which also reads `sources:get`. Correct both points in one edit.
- After 049, a refetch still counts a failed download as skipped, so a run in which every download fails exits 0. On first intake, `fetch-readwise-articles.ts:173` also keeps any download that is longer than Readwise's own text, even a login page; extraction then refuses it.
- After 051, pasting a transcript that ends in an ellipsis is still refused as a feed excerpt, in the form and in `provideRecoveryText`. Pasting it without the ellipsis works.

### Considered and rejected

- **Bun is unpinned**: a recorded decision (#365). Plan 046 adds the missing start test.
- **Set aside as intended or low value.** The reasons were not recorded, so check again before you rely on this list: the row limit of the operator export, visibility promotion changing a status, the signer's role at execution time, the listening study's blind panel, and research runs that fail on a recommended action.

### Audit coverage

Standard effort at `94b30731`: Convex, web, agent, scripts, CI and docs. Not audited in depth: `media/` internals, the 3D scene code, agent prompts, `scripts/recovery/` and anything that needs a live system. Nothing contacted production or a paid provider.

## Wave 4 (2026-12-12): execution order and status

These plans cover the twelve selected findings in audit order. Priority describes urgency, effort is relative, and risk describes the proposed change. On 2026-12-13, [#321](https://github.com/Resonant-Projects/frequency-music/pull/321) landed at `d673fafa`. It fixed Weekly Turn footer parsing and delivered recorded Atlas mentions.

| Plan | Title | Priority | Effort | Risk | Depends on | Status |
|------|-------|----------|--------|------|------------|--------|
| [025](./025-preserve-source-text.md) | Preserve Source text on blank intake | P1 | S | LOW | none | DONE 2026-12-14 in [#340](https://github.com/Resonant-Projects/frequency-music/pull/340). All 35 new tests and `vp run verify` passed. A local Scout run preserved all 1,831 characters on blank resubmission and removed the indexed Passage on reset. |
| [026](./026-normalize-generated-recipes.md) | Return the same recipe protocol that was saved | P1 | S | LOW | none | DONE 2026-12-26 in `8c76a840`, [#401](https://github.com/Resonant-Projects/frequency-music/pull/401), merged |
| [027](./027-preserve-weekly-turn-markdown.md) | Preserve authored Markdown in Weekly Turns | P1 | S | LOW | none | DONE 2026-12-26 in `3a31844f`, [#402](https://github.com/Resonant-Projects/frequency-music/pull/402), merged |
| [028](./028-extract-pasted-transcripts.md) | Let queued extraction run without a signed-in caller | P1 | S | MED | none | DONE 2026-12-25 in `d8cac0b8`, updated with `main` in `c16c713c`, [#382](https://github.com/Resonant-Projects/frequency-music/pull/382), merged. The three extraction tests fail on the old code |
| [029](./029-run-web-unit-tests.md) | Run web unit tests in the local gate | P1 | S | LOW | none | DONE 2026-12-25 in `9e7d823a`, [#383](https://github.com/Resonant-Projects/frequency-music/pull/383), merged. `verify` now runs the 49 web unit tests |
| [030](./030-retry-atlas-connections.md) | Make Atlas Retry ask again | P2 | S | LOW | none | DONE 2026-12-26 in `22fee25a`, [#405](https://github.com/Resonant-Projects/frequency-music/pull/405), merged. Rewritten for Solid 2 |
| [031](./031-publish-complete-weekly-turns.md) | Publish complete Weekly Turns to Notion | P1 | M | MED | [027](./027-preserve-weekly-turn-markdown.md) | DONE 2026-12-26 in `34c1ba3e` and `a6f51d85`, [#412](https://github.com/Resonant-Projects/frequency-music/pull/412), merged. Not yet tried against the real Notion |
| [032](./032-select-private-inbox-first.md) | Select private, blocked Sources before limiting the inbox | P2 | S | LOW | none | DONE 2026-12-26 in `13279f9d`, [#409](https://github.com/Resonant-Projects/frequency-music/pull/409), merged. The new index is built |
| [033](./033-protect-full-arxiv-text.md) | Keep RSS abstracts from replacing full arXiv text | P2 | M | MED | [025](./025-preserve-source-text.md) | DONE 2026-12-26 in `6200c462`, updated in `09160b99`, [#406](https://github.com/Resonant-Projects/frequency-music/pull/406), merged. No n8n workflow posts to this endpoint |
| [034](./034-show-recorded-atlas-mentions.md) | Show recorded Source mentions in the atlas | P2 | M | MED | none | DONE 2026-12-13 |
| [035](./035-project-search-titles.md) | Use title projections for global search | P3 | M | MED | none | DONE 2026-12-26 in `1bef29aa`, [#408](https://github.com/Resonant-Projects/frequency-music/pull/408), merged |
| [036](./036-restore-deferred-docket-audio.md) | Restore private docket playback after deferral | P3 | M | MED | none | DONE 2026-12-26 in `b24d763e`, [#404](https://github.com/Resonant-Projects/frequency-music/pull/404), merged |

Use `TODO`, `IN PROGRESS`, `DONE`, `BLOCKED` or `REJECTED`. Include a reason for blocked or rejected work. Record the date and validation evidence on completion. Each plan includes its own commands, examples, file limits and stop conditions.

### Decisions on the last two plans

Keith approved the simple forms on 2026-12-26.

- **031** sends a Weekly Turn in several requests. If a request fails, the unfinished page goes to Notion's trash and the person presses Publish again. No recovery state is stored. Issues #315, #331 and #332 described the older design and are closed.
- **032** adds one index and merges the rows as it reads them. It stores no rank and needs no data migration.

### Scope decisions

- The transcript item and web unit test gap below are now 028 and 029. Plan 026 addresses a concrete response mismatch outside plan 021. It preserves workflow retries rather than changing recovery policy.
- Reject using text length as an RSS quality signal. The same payload field can carry a full article or a summary. Reject increasing the inbox sample multiplier because any fixed cutoff can hide the first eligible private row.
- A shared sector does not establish a relationship. Only recorded mentions supply new links. A deferred card must remain silent while deferred. Plan 036 addresses playback after expiry only.
- The optional atlas detail views, long-input evaluation data and quiet-week editorial format were not selected. They are not dependencies of these plans.

### Audit coverage

The audit covered the root Convex code, web app, worker and media paths, tests, CI, configuration and project decisions at `0f37b7ac`. The original audit used static inspection. The December 13 recheck ran the Weekly Turn and Atlas suites and reproduced the Notion losses offline. Plans 027, 031 and 034 record those results. The audit did not include a browser journey, paid call, live deployment, production data audit or latency benchmark. Search estimates count potential reads, not measured response times.

## Wave 1 item still open

| Plan | Title | Priority | Effort | Depends on | Status |
|------|-------|----------|--------|------------|--------|
| 008 | Run first eval baseline sweep (operational) | P2 | S–M | Golden datasets ratified; needs live API keys | STAGE 1 DONE 2026-10-17: extraction and hypothesis are baselined. Stage 2 (weekly briefs) stays BLOCKED: STOP 4 applies, at 2 rows and 0 production theses, and stage 2 has no approval. Full status text and evidence links: [archived ledger](./archive/ledger-waves-1-2.md) |
