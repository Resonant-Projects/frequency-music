# Plan 028: Run immediate extraction for pasted transcripts

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/workflows.ts convex/extract.ts convex/extractInternal.ts convex/sources.ts convex/shared/sourceText.ts convex/shared/sourceText.test.ts convex/workflows.test.ts convex/queuedTranscript.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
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

A signed-in web submission supplies no service secret. The public starter checks the writer in `convex/workflows.ts:317-336`. The scheduled action cannot rely on that caller's identity. Calling the public action at `convex/extract.ts:98-119` with neither identity nor secret fails its own `requireAuth` check before admission. See `convex/auth.ts:122-199`. A recording action in place of the extraction module would hide this second failure.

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
- `convex/extract.ts`: existing.
- `convex/sources.ts`: existing, 53,025 bytes maximum. Limit changes to the operator export verdict and shared import.
- `convex/extractInternal.ts`: existing, 35,062 bytes maximum. Keep the quality rule in the shared module.
- `convex/shared/sourceText.ts` and `convex/shared/sourceText.test.ts`: existing.
- `convex/workflows.test.ts`: existing.
- `convex/queuedTranscript.test.ts`: create.

### Out of scope and constraints

Keep the missing-Source early return and the existing workflow query and action order. Keep every public writer check. Never pass a human identity or service secret as proof of a queued user's role. Do not change model choices, generation retries, scheduling, batch size, transcript capture or costs for text that still fails admission. Limit workflow changes to the single-Source path. Use the same narrow transcript rule at each extraction admission check. Keep the batch and full-pipeline definitions intact. Do not change precedence when both fields exist or copy a transcript over original evidence.

## Git workflow

Use the assigned implementation branch or `advisor/028-extract-pasted-transcripts`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): run immediate extraction for pasted transcripts`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Show where the workflow stops

Import `extractSourceWorkflow` beside the other workflow in `convex/workflows.test.ts`. Call its captured handler with `runQuery` returning a Source with a valid transcript of at least 30 ordinary words, no raw text, and a stable fake ID. Spy on `runAction` and assert the reference via `getFunctionName`, the exact ID and model, and `{ retry: false }`. Test an ordinary URL row, a missing row and an `ingested` YouTube row with neither field. The latter two must not invoke the action.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/shared/sourceText.test.ts`. The transcript test fails with zero calls instead of one. Existing workflow tests still pass. Run the registered URL case from step 3 against the old workflow as well. Record the authorization failure separately from the transcript skip. If the test runner propagates identity, use the direct anonymous control in step 3 to model the scheduled boundary.

### 2. Delegate content validation to admission

A 30-word transcript ending in `...` currently fails the feed excerpt test in `convex/shared/sourceText.ts`. First add paired tests for a speaker trailing off and a feed teaser with identical text. In the shared module, give the extraction check the Source type and effective field. Only for a YouTube Source using its transcript, allow a bare terminal `...` or `…` as speech punctuation. Separate that marker from the bracketed and HTML markers. Keep checking bot walls, minimum word count, feed footers, calls to action and explicit truncation markers. Do not use the broader `allowExcerpt` override.

Use a shared wrapper taking the stored Source and checked content at `convex/extractInternal.ts:416,822,875` and in `operatorExtractionPage` at `convex/sources.ts:129-145` so preparation, operator export, storage and parking agree. Check the full effective text before truncating the exported content. Keep the operator identity requirement, content limit, input hash and empty-text verdict. Replace the inline reason-building closure with the shared check and a conditional spread to stay within the file budget. Derive the selected field from the same raw-text-first rule as hashing. Preserve the existing behavior of all other callers, including raw text on a YouTube Source. Keep the distinction out of workflow arguments.

In `convex/extract.ts`, move the code after the public writer check into a private helper shared by `extractSource` and a new `internalAction` named `extractQueuedSource`. Leave the public arguments, `requireAuth`, optional force flag and result validator intact. The internal action accepts only Source ID and optional model, never force, identity or a secret. Use the same default model, admission mutation, skip handling and `executeAttempt`. Only the authorized starter can schedule the new workflow. Keep the existing service and user checks at that starter. Do not read a credential from the environment to impersonate a caller.

In `convex/workflows.ts`, keep the original definition available for existing journals. Use a separately named `extractQueuedSourceWorkflow` for new starts to avoid changing a recorded step reference. Have `startSingleSourceExtraction` call it after `requireAuth`, forwarding only Source ID and model. Retarget the new handler tests to this definition. In the new workflow omit the duplicated raw-text length gate and its misleading message.

Retain the lookup and missing-row handling. Return before admission when neither `rawText` nor `transcript` contains non-whitespace text. This is a presence check, not a quality threshold. A direct `startSingleSourceExtraction` call can target an `ingested` video awaiting capture. Admission would set `review_needed` and invalidate capture under `convex/transcriptCapture.ts:23-30,103-110`. Do not change status, version or block reason for an empty Source.

Call `internal.extract.extractQueuedSource` once with `retry: false` for a present body, including a transcript alone. Let the existing action's `prepared.skipped` branch at `convex/extract.ts:116` stop invalid input before generation. Do not duplicate `MIN_EXTRACTABLE_WORDS` or introduce another character cutoff. Keep the workflow's success log accurate for skipped results.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/shared/sourceText.test.ts`. The trailing-off transcript passes, the feed teaser fails, the transcript and URL cases invoke the action once, missing and textless rows never do, and a skipped action does not retry. `vp run typecheck:scripts` exits 0.

### 3. Verify the actual queue entry point offline

Create `convex/queuedTranscript.test.ts`. Use fake timers and `registerWorkflow(t)` as in `convex/components.test.ts:55-94`. Keep the real auth, Source, workflow, extraction and attempt modules. Stub only external work: use an inert passage indexer and mock `generateJson` in `./llmNode` with a valid summary and empty claims, parameters, topics and open questions. Assert no network traffic.

Seed a collaborator as in `convex/decisionSignerRuntime.test.ts:48-54`. As that user, submit a valid video URL and pasted transcript through `api.sources.createFromYouTubeAndQueue` without a bypass argument. Drain scheduled functions from the base test instance. Check the workflow completed, the attempt prompt contains the transcript and the Source creator is the collaborator. Repeat the input, then submit a blank transcript under a different video ID.

In a fresh fixture paste 30 words ending in `...` and require one completed attempt. Repeat with `…`. Use identical text in an RSS Source's `rawText` as a negative control in a separate database. Require `review_needed`, no attempt and zero provider calls. Check short transcripts, a bot wall, bracketed ellipses and a feed footer still fail the shared check.

For #327, in `convex/queuedTranscript.test.ts` seed the two `text_ready` rows before dispatch, following `convex/operatorExtraction.test.ts:1035-1052`. Read `api.sources.operatorExtractionPage` with the inert operator identity and pass the returned `page` array and test model and chunk size to `buildChunks` in `scripts/lib/operator-extraction.ts`. Only the transcript should enter a chunk. Only the RSS row should carry an `unextractable` reason. Verify unchanged content and input hashes. Use independent fixtures for storage and parking to avoid changing the rows under test.

In a fresh fixture also exercise `api.sources.createFromUrlAndQueue` with usable text.

Exercise the real public `api.extract.extractSource` on a separate ready Source. An anonymous call without a secret must fail before admission. A collaborator must reach the mocked provider. Require anonymous and follower calls to the queue and starter to fail without paid work. Test the internal action with no user identity on another ready Source, even if the test scheduler inherits identity. Check the internal function is absent from the public API type, not by probing the runtime proxy. Keep an authorized service case using only inert test configuration.

Separately start `api.workflows.startSingleSourceExtraction` on a textless `ingested` video as an authorized test identity. Drain the workflow and verify no action, attempt or Source mutation. Reuse the run and video patterns in `convex/transcriptCapture.test.ts:10-40`. Submit a valid `captured` result to `internal.transcriptCapture.recordTranscriptCapture` with the original `expectedUpdatedAt` and a test model. Assert `updated: true`, retained transcript and `text_ready` status.

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts convex/queuedTranscript.test.ts convex/shared/sourceText.test.ts`. The first result reports `queued: true` with a workflow ID. The duplicate and a blank submission report `queued: false`. Exactly one completed attempt exists for the original Source. The provider mock ran once for it. The URL control also completes once.

## Test plan

The workflow and queue tests must preserve pending capture. Run `APP_ENV=test vp test convex/transcriptCapture.test.ts convex/operatorExtraction.test.ts scripts/lib/operator-extraction.test.ts` too. Retain the real text-quality tests in `convex/shared/sourceText.test.ts`. Test the workflow with a short or unusable row and an action stub returning `skipped: true`, not a paid model. A usable raw-text row still reaches admission once. Restore timers, identity stubs and console spies.

## Done criteria

- [ ] The registered queue fixture dispatches one extraction for a new transcript, none for a duplicate or blank submission, with generation retries still off.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 028 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the actual deployment contract requires replaying a different workflow step order, if the queue fixture reaches a real provider or bypasses the public writer check, or if the failing example contains both a description and a transcript. Mixed-input precedence needs a separate decision covering hashing, passage indexing and extraction together.

## Maintenance notes

Keep admission as the sole text-quality check. A successful enqueue confirms scheduling, not a paid attempt. Test new input fields through the same registered queue path.
