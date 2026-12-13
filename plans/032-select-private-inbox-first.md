# Plan 032: Select private, blocked Sources before limiting the inbox

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/inbox.ts convex/validators.ts convex/schema.ts convex/recipeSchemaFields.ts convex/inboxSelection.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: L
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

`convex/shared/statuses.ts:19-30` defines the complete finite set of blocked reasons. `convex/readerQuery.ts` clamps signed-in readers while leaving the service's chosen limit intact. At limit one, the current query reads at most eight Sources across four statuses, two per status. Step 2 evaluates a different algorithm. A separate stream per blocked reason and status would need up to 16 first rows to compare the two tied statuses across eight reasons. `convex/shared/domainMappings.ts:9-14` records a 16 MiB read budget. `convex/extractions.ts:140-159` may read two more documents for each preview. The existing extraction merge illustrates why both row and byte counts matter:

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
- `convex/validators.ts`: existing, 21,330 bytes maximum. Change only after step 3 approval.
- `convex/schema.ts`: existing, 46,799 bytes maximum at planning time.
- `convex/recipeSchemaFields.ts`: create.
- `convex/inboxSelection.test.ts`: create.

### Out of scope and constraints

Preserve `readerQuery`, `ctx.readLimit`, the four statuses, derived actions, preview shapes, `publicSource` projection and service semantics. No unbounded scans, count-cache changes or edits to the Display route. Steps 1 and 2 need only local fixtures. Step 3 requires an approved expansion of the file list to cover the selected writers and migration. Approval must also cover the shared projection and its tests. This document does not authorize a backfill. The schema has only 30 spare bytes. An index build is a separate operator deployment decision.

## Git workflow

Use the assigned implementation branch or `advisor/032-select-private-inbox-first`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): select private, blocked Sources before limiting the inbox`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Demonstrate both ordering failures

In `convex/inboxSelection.test.ts` use `convexTest(schema, modules)` and `t.withIdentity({ subject: "reader" })` as in `convex/readerQueryTier1.test.ts:12-30,57-60`. Seed 48 non-private rows in one eligible status, then a private row with a larger `updatedAt`. Query `api.inbox.list` with limit 24. Separately seed 48 private unblocked rows and one newer blocked row. Expect the private row and the blocked first row respectively.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts`. The first new case returns no row, the second omits the blocked row. Existing auth and recovery tests pass.

### 2. Prove the byte bound before changing the schema

In `convex/inboxSelection.test.ts`, seed only `extracted` and `review_needed` with one private Source per blocked reason in each. Use 1,025,000 ASCII body bytes per Source and a 600,000-byte current extraction for the oldest row. At limit one the existing query reads four Sources in this fixture, two from each populated status. Its Source bodies total 4,100,000 bytes. Even with all four statuses populated, the current limit-one maximum is eight Source bodies totaling 8,200,000 bytes at this size.

Separately model the rejected alternative with a test reader. Open one stream per (status, reason) pair and explicitly charge the first full Source from each before choosing the oldest. The 16 Source bodies total 16,400,000 bytes. Reading the winner's extraction brings the payload to 17,000,000 bytes, above 16,777,216 bytes. Count each full document with `getDocumentSize` from `convex/values`, including the legacy extraction candidate when present. Keep the totals for each algorithm separate. The test reader measures the budget locally.

Reject a reason-by-reason merge. Prototype a single ordered read with a numeric rank derived from the existing comparator. Use 0, 1 and 2 for blocked `ingested`, `text_ready` and the two tied statuses respectively. Add 3 for unblocked rows. Omit ineligible statuses. Sort private rows by rank, `updatedAt`, status, then creation order and ID. For otherwise tied rows the current stable sort keeps the `extracted` stream before `review_needed`. With limit one, charge only the first Source and its preview candidates. Compare its ID against the full reference sort.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts -t 'byte budget'` passes the fixture named `byte budget`. Assert four Source reads for the current query on the two-status fixture, 16 for the rejected merge and one for the ranked lookup. Only the rejected merge exceeds 16 MiB here. The ranked lookup including both preview candidates stays below 4 MiB and returns the oldest eligible ID. The two initial regressions still fail until step 3.

### 3. Approve the ordering key before switching the reader

The single ordered read requires a derived value kept current by all writers. Inventory inserts, replacements, status changes and updates to `blockedReason`, including ID-only patches. Start with `convex/sources.ts`, `convex/extractInternal.ts:340-346` and `convex/transcriptCapture.ts:137-148`.

Include `publicSource` in `convex/validators.ts:65-103` and its tests in the approval request. It strips only `pdfStorageId`. A ranked row would otherwise return an extra field to the strict `sourceReturnValidator`, including on `api.sources.get` and `internal.sourceReads.get`. Bring the writer list, projection, tests, migration and rollback cost to the maintainer. **Stop before production code** until the maintainer approves that scope and the plan names each affected file and test. Do not substitute an incomplete index or a larger sample.

If approved, move the two recipe validators at `convex/schema.ts:235-253` unchanged to `convex/recipeSchemaFields.ts`, importing and re-exporting them in `schema.ts` to make space. Add optional `inboxRank` and `by_inbox` on `visibility`, `inboxRank`, `updatedAt`, `status`, in that order. Keep all existing indexes. Maintain the rank in the same transaction as every relevant write, based on the merged row. Clear it when a Source leaves the queue. Do not expose the internal field in any public Source response. Test transitions and legacy rows.

Before any ranked writes, extend the generic input and omitted keys of `publicSource` in `convex/validators.ts`. Destructure away both `inboxRank` and `pdfStorageId`. Keep the return validator unchanged. Shorten section dividers to stay within the existing byte limit.

In `convex/inboxSelection.test.ts` round-trip a ranked private PDF through `api.sources.get`, `internal.sourceReads.get` and `api.inbox.list`. Require successful validation, no rank or storage ID in any response and the original values still in storage. Repeat with an unranked row on the get paths. Stage projection and writer support before switching readers.

Require an independently approved, bounded backfill and a zero-mismatch comparison against the reference sort before switching readers. No live operations belong in these steps.

In `convex/inbox.ts` read only private rows with ranks 0 through 5 in ascending index order. Honor `ctx.readLimit`, return immediately for zero and stop before reading the next row once full. Load previews only for selected rows. Preserve next actions and the private PDF projection. Keep the existing reader active until the migration checks pass.

**Verify.** `vp run typecheck:scripts` and `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts convex/recipes.test.ts` exit 0 in the migrated fixture. The two counterexamples pass. `wc -c convex/schema.ts` is at most 46,799. Check for missing ranks and stale ranks after every fixture transition.

### 4. Check the full response budget

Compare exact IDs against the reference sort at limits 1, 3 and 24. At limit one create a `review_needed` Source before an `extracted` Source with the same blocked state and timestamp. Require `extracted` first. Repeat with an earlier update for `review_needed` and require it first. Include archived rows and absent reasons. Instrument every Source read and use the `currentExtractions(...).first(recordRead)` callback to count **both** candidate reads. Include auth overhead and response bytes in separate totals. Verify one Source read per selected row and no unused partition heads.

An ordered index cannot make 24 near-limit articles fit in one query. Test this separately from the limit-one comparison. If the requested rows and their previews cannot fit, stop for an approved pagination or summary contract before rollout. Do not truncate the queue, drop previews, reduce the service limit or report an empty inbox on overflow.

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts convex/readerQueryTier1.test.ts convex/sourceRecovery.test.ts` and `APP_ENV=test vp test convex/pdfCapture.test.ts convex/pdfCaptureLifecycle.test.ts` pass. Record byte totals and the oversized-page decision, not wall-clock timing.

## Test plan

Cover an all-nonprivate queue, signed-in access without a writer role, anonymous refusal, private-only results, priority across every status, and a selected row with an extraction preview. Include at least one PDF Source and assert the returned object omits `pdfStorageId`. Do not assume dashboard counts cover exactly the same statuses.

## Done criteria

- [ ] The two 48-row regressions and bounded-read reference-sort tests pass. The limit-one byte fixture passes. Writer coverage, migration checks and the oversized-page policy have approval and tests. Private-only rows retain the existing preview shape.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 032 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if an existing schema import would break, writer coverage is incomplete, historical rows would disappear, or the read budget cannot be met. No projection changes, writer migration or change to the response contract without approval. Keep all size and identity checks.

## Maintenance notes

New blocked reasons must come through the shared list. New queue statuses need an explicit rank and a reference-sort test. Before rollout the operator should confirm index readiness. Local tests do not establish production index build time or row sizes.
