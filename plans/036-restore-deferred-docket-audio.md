# Plan 036: Restore private docket playback after deferral

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/docket.ts convex/docketNarration.ts convex/docketBlurbs.test.ts convex/docketNarration.test.ts harness/docketNarrationFixtures.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A person can defer a docket card while narration runs. Completion correctly withholds the private recording while deferred, but the next eligible rebuild skips the unchanged content and voice. The finished recording exists and the card cannot play it. Restore the existing delivery without another paid job.

## Current state

`convex/docketBlurbs.ts:51-57` invokes `narrateCard` even when a new blurb is unnecessary. `convex/docket.ts` records admission separately from completion:

`convex/docket.ts:601-606`

```ts
    // Remember admission independently of generated text. A failed/parked media job
    // is an operator retry, not permission for every hourly rebuild to spend again.
    const key = `docketNarration:${card._id}`;
    const signature = JSON.stringify([card.contentHash, voiceId]);
    if ((await readSetting(ctx, key)) === signature) return null;
    await ctx.runMutation(internal.mediaJobs.enqueue, {
```

`convex/docket.ts:668-676`

```ts
  const card = await ctx.db.get(cardId);
  if (
    !card ||
    input.promptVersion !== `${DOCKET_PROMPT_VERSION}:${card.contentHash}` ||
    input.script.paragraphs.join(" ") !== card.spokenBlurb ||
    (await readSetting(ctx, HOUSE_VOICE_KEY)) !== input.voiceId ||
    (card.deferredUntil ?? 0) > Date.now()
  )
    return;
```

`convex/mediaJobEffects.ts:115-126` marks artifacts ready before calling `attachDocketNarration`. `convex/mediaJobs.ts:338-346` still commits `done` and the result IDs when attachment declines a deferred card. The existing `by_dedupeKey_status` lookup is the pattern for finding an already completed job:

`convex/mediaJobs.ts:111-118`

```ts
        statuses.map((status) =>
          ctx.db
            .query("mediaJobs")
            .withIndex("by_dedupeKey_status", (q) =>
              q.eq("dedupeKey", dedupeKey).eq("status", status),
            )
            .order("desc")
            .first(),
```

`convex/docketBlurbs.test.ts:278-304` covers withholding, not expiration. Keep the test's clock, mocked model, storage and real completion mutation. `convex/docket.ts` already occupies its 24,845-byte allowance.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/docketBlurbs.test.ts convex/docket.test.ts convex/mediaJobsNarration.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/docket.ts`: existing, 24,845 bytes maximum at planning time.
- `convex/docketNarration.ts`: create.
- `convex/docketBlurbs.test.ts`: existing.
- `convex/docketNarration.test.ts`: optional split.
- `harness/docketNarrationFixtures.ts`: optional split.

### Out of scope and constraints

Only recover at the next eligible, enabled preparation. Preserve the existing lease, voice, content, privacy, hidden-group and expiry checks. No provider calls, new jobs for the same signature, background scans, cron changes, public URLs, changes to admission keys, episode assembly or listening feedback. Do not enable preparation on a real host. This is not a general retry path for failed jobs.

## Git workflow

Use the assigned implementation branch or `advisor/036-restore-deferred-docket-audio`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): restore private docket playback after deferral`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Exercise deferral through expiry

In `convex/docketBlurbs.test.ts`, reuse `narrationFixture` and extract the existing real claim, mock blob, master and delivery completion setup at lines 312-354 into a test helper. Keep the original normal-completion assertions. For the new case defer the card before completion and keep the draft otherwise eligible. Assert a done job, ready delivery, no attached ID and null `playbackForCard` while deferred. Advance fake time to at least both the deferral expiry and the next allowed rebuild. Call `internal.docket.prepare`, then `flush(t)`. Expect the original delivery ID on the same card.

**Verify.** `APP_ENV=test vp test convex/docketBlurbs.test.ts convex/docket.test.ts convex/mediaJobsNarration.test.ts`. Only the new post-expiry assertion fails. If preparation did not run, correct the clock or fixture before interpreting the result.

### 2. Reuse the exact narration input for lookup

Move the existing narration input builder at `convex/docket.ts:607-621` into a typed helper in `convex/docketNarration.ts`. Preserve the script, chapters, voice, prompt version, title, renderer, private target, refs and assembly flag byte for byte. Use it for both enqueue and lookup. Derive the key via `mediaJobDedupeKey` from `convex/shared/mediaJobs.ts:243-245`, as enqueue does after `mediaJobInputZ.parse`. Do not duplicate the hash algorithm.

In the same helper module, look up the newest `done` job for that exact key by `by_dedupeKey_status`. Verify the job input matches, including the expected card and voice. Inspect only its recorded result IDs. Require a ready private narration delivery with the matching card and media job references, not the master. Return the validated job and delivery or no match. Do not import `docket.ts` back into the helper. Keep the attachment decision in `docket.ts`.

**Verify.** `vp run typecheck:scripts` exits 0. `APP_ENV=test vp test convex/docketBlurbs.test.ts -t 'rank-only|completion attaches'` passes the unchanged admission and completion tests. `wc -c convex/docket.ts` is at most 24,845.

### 3. Repair playback without changing admission

After `activeVersion` and voice validation, branch on the existing equal signature. Use the lookup from step 2 even when `blurbArtifactId` is populated. A voice change can leave the old ID attached until replacement completes. Return without patching if no exact result exists or the stored ID already equals that validated delivery. For a missing or different ID call `attachDocketNarration(ctx, job, delivery)` so eligibility, current content, deferred state, house voice and blind groups are checked again. Return without enqueue whether or not lookup succeeded. For a different signature keep the normal enqueue and signature write. Inspect the returned `{ jobId, created }` from `convex/mediaJobs.ts:125-144`. When `created` is false, load that specific job. If it is `done`, validate the exact key, input and result IDs as in step 2 and use the same attachment checks now. Do not attach queued or claimed jobs or search for a substitute. Keep normal first admission and changed-content behavior intact. Never clear an admission record to make a retry possible.

**Verify.** `APP_ENV=test vp test convex/docketBlurbs.test.ts convex/docket.test.ts convex/mediaJobsNarration.test.ts`. After expiry the card has the same delivery ID, `internal.docket.playbackForCard` returns a non-null URL from mock storage, and another preparation adds no job. Assert the model-call count does not increase for that card.

### 4. Keep negative cases private

First attach a delivery for voice A. Switch the house voice to B, prepare once to admit B, defer before B completes and finish B while deferred. Verify that A's ID remains stored but cannot play after expiry with B selected. Prepare again. Require B's original delivery ID and playable private result with exactly two jobs total and no new synthesis. A further rebuild must not rewrite the attachment.

In a separate fixture admit voice A, then B. Defer the card, complete A while withheld, and switch back to A before the next eligible rebuild. The stored signature still names B. Verify the first post-expiry preparation reuses A's completed job, records A's signature and restores A's playback. Assert two jobs total and no extra synthesis. A later completion of B must not overwrite A.

Extend the existing withholding matrix through a later preparation. Include changed text, wrong voice, resolved target, hidden delivery, pending or foreign artifact and no matching completed job. Test a parked job separately with unchanged admission. Preserve the existing behavior for a genuinely new semantic version. Restore timers and environment stubs.

**Verify.** `APP_ENV=test vp test convex/docketBlurbs.test.ts convex/docket.test.ts convex/mediaJobsNarration.test.ts`. All suites pass, including the unchanged private playback checks. `rg -n 'by_dedupeKey_status|mediaJobDedupeKey' convex/docketNarration.ts` finds both. No full media-job or artifact scan is added.

## Test plan

Use the existing `convexTest` module map, `vi.useFakeTimers`, stubbed `generateLlmText`, `ctx.storage.store` and real `mediaJobs.complete` flow. Check the stored ID, ready status, playback result, job count and absence of sessions and assembly jobs. Repeat an unchanged rebuild and prove it is a no-op. Never log a playback URL. If test growth exceeds 20,000 bytes, move shared setup to `harness/docketNarrationFixtures.ts` and the new cases to `convex/docketNarration.test.ts`. In that case add `convex/docketNarration.test.ts` to every focused test run and require both files to pass.

## Done criteria

- [ ] The next eligible preparation reattaches the original delivery and permits private playback. The single-voice fixture has one job and the voice-change fixture has two. Recovery adds no jobs, inference or sessions.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 036 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if exact dedupe lookup cannot find the completed fixture, if restoring playback needs weaker eligibility checks, or if an unchanged admission would spend again. Do not broaden matching across renderer versions, replace admission signatures or republish withheld recordings.

## Maintenance notes

A renderer upgrade during deferral changes the job key while the content and voice signature stays the same. The earlier recording can remain unavailable. Test this case with no automatic attachment or new job. Give the operator the card and job IDs to compare the original input, renderer, delivery and current eligibility. Leave playback withheld pending a separate compatibility and recovery decision. Never clear admission or start another paid job as a workaround. This fix runs on the next eligible preparation, not at the instant the deferral expires, and does not repair unrelated historical key formats.
