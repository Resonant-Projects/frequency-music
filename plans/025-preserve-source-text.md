# Plan 025: Preserve Source text on blank intake

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/sources.ts convex/externalSource.ts convex/externalSourceText.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A repeat URL or Notion delivery with an empty string can erase an article while its hash, extracted status and search passages still describe the old body. A whitespace-only delivery can instead queue meaningless replacement text. At unversioned intake, blank text should mean the caller supplied no body. An explicit edit is a different operation.

## Current state

`convex/http.ts:123-134,203-209` forwards `contentText` or `rawText` to `internal.sources.upsertExternal`. `convex/sources.ts:787-806` looks up the dedupe key and protects archived and human-recovered rows. The hash check and the patch disagree about an empty string:

`convex/sources.ts:808-809`

```ts
  const text = args.rawText || args.transcript;
  const rawTextSha256 = text ? await sha256Hex(text) : undefined;
```

`convex/sources.ts:832-839`

```ts
  const { createdBy: _createdBy, type: _type, ...supplied } = args;
  const defined = Object.fromEntries(
    Object.entries(supplied).filter(([, value]) => value !== undefined),
  ) as Partial<typeof supplied>;
  await ctx.db.patch("sources", existing._id, {
    ...defined,
    rawTextSha256: rawTextSha256 ?? existing.rawTextSha256,
    status: contentChanged
```

The same helper serves manual URL and YouTube submissions and new Scout rows. `convex/passages.ts:101-106` schedules a job on a text change. Follow the omitted-field regression in `convex/creatorIdentity.test.ts:98-115` and the real scheduled-job inspection in `convex/passages.test.ts:126-131`.

`convex/creatorIdentity.test.ts:107-114`

```ts
      id: first.id,
      created: false,
      contentChanged: false,
    });
    const after = await storedSource(t, first.id);
    expect(after.rawText).toBe(firstText);
    expect(after.title).toBe("T");
    expect(after.rawTextSha256).toBe(before.rawTextSha256);
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/externalSourceText.test.ts convex/creatorIdentity.test.ts convex/sourceRecovery.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/sources.ts`: existing, 53,025 bytes maximum at planning time.
- `convex/externalSource.ts`: create.
- `convex/externalSourceText.test.ts`: create.

### Out of scope and constraints

Keep the public and internal argument and result validators, dedupe rules, creator, visibility, version advances, recovery ownership, and intentional clears in `updateText` and `resetScoutCapture`. Do not backfill existing rows, introduce a text quality hierarchy or change transcript precedence. `convex/sources.ts` has only 25 spare bytes at this revision.

## Git workflow

Use the assigned implementation branch or `advisor/025-preserve-source-text`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): preserve Source text on blank intake`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Reproduce the disagreement

In the new `convex/externalSourceText.test.ts`, use `convexTest(schema, modules)` and fake timers restored after each test. Call `internal.sources.upsertExternal` twice on one URL key. After the first call, patch status to `extracted`, read the row and snapshot scheduled `passages:` jobs. Send an empty string with a changed title. Assert that the title changes, the original body and hash survive, `contentChanged` is false and no job was added. Repeat with whitespace.

**Verify.** `APP_ENV=test vp test convex/externalSourceText.test.ts convex/creatorIdentity.test.ts convex/sourceRecovery.test.ts`. Only the new blank-body assertions should fail. An import or scheduler failure is not a reproduction.

### 2. Normalize once before both persistence branches

Move `ExternalUpsertArgs`, `ExternalUpsertResult`, `sha256Hex` and `upsertExternalSource` into `convex/externalSource.ts`. Export the helper, hash function and required types for their remaining callers. Keep `QueuedSourceResult` and all registered functions in `sources.ts`. Import the existing version and passage helpers directly, not through `sources.ts`.

After the ownership guard, build a fresh argument object in which `rawText` and `transcript` independently become absent when missing or when `.trim()` is empty. Use trimming only as a predicate. Preserve original nonblank bytes. On insert, use those normalized fields for the stored row and hash `rawText || transcript`. On repeat, overlay only supplied nonblank fields on the stored fields. Never clear a stored field merely because the incoming field was absent. When a nonblank transcript arrives without a nonblank article and the stored `rawText` contains only whitespace, explicitly remove that stored whitespace with `rawText: undefined` in the same patch. Otherwise extraction will still prefer the whitespace to the transcript. Do not clean up unrelated rows or touch a real article. Select the effective body from that merged row with the same `rawText || transcript` precedence as `convex/extractInternal.ts:412`.

If the delivery supplies neither field, preserve the hash, status and blocked reason without scheduling work. Do the same when the only supplied content is a transcript shadowed by retained nonblank raw text. Save the new transcript but do not hash it in place of the article. Otherwise apply the existing hash comparison, `ingested` readiness rule and passage scheduling to the effective body. Keep the non-content patch and version advance unchanged.

**Verify.** `APP_ENV=test vp test convex/externalSourceText.test.ts convex/creatorIdentity.test.ts convex/sourceRecovery.test.ts`. All cases pass. `vp run typecheck:scripts` exits 0 and the registered functions still resolve as `sources:*`.

### 3. Check every path that shares the helper

Add the remaining cases below. Compare the job list before and after each delivery rather than draining it. Keep the actual passage worker offline.

**Verify.** `APP_ENV=test vp test convex/externalSourceText.test.ts convex/creatorIdentity.test.ts convex/sourceRecovery.test.ts`. All pass. `wc -c convex/sources.ts convex/externalSource.ts` shows at most 53,025 and 20,000 bytes respectively.

## Test plan

- In `externalSourceText.test.ts`, cover missing, empty and whitespace-only content on insert and repeat for URL, Notion and transcript-only YouTube. A blank first insert stays private and `ingested`, with no hash or job.
- Seed a legacy whitespace article directly, send a valid transcript and check the reread `rawText || transcript`, hash, `text_ready` status and one new indexing job. A blank repeat alone must leave the legacy row's content unchanged.
- On a blocked row preserve reason and status. On a new row with blank `rawText` plus a valid transcript, hash the untrimmed transcript. Repeat that input with a new transcript on an extracted row that already has raw text. Assert that the transcript changes but the article, its hash, status and job count do not. Expect `contentChanged: false`. On genuine replacement assert `text_ready`, changed hash and exactly one new passage job. Repeating those exact bytes adds none.
- Retain the existing creator and human recovery suites. The focused command above must pass all three files.

## Done criteria

- [ ] Blank repeat deliveries preserve the body, hash, status and passage job count. Nonblank replacements still schedule indexing.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 025 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a caller relies on blank intake to clear a body, if the extraction of the helper introduces an import cycle, or if the tests require running a passage provider. Do not change explicit correction operations to resolve a conflict.

## Maintenance notes

Keep content selection, hashing, patching and scheduling together. A later RSS quality rule must run before that shared decision. This prevents new damage but cannot reconstruct a previously erased body.
