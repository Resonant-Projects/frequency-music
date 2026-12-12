# Plan 032: Select private, blocked Sources before limiting the inbox

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/inbox.ts convex/schema.ts convex/recipeSchemaFields.ts convex/inboxSelection.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The live Display queue requests 24 rows. In one status, 48 older public or follower rows can hide the first private Source. Older unblocked rows can also hide a newer blocked Source that belongs first. Increasing the sample size only moves the failure boundary.

## Current state

`docs/inbox-logic.md:5-16` specifies private Sources only, blocked before unblocked, then status priority and oldest update first. `convex/inbox.ts:10-17` gives `extracted` and `review_needed` equal rank. The cutoff comes too early:

`convex/inbox.ts:94-104`

```ts
    for (const status of statuses) {
      const rows = await ctx.db
        .query("sources")
        .withIndex("by_status_updatedAt", (q) => q.eq("status", status))
        .order("asc")
        .take(limit * 2);

      candidates = candidates.concat(
        rows.filter((row) => row.visibility === "private"),
      );
    }
```

The schema has separate status and visibility indexes.

`convex/schema.ts:561-564`

```ts
    .index("by_status_updatedAt", ["status", "updatedAt"])
    // Scout capture backlog: ingested URL Sources, least recently touched first.
    .index("by_status_type_updatedAt", ["status", "type", "updatedAt"])
    .index("by_visibility_updatedAt", ["visibility", "updatedAt"])
```

`convex/shared/statuses.ts:19-30` defines the complete finite set of blocked reasons. `convex/readerQuery.ts` clamps signed-in readers while leaving the service's chosen limit intact. The repository already merges indexed streams without collecting a full table:

`convex/extractions.ts:83-92`

```ts
  const streams = [false, undefined].map((historical) =>
    db
      .query("extractions")
      .withIndex("by_historical_createdAt", (q) =>
        q.eq("historical", historical),
      )
      .order("desc")
      [Symbol.asyncIterator](),
  );
  let readBytes = 0;
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/inbox.ts`: existing.
- `convex/schema.ts`: existing, 46,799 bytes maximum at planning time.
- `convex/recipeSchemaFields.ts`: create.
- `convex/inboxSelection.test.ts`: create.

### Out of scope and constraints

Preserve `readerQuery`, `ctx.readLimit`, the four statuses, derived actions, preview shapes, `publicSource` projection and service semantics. No unbounded scans, extra stored flags, backfill, count-cache changes or edits to the Display route. The schema has only 30 spare bytes. An index build is a separate operator deployment decision.

## Git workflow

Use the assigned implementation branch or `advisor/032-select-private-inbox-first`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): select private, blocked Sources before limiting the inbox`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Demonstrate both ordering failures

In `convex/inboxSelection.test.ts` use `convexTest(schema, modules)` and `t.withIdentity({ subject: "reader" })` as in `convex/readerQueryTier1.test.ts:12-30,57-60`. Seed 48 non-private rows in one eligible status, then a private row with a larger `updatedAt`. Query `api.inbox.list` with limit 24. Separately seed 48 private unblocked rows and one newer blocked row. Expect the private row and the blocked first row respectively.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts`. The first new case returns no row, the second omits the blocked row. Existing auth and recovery tests pass.

### 2. Add an exact index without new data fields

Move the standalone `recipeVerificationValidator` and `recipeStarterKitValidator` definitions at `convex/schema.ts:235-253` unchanged to `convex/recipeSchemaFields.ts`, using only `convex/values`. Import and re-export them in `schema.ts` so existing imports keep working. This is solely to make space for the index. Add `by_inbox` on `sources` in this exact order: `visibility`, `status`, `blockedReason`, `updatedAt`. Keep existing indexes. No registered function or generated API edit is needed.

**Verify.** `vp run typecheck:scripts` and `APP_ENV=test vp test convex/recipes.test.ts convex/readerQueryTier1.test.ts` exit 0. `wc -c convex/schema.ts` is at most 46,799. The only schema behavior change is the added index.

### 3. Merge ordered partitions before loading previews

In `convex/inbox.ts` replace the oversample, post-filter and sort with a selector. Process blocked first, then unblocked. Within each phase process ranks in order: `ingested`, `text_ready`, then the combined `extracted` and `review_needed` rank. Stop as soon as the requested count is filled. For each rank use ascending `by_inbox` streams with equality on private visibility, exact status and one exact reason from `SOURCE_BLOCKED_REASONS`, or `undefined` for unblocked. Do not order different reasons lexically.

Use one head per stream and advance only the oldest head. Compare `updatedAt`, then a deterministic tie break consistent with each stream's creation order. Close iterators in `finally` as in `listCurrentExtractions`. The partitions are disjoint. Return immediately for zero capacity. Return no more than the requested count and fetch current extraction previews only for those selected. Retain the existing next-action and private PDF handling. Do not load a full page per reason.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts`. Both counterexamples pass. `rg -n 'take\(limit \* 2\)|\.collect\(' convex/inbox.ts` finds no matches. `vp run typecheck:scripts` exits 0.

### 4. Prove selection matches the contract

Add a test-only reference sort over a fixed mixed fixture. Compare exact IDs at limits 1, 3 and 24, including multiple blocked reasons, an absent reason, both tied statuses, timestamp ties and archived rows. Expose the stream merge as an ordinary typed helper used by the registered handler. Include an instrumented stream test: reads must stay within the output limit plus one head per opened partition, with no lower ranks opened after the limit is filled.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts`. `APP_ENV=test vp test convex/pdfCapture.test.ts convex/pdfCaptureLifecycle.test.ts` also passes. Check the read counter in the test, not wall-clock timing.

## Test plan

Cover an all-nonprivate queue, signed-in access without a writer role, anonymous refusal, private-only results, priority across every status, and a selected row with an extraction preview. Include at least one PDF Source and assert the returned object omits `pdfStorageId`. Do not assume dashboard counts cover exactly the same statuses.

## Done criteria

- [ ] The two 48-row regressions and bounded-read reference-sort tests pass. Private-only rows retain the existing preview shape.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 032 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if optional `blockedReason` cannot be queried by exact absent value, if an existing schema import would break, or if the merge needs an unbounded read. Do not introduce a denormalized flag across all Source writers or loosen any size or identity checks.

## Maintenance notes

New blocked reasons must come through the shared list. New queue statuses need an explicit rank and a reference-sort test. Before rollout the operator should confirm index readiness. Local tests do not establish production index build time or row sizes.
