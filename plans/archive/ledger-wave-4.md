# Improve-skill ledger: Wave 4 (execution order, status and decisions)

Moved from `plans/README.md` on 2027-01-01 so the index stays under the
20,000-byte commit limit. Only link targets changed. Current index:
[`../README.md`](../README.md).

## Wave 4 (2026-12-12): execution order and status

These plans cover the twelve selected findings in audit order. Priority describes urgency, effort is relative, and risk describes the proposed change. On 2026-12-13, [#321](https://github.com/Resonant-Projects/frequency-music/pull/321) landed at `d673fafa`. It fixed Weekly Turn footer parsing and delivered recorded Atlas mentions.

| Plan | Title | Priority | Effort | Risk | Depends on | Status |
|------|-------|----------|--------|------|------------|--------|
| [025](../025-preserve-source-text.md) | Preserve Source text on blank intake | P1 | S | LOW | none | DONE 2026-12-14 in [#340](https://github.com/Resonant-Projects/frequency-music/pull/340). All 35 new tests and `vp run verify` passed. A local Scout run preserved all 1,831 characters on blank resubmission and removed the indexed Passage on reset. |
| [026](../026-normalize-generated-recipes.md) | Return the same recipe protocol that was saved | P1 | S | LOW | none | DONE 2026-12-26 in `8c76a840`, [#401](https://github.com/Resonant-Projects/frequency-music/pull/401), merged |
| [027](../027-preserve-weekly-turn-markdown.md) | Preserve authored Markdown in Weekly Turns | P1 | S | LOW | none | DONE 2026-12-26 in `3a31844f`, [#402](https://github.com/Resonant-Projects/frequency-music/pull/402), merged |
| [028](../028-extract-pasted-transcripts.md) | Let queued extraction run without a signed-in caller | P1 | S | MED | none | DONE 2026-12-25 in `d8cac0b8`, updated with `main` in `c16c713c`, [#382](https://github.com/Resonant-Projects/frequency-music/pull/382), merged. The three extraction tests fail on the old code |
| [029](../029-run-web-unit-tests.md) | Run web unit tests in the local gate | P1 | S | LOW | none | DONE 2026-12-25 in `9e7d823a`, [#383](https://github.com/Resonant-Projects/frequency-music/pull/383), merged. `verify` now runs the 49 web unit tests |
| [030](../030-retry-atlas-connections.md) | Make Atlas Retry ask again | P2 | S | LOW | none | DONE 2026-12-26 in `22fee25a`, [#405](https://github.com/Resonant-Projects/frequency-music/pull/405), merged. Rewritten for Solid 2 |
| [031](../031-publish-complete-weekly-turns.md) | Publish complete Weekly Turns to Notion | P1 | M | MED | [027](../027-preserve-weekly-turn-markdown.md) | DONE 2026-12-26 in `34c1ba3e` and `a6f51d85`, [#412](https://github.com/Resonant-Projects/frequency-music/pull/412), merged. Not yet tried against the real Notion |
| [032](../032-select-private-inbox-first.md) | Select private, blocked Sources before limiting the inbox | P2 | S | LOW | none | DONE 2026-12-26 in `13279f9d`, [#409](https://github.com/Resonant-Projects/frequency-music/pull/409), merged. The new index is built |
| [033](../033-protect-full-arxiv-text.md) | Keep RSS abstracts from replacing full arXiv text | P2 | M | MED | [025](../025-preserve-source-text.md) | DONE 2026-12-26 in `6200c462`, updated in `09160b99`, [#406](https://github.com/Resonant-Projects/frequency-music/pull/406), merged. No n8n workflow posts to this endpoint |
| [034](../034-show-recorded-atlas-mentions.md) | Show recorded Source mentions in the atlas | P2 | M | MED | none | DONE 2026-12-13 |
| [035](../035-project-search-titles.md) | Use title projections for global search | P3 | M | MED | none | DONE 2026-12-26 in `1bef29aa`, [#408](https://github.com/Resonant-Projects/frequency-music/pull/408), merged |
| [036](../036-restore-deferred-docket-audio.md) | Restore private docket playback after deferral | P3 | M | MED | none | DONE 2026-12-26 in `b24d763e`, [#404](https://github.com/Resonant-Projects/frequency-music/pull/404), merged |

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
