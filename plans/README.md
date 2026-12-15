# Implementation Plans

Four improve-skill waves live here. Each executor: read the plan fully before
starting, honor its STOP conditions, and update your row when done.

- **Wave 1 (2026-07-07)** at `a30f10c`, plans 001–010. Only 008 remains active.
- **Wave 2 (2026-07-15)** at `86f0751`, plans 011–015. All DONE 2026-07-18.
- **Wave 3 (2026-11-09)** at `cf4a8174`, plans 017–024. All DONE 2026-11-10. (016 was
  used informally for a lint cleanup; the number is skipped.)
- **Wave 4 (2026-12-12)** at `0f37b7ac`, plans 025 through 036. Nine plans remain TODO. Plan 027 is in progress. Plans 025 and 034 are done.

Waves 1 and 2 are archived verbatim:
[status ledger](./archive/ledger-waves-1-2.md) and
[findings not planned](./archive/ledger-not-planned-waves-1-2.md). Cross-repo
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

## Wave 4 (2026-12-12): execution order and status

These plans cover the twelve selected findings in audit order. Priority describes urgency, effort is relative, and risk describes the proposed change. On 2026-12-13, [#321](https://github.com/Resonant-Projects/frequency-music/pull/321) landed at `d673fafa`. It fixed Weekly Turn footer parsing and delivered recorded Atlas mentions. Plan 027 still covers lost examples during Notion export.

| Plan | Title | Priority | Effort | Risk | Depends on | Status |
|------|-------|----------|--------|------|------------|--------|
| [025](./025-preserve-source-text.md) | Preserve Source text on blank intake | P1 | S | LOW | none | DONE 2026-12-14 in [#340](https://github.com/Resonant-Projects/frequency-music/pull/340). All 33 new tests and `vp run verify` passed. A local Scout run preserved all 1,831 characters on blank resubmission and removed the indexed Passage on reset. |
| [026](./026-normalize-generated-recipes.md) | Return the same recipe protocol that was saved | P1 | S | LOW | none | TODO |
| [027](./027-preserve-weekly-turn-markdown.md) | Preserve authored Markdown in Weekly Turns | P1 | S | LOW | none | IN PROGRESS |
| [028](./028-extract-pasted-transcripts.md) | Run immediate extraction for pasted transcripts | P1 | M | MED | none | TODO |
| [029](./029-run-web-unit-tests.md) | Run web unit tests locally and in CI | P1 | S | LOW | none | TODO |
| [030](./030-retry-atlas-connections.md) | Make Atlas Retry restart the active subscription | P2 | S | LOW | [029](./029-run-web-unit-tests.md) | TODO |
| [031](./031-publish-complete-weekly-turns.md) | Publish complete Weekly Turns to Notion | P2 | M | MED | [027](./027-preserve-weekly-turn-markdown.md) | TODO |
| [032](./032-select-private-inbox-first.md) | Select private, blocked Sources before limiting the inbox | P2 | L | MED | none | TODO |
| [033](./033-protect-full-arxiv-text.md) | Keep RSS abstracts from replacing full arXiv text | P2 | M | MED | [025](./025-preserve-source-text.md) | TODO |
| [034](./034-show-recorded-atlas-mentions.md) | Show recorded Source mentions in the atlas | P2 | M | MED | none | DONE 2026-12-13 |
| [035](./035-project-search-titles.md) | Use title projections for global search | P3 | M | MED | [029](./029-run-web-unit-tests.md) | TODO |
| [036](./036-restore-deferred-docket-audio.md) | Restore private docket playback after deferral | P3 | M | MED | none | TODO |

Use `TODO`, `IN PROGRESS`, `DONE`, `BLOCKED` or `REJECTED`. Include a reason for blocked or rejected work. Record the date and validation evidence on completion. Each plan includes its own commands, examples, file limits and stop conditions.

### Recommended order

1. **025 through 029.** Preserve Source text, fix the recipe response, finish the export work in 027, handle pasted transcripts and run web unit tests in verification. These have no prerequisites within this wave.
2. **030 through 033.** Restore atlas retries, publish complete Turns, fix queue selection and protect arXiv content. Check the prerequisites in the table before starting each plan.
3. **035 and 036.** Reduce search work and recover private playback. Docket recovery is independent and can move earlier.

### Dependency graph and shared files

- **025 before 033.** Both change external intake. Work on the extracted helper after blank normalization lands. Explicit full-text and summary delivery must share the same hash and indexing decision.
- **027 before 031.** Preserve fenced examples in the converter before changing delivery. Plan 027 moves conversion into `convex/weeklyNotion.ts` and refuses oversized requests before publication. Plan 031 delivers and verifies every block in bounded requests.
- **029 before 030 and 035.** Run the web regression files in CI before changing subscriptions or search.
- **034 is complete.** Keep the live mention checks in `web/src/routes/zodiac-3d.tsx` independent of inspector retries in 030. Plan 035 preserves the selected item’s sector and keeps existing search reads in developer bypass mode.
- **028** keeps authorization at the public starter and uses an internal action for scheduled work. **031** requires approval of single-writer recovery before changing delivery code. **032** starts with a read-budget test. Its proposed Source rank needs approval for the shared Source projection, writer changes, migration and oversized pages before implementation. **035** introduces registered queries. Coordinate backend readiness with the operator before releasing dependent web changes. None of these plans authorizes deployment, live tests, historical repair or paid work.

### Scope decisions

- The transcript item and web unit test gap below are now 028 and 029. Plan 026 addresses a concrete response mismatch outside plan 021. It preserves workflow retries rather than changing recovery policy.
- Reject using text length as an RSS quality signal. The same payload field can carry a full article or a summary. Reject increasing the inbox sample multiplier because any fixed cutoff can hide the first eligible private row.
- A shared sector does not establish a relationship. Only recorded mentions supply new links. A deferred card must remain silent while deferred. Plan 036 addresses playback after expiry only.
- The optional atlas detail views, long-input evaluation data and quiet-week editorial format were not selected. They are not dependencies of these plans.

### Audit coverage

The audit covered the root Convex code, web app, worker and media paths, tests, CI, configuration and project decisions at `0f37b7ac`. The original audit used static inspection. The December 13 recheck ran the Weekly Turn and Atlas suites and reproduced the Notion losses offline. Plans 027, 031 and 034 record those results. The remaining instructions describe future work. The audit did not include a browser journey, paid call, live deployment, production data audit or latency benchmark. Search estimates count potential reads, not measured response times.

## Wave 3 (2026-11-09): execution order and status

Maintainer decisions recorded 2026-11-09 (Keith): the size hook becomes a
ratchet; reads require a signed-in user or the service secret; writes,
deletes and paid inference require the `admin` or `collaborator` role.

Plan review answered 2026-11-10 (Keith), all four kept as written: the
operator grants the first writer role with `users:setRole` (018); tier 1 of
login-required reads is Sources, inbox and listening (020); hypothesis
generation uses `retry: false` plus a known-fields projection (021); a
rejected draft rests its Correspondence for 28 days (024). The plans are
approved for execution as they stand.

| Plan | Title | Priority | Effort | Depends on | Status |
|------|-------|----------|--------|------------|--------|
| 017 | [Size hook becomes a ratchet](./017-size-hook-ratchet.md) | P1 | S–M | — | DONE 2026-11-10 |
| 018 | [Role-gated writes](./018-role-gated-writes.md) | P1 | M | — | DONE 2026-11-10; deploy needs the operator's users row confirmed first |
| 019 | [Creator identity and safe URL resubmit](./019-creator-identity-and-safe-resubmit.md) | P1 | S–M | 017, 018 | DONE 2026-11-10 |
| 020 | [Login-required reads, tier 1](./020-login-required-reads.md) | P1 | M | 017, 018, 019 | DONE 2026-11-10; 81 keys left in `UNGATED_PUBLIC_QUERIES`; deploys together with 018 |
| 021 | [Hypothesis generation retry safety](./021-hypothesis-generation-retry-safety.md) | P2 | S | — | DONE 2026-11-10 |
| 022 | [CI workflow hardening](./022-ci-workflow-hardening.md) | P2 | S | 017 (step 5 only) | DONE 2026-11-10; the root job now also installs `agent/` deps, which root `tsc` resolves through harness imports |
| 023 | [Listening UI fixes](./023-listening-ui-fixes.md) | P2 | S | 017; 018 (step 4 only) | DONE 2026-11-10; the visibility control stays read-only until 018's `users:viewer` is deployed |
| 024 | [Agent target rotation](./024-agent-target-rotation.md) | P2 | M | 017 | DONE 2026-11-10 |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Recommended order**: 017 first. Then 018 → 019 → 020 in sequence. 021 and
022 can run at any time, in parallel with the rest. 023 and 024 after 017.

### Dependency notes

- **017 before 019, 020, 023, 024**: those plans edit files that are over the
  20,000-byte limit (`convex/sources.ts`, `convex/campaigns.ts`,
  `convex/correspondences.ts`, `convex/editorialArtifacts.ts`,
  `convex/agentDrafts.ts`, `convex/correspondenceCandidates.ts`,
  `web/src/routes/composition-detail.tsx`). Without the ratchet they cannot be
  committed at all.
- **Do not run `--prune-baseline` between 019 and 020**: 019 shrinks
  `convex/sources.ts`, and 020 uses that room.
- **018 before 019 and 020**: 018 adds `requireReader`, `seedUser` and
  `convex/users.ts`; 019's tests and 020's gate use them.
- **018 and 020 deploy together**, operator-gated. Before that deploy the
  operator confirms their own `users` row has a writer role, or the web app
  becomes read-only for them.
- **018, 019, 021 all touch `convex/hypotheses.ts`** at different lines; land
  them sequentially or expect a small merge.
- **022 step 5** adds the size check to CI and needs 017's baseline file.

## Wave 1 item still open

| Plan | Title | Priority | Effort | Depends on | Status |
|------|-------|----------|--------|------------|--------|
| 008 | Run first eval baseline sweep (operational) | P2 | S–M | Golden datasets ratified; needs live API keys | STAGE 1 DONE 2026-10-17: extraction and hypothesis are baselined. Stage 2 (weekly briefs) stays BLOCKED: STOP 4 applies, at 2 rows and 0 production theses, and stage 2 has no approval. Full status text and evidence links: [archived ledger](./archive/ledger-waves-1-2.md) |

## Wave 3: vetted but not planned

Confirmed in code by the advisor unless marked "reported". Promote any of
these in a later wave.

- **Agent-run terminal transitions are unfenced** (`convex/agentRuns.ts:215-243`,
  `:428-459`): `markCompleted`/`markFailed` patch status without reading it,
  so a run swept as stale can flip back to completed. Related (reported):
  graph-owned graphs swallow a failed final write
  (`agent/src/graphs/shared/audit.ts:63-96`).
- **Promoted to 028.** A transcript-only submission skips immediate extraction. A later batch can still process it.
- **Home page reads every concept row** (`convex/graph.ts:905-915`,
  `web/src/routes/zodiac-3d.tsx:95`): six subscriptions `.collect()` whole
  domains, inline embeddings included. Needs an index, so it needs
  `convex/schema.ts` to shrink first.
- **Reported, not individually vetted**: list queries ship full Source text
  to the browser (`convex/inbox.ts:99`, `convex/dashboard.ts:569`); the weekly
  embedding sweep scans by filter (`convex/embeddingsStore.ts:139-161`); the
  media worker cannot stop cooperatively mid-narration (`media/src/main.ts:26-42`);
  header-only TTS audio is retained as a valid chunk
  (`media/src/retained.ts:124`); `ingest.ingestUrl` (`convex/ingest.ts:503`)
  has no caller and fetches directly; `pollFeed` does not validate the feed
  URL; DOI suffix gaps (`convex/shared/doi.ts:42-61`); a retained extraction
  whose Source was deleted retries forever (`convex/operationFailures.ts:413`);
  stored URLs rendered as `href` without a scheme check; no response headers
  in `web/vercel.json`; the paid-character cap in
  `scripts/essay-audio/episodes.ts:414-509` and the editorial publish state
  machine (`convex/editorialArtifacts.ts`) are untested; three dashboard
  queries have no caller (`convex/dashboard.ts:283-527`, `:985`); the media
  worker has a weaker private copy of `redactError` (`media/src/log.ts:5-11`);
  `@convex-dev/action-cache` is mounted but unused; `test:recovery` and
  `scripts/check-model-catalog.ts` run in no workflow. The web unit test gap
  is now plan 029, with seven test files at the Wave 4 audit;
  `docs/schema.md` covers 11 of 41 tables; the research-pipeline scope loader
  drops two tools' results (`agent/src/graphs/research-pipeline/nodes.ts:99-223`);
  the drafter's self-check discard leaves no record (see plan 024's notes);
  five more create forms lack double-submit guards (see plan 023's notes).
- **Wave 2 carry-overs, still present**: weekly-brief `weekOf` on a Sunday
  (now `convex/weeklyBriefs.ts:786-789`); the unvalidated extraction cast (now
  `convex/extract.ts:162`, partly mitigated by a validator at retention). The
  Wave 2 "already-linked" bug is planned as 021.

### Considered and rejected

- **Fork pull requests on self-hosted runners**: `ci.yml` routes forks to
  ephemeral GARM runners on purpose. What remains is an operator check of
  GitHub's fork-approval setting and the runners' network egress.
- **Podcast enclosure URLs not bound to the feed token**: Convex storage URLs
  are capability links by design. Document it; rotation does not revoke them.
- **Codex fallback subprocess inherits the worker environment**: off by
  default (`CODEX_ENABLED`), read-only sandbox.

### Direction options (for the maintainer, not planned)

- **RSS and URL full text**: polled feed items stop at the feed's excerpt
  (`convex/ingest.ts:358-376`), while PDFs, YouTube and scouted URLs reach
  full text unattended. The fetch must go through the worker or Lab Firecrawl.
- **Recipe eval runner**: plan 13 is cleared to change recipe drafting, and
  `docs/eval-baselines.md:105-114` has an empty recipe table and no runner.
- **Theses**: production holds zero thesis rows, which blocks the
  weekly-brief baseline (plan 008 stage 2). Seed a few by hand, or drop the
  thesis gate from the brief evaluator.

## Audit coverage note (Wave 3)

Standard effort, audited at `cf4a8174` by four parallel read-only passes
(Convex correctness; security; agent, media and web correctness; performance,
tests, debt, dependencies, DX, docs and direction), weighted to the change
since `86f0751`. Every finding that became a plan was re-read in code by the
advisor. No test, typecheck or build was run: the audit worktree had no
installed dependencies and the audit is read-only.

NOT audited: `convex/hypothesisTournament*.ts`, the decision-signer modules
beyond their auth checks, `docketBlurbs.ts`, `narration.ts`, `campaigns.ts`,
most `web/src` JSX and the 3D scene code, agent prompts, `scripts/lib/`,
`files.zip`, `scripts/archive/`, and anything that needs a live system (Clerk,
Vercel and GitHub settings; production row counts). No secrets were
reproduced; no prompt-injection content was found.
