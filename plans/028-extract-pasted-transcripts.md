# Plan 028: Run immediate extraction for pasted transcripts

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/workflows.ts convex/workflows.test.ts convex/queuedTranscript.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A user pastes a usable YouTube transcript and receives a workflow ID, but the immediate workflow exits without an extraction attempt. A later batch may eventually pick up the Source. The single-Source path should use the same content decision as batch extraction.

## Current state

`convex/sources.ts:1283-1292` stores the paste in `transcript`, not `rawText`. `createFromYouTubeAndQueue` starts `startSingleSourceExtraction` only for new or changed nonblank input. The workflow reads `internal.sourceReads.get` and exits here:

`convex/workflows.ts:64-74`

```ts
    if (!source.rawText || source.rawText.length < 100) {
      console.log(`Source ${args.sourceId} has no content`);
      return;
    }

    // Operational recovery owns generation retries for this snapshot
    await ctx.runAction(
      api.extract.extractSource,
      { sourceId: args.sourceId, model: args.model, devBypassSecret },
      { retry: false },
    );
```

Admission already handles archived Sources, both input fields, input hashing, unusable text and duplicate attempts:

`convex/extractInternal.ts:410-418`

```ts
    if (source.status === "archived")
      return { skipped: true as const, reason: "source is archived" };
    const content = source.rawText || source.transcript || "";
    const inputHash = await extractionInputHash(content);
    if (args.expectedInputHash && inputHash !== args.expectedInputHash)
      return { skipped: true as const, reason: "Source changed since export" };
    const reason = unextractableTextReason(content);
    if (reason) {
      await setSourceStatus(ctx, source, "review_needed", {
```

Follow the captured workflow pattern in `convex/workflows.test.ts` for handler tests. Keep full component tests in a separate file so they do not inherit this mock:

`convex/workflows.test.ts:9-12`

```ts
// Capture the actual definitions at the WorkflowManager boundary.
vi.mock("./components", () => ({
  workflowManager: { define: (definition: unknown) => definition },
}));
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/workflows.test.ts convex/queuedTranscript.test.ts convex/shared/sourceText.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/workflows.ts`: existing.
- `convex/workflows.test.ts`: existing.
- `convex/queuedTranscript.test.ts`: create.

### Out of scope and constraints

Keep the missing-Source early return and the existing workflow query and action order. Do not change model choices, identity forwarding, generation retries, scheduling, batch size, transcript capture or costs for text rejected at admission. This plan covers transcript-only input. Do not change precedence when both fields exist or copy a transcript over original evidence.

## Git workflow

Use the assigned implementation branch or `advisor/028-extract-pasted-transcripts`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): run immediate extraction for pasted transcripts`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Show where the workflow stops

Import `extractSourceWorkflow` beside the other workflow in `convex/workflows.test.ts`. Call its captured handler with `runQuery` returning a Source with a valid transcript of at least 30 ordinary words, no raw text, and a stable fake ID. Spy on `runAction` and assert the reference via `getFunctionName`, the exact ID, model and inert identity argument, and `{ retry: false }`. Test an ordinary URL row, a missing row and an `ingested` YouTube row with neither field. The latter two must not invoke the action.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/shared/sourceText.test.ts`. The transcript test fails with zero calls instead of one. Existing workflow tests still pass.

### 2. Delegate content validation to admission

In `convex/workflows.ts`, remove only the duplicated raw-text length gate and its misleading message. Retain the lookup and missing-row handling. Return before admission when neither `rawText` nor `transcript` contains non-whitespace text. This is a presence check, not a quality threshold. A direct `startSingleSourceExtraction` call can target an `ingested` video awaiting capture. Admission would set `review_needed` and invalidate capture under `convex/transcriptCapture.ts:23-30,103-110`. Do not change status, version or block reason for an empty Source. Call `api.extract.extractSource` once for a present body, including a transcript alone. Let the existing action's `prepared.skipped` branch at `convex/extract.ts:116` stop invalid input before generation. Do not duplicate `MIN_EXTRACTABLE_WORDS` or introduce another character cutoff. Keep the workflow's success log accurate for skipped results.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/shared/sourceText.test.ts`. The transcript and URL cases invoke the action once, missing and textless rows never do, and a skipped action does not retry. `vp run typecheck:scripts` exits 0.

### 3. Verify the actual queue entry point offline

Create `convex/queuedTranscript.test.ts`. Use the fake timers, virtual modules and `registerWorkflow(t)` pattern from `convex/components.test.ts:55-94`. Retain the real Source writes, workflow startup and reads. Override `./extract.ts` in the test module map with a recording action matching the production arguments, and `./passages.ts` with an inert `indexSource` internal action accepting `sourceId`. Have the recording action call the real `internal.extractInternal.beginExtraction` with the Source ID and a test model, then stop before generation. Record the new attempt ID and return a synthetic outcome. This verifies the transcript actually entered the prompt without spending on inference. Invoke `api.sources.createFromYouTubeAndQueue` as the system test identity, with a syntactically valid video URL and transcript. Drain scheduled functions, confirm one call for the returned ID, check the stored attempt prompt contains the transcript, then resubmit the same input. Use a different video ID for the blank case.

Separately start `api.workflows.startSingleSourceExtraction` on a textless `ingested` video as an authorized test identity. Drain the workflow and verify no action, attempt or Source mutation. Reuse the run and video patterns in `convex/transcriptCapture.test.ts:10-40`. Submit a valid `captured` result to `internal.transcriptCapture.recordTranscriptCapture` with the original `expectedUpdatedAt` and a test model. Assert `updated: true`, retained transcript and `text_ready` status.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/queuedTranscript.test.ts convex/shared/sourceText.test.ts`. The first result reports `queued: true` with a workflow ID. The duplicate and a blank submission report `queued: false`. Exactly one pending attempt exists for the original Source, and the recorded call count remains one.

## Test plan

The workflow and queue tests must preserve pending capture. Run `APP_ENV=test vp test convex/transcriptCapture.test.ts` too. Retain the real text-quality tests in `convex/shared/sourceText.test.ts`. Test the workflow with a short or unusable row and an action stub returning `skipped: true`, not a paid model. A usable raw-text row still reaches admission once. Restore timers, identity stubs and console spies.

## Done criteria

- [ ] The registered queue fixture dispatches one extraction for a new transcript, none for a duplicate or blank submission, with generation retries still off.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 028 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the actual deployment contract requires replaying a different workflow step order, if the queue fixture invokes generation or embedding, or if the failing example contains both a description and a transcript. Mixed-input precedence needs a separate decision covering hashing, passage indexing and extraction together.

## Maintenance notes

Keep admission as the sole text-quality check. A successful enqueue confirms scheduling, not a paid attempt. Test new input fields through the same registered queue path.
