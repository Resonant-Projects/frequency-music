# Plan 058: Mark an agent run as failed when all its model judgments failed

> **Executor instructions.** Read this plan before editing. Run each check in order. Stop on unexpected results as specified below. Fix lint, format and type errors in your own code without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat c4952c38..HEAD -- agent/src/graphs agent/src/state agent/tests` and `git status --short`. If a file in scope changed, compare it with the excerpts below. Stop if they conflict.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW. It changes the final status and the first words of a summary. It changes no model call and no research data.
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `c4952c38`, 2027-01-01. Keith approved it on the [review page](https://44o9mnsw3vok.postplan.dev/v/1) on 2027-01-01 with these answers: all four agents follow the rule, with the scout's planner and the drafter, and the test in step 5 changes exactly as shown there.
- **Tried first**: on 2027-01-01 in a throwaway copy at `c4952c38`. All 523 existing agent tests passed except the one in step 5, and it passed with that edit. All 19 new tests passed. The case "one pair exists already" failed when the old count was put back.

## Why this matters

From 28 December 2026 to 1 January 2027 the Anthropic account had no credit. Every model call was refused with HTTP 400. The worker's agents caught each refusal, went on, and marked their runs `completed`. The runs page looked healthy for four days while nothing was judged. A run must be `failed` when all its model judgments failed, or when a model error stopped its plan or its draft.

## Current state

`agent/src/graphs/shared/judge.ts` has `invokeJudgeOrError`. It catches a model error, appends one audit event with the redacted message, and returns `{ judgeError: { reason: "judge_error", message }, auditEvents }`. One bad answer must not stop a run, so this stays.

`agent/src/graphs/shared/audit.ts:63` ends a run:

```ts
export async function finalizeRunCompleted(
  callTool: ToolCaller,
  agentRunId: string | undefined,
  summary: string,
  traceUrl?: string,
): Promise<AgentAuditEvent<"error">[]> {
  if (!agentRunId) return [];
  try {
    await callTool("markAgentRunCompleted", {
```

There is no such function for a failed run. The tool exists: `markAgentRunFailed` takes `{ runId, summary?, error?, traceUrl? }` (`convex/shared/agentToolArgs.ts`). Its mutation sets the status, stores the summary and appends an `error` event with `error` in the payload. `agent/src/graphs/research-pipeline/nodes.ts:610` uses it already.

For these four graphs `TERMINAL_STATUS_OWNER` is `"graph"`: the graph's own `summarize` node sets the final status, and the runner does nothing after a normal end. Do not throw from `summarize`: the runner would then replace the summary with "Worker caught graph execution error".

**`correspondence-miner/nodes.ts:298`**

```ts
    const allJudgesFailed =
      state.decisions.length > 0 &&
      state.judgeErrorCount === state.decisions.length;
    const summary =
      state.candidates.length === 0
        ? "correspondence-miner completed: no candidates"
        : allJudgesFailed
          ? `correspondence-miner completed: zero judgments; ${state.judgeErrorCount} judge errors discarded`
```

This check has a second fault. `createJudgeLoopNode` skips the model for a pair that already has a correspondence, and still adds a decision (`decisions.push(stalePairVerdict(candidate))`, line 142). With one such pair the counts differ, and a total failure is reported as "0 accepted, 20 discarded".

**`evidence-hunter/nodes.ts:261`** has the same check on `state.judgments`. Every judgment there had a model call, so its count is right.

**`source-scout/nodes.ts:630`**

```ts
    // Like the other graphs, a model outage completes with a summary that
    // names it, rather than an apparently empty success.
    const plannerFailed = (state.plannerErrorCount ?? 0) > 0;
    const judged = state.judgments?.length ?? 0;
    const allJudgesFailed = judged > 0 && state.judgeErrorCount === judged;
    const summary =
      gapCount === 0
        ? "source-scout completed: no research gaps"
        : plannerFailed && !state.plannedQueries?.length
          ? `source-scout completed: query planning failed for ${gapCount} research gaps; no searches run (planner error)`
          : allJudgesFailed
            ? `source-scout completed: zero judgments; ${state.judgeErrorCount} judge errors discarded`
```

**`hypothesis-drafter/nodes.ts`** hides a model error as a refused draft. `createDraftNode` (line 327) returns `{ discarded: true, discardReason: generated.judgeError.message, … }`. `createSelfCheckNode` turns a model error into a verdict with `pass: false` and, on the second try, also returns `discarded: true`. `createSummarizeNode` (line 582) then writes "completed: discarded after self-check: 400 …".

The weekend pick (graph name `weekly-brief`) throws on a model error, so its run fails today. It needs no change.

Nothing in the application starts a failed run again. The runs page has a "Failed" filter and shows the summary and the events.

## Commands you will need

Run from the repository root on Node 26. For a new worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. Without that script, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| New tests | `cd agent && vp test tests/model-outage.test.ts` | All pass |
| Agent tests | `vp run test:agent` | All pass |
| Types | `vp run typecheck:agent` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 |

Never call a real model or the live backend. Do not run `worker`, `smoke:*` or `run:*` scripts.

## Scope

In scope:

- `agent/src/graphs/shared/audit.ts`
- `agent/src/graphs/{correspondence-miner,evidence-hunter,source-scout,hypothesis-drafter}/nodes.ts`
- `agent/src/state/{correspondenceMinerState,hypothesisDrafterState}.ts`
- `agent/tests/model-outage.test.ts` (create)
- `agent/tests/source-scout.test.ts` (only the two strings in step 5)
- `plans/058-fail-runs-on-model-outage.md` and its row in `plans/README.md`
- `plans/archive/ledger-wave-4.md` (create): the finished Wave 4 section moves there, because the index has no room for a new row under its size limit

Out of scope: `convex/`, `web/`, `agent/src/worker/`, `invokeJudgeOrError`, retries, model choice, the source-scout recapture branch, `transcript-capture`, `hypothesis-tournament`, `research-pipeline`, and the old runs in the database.

## Git workflow

Branch `advisor/058-fail-runs-on-model-outage`. One commit: `fix(agent): mark a run failed when all its model judgments failed`. Keep hooks on. No co-author or assistance lines. Do not push, open a pull request or build an image.

## Steps

### 1. Add `finalizeRunFailed`

In `agent/src/graphs/shared/audit.ts`, after `finalizeRunCompleted`:

```ts
export async function finalizeRunFailed(
  callTool: ToolCaller,
  agentRunId: string | undefined,
  summary: string,
  modelError?: string,
  traceUrl?: string,
): Promise<AgentAuditEvent<"error">[]> {
  if (!agentRunId) return [];
  try {
    await callTool("markAgentRunFailed", {
      runId: agentRunId,
      summary,
      error: {
        reason: "model_error",
        ...(modelError ? { message: modelError } : {}),
      },
      ...(traceUrl ? { traceUrl } : {}),
    });
    return [];
  } catch (error) {
    return await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "error",
      "Failed to mark run failed",
      { message: redactError(error) },
    );
  }
}
```

`modelError` is a message that `invokeJudgeOrError` redacted already. If the write fails, the run stays `running` and the stale-run sweep fails it later.

**Verify**: `vp run typecheck:agent` exits 0.

### 2. Miner and hunter

Keep the words "zero judgments; N judge errors discarded". Change only `completed` to `failed` in that branch.

Miner: add `alreadyExists?: true` to `MinerDecision`, set it in `stalePairVerdict`, and count only decisions without it:

```ts
    const judged = state.decisions.filter((d) => !d.alreadyExists).length;
    const allJudgesFailed = judged > 0 && state.judgeErrorCount === judged;
```

In both graphs, when `allJudgesFailed` is true, call `finalizeRunFailed` with the first `discardReason.message` in `state.decisions` (miner) or `state.judgments` (hunter). Else call `finalizeRunCompleted` as now.

**Verify**: `cd agent && vp test tests/correspondence-miner.test.ts tests/evidence-hunter.test.ts` passes with no edit to those files.

### 3. Scout

When the planner fails, `createPlanQueriesNode` uses fixed searches in its place, so "no searches run" is rare. The more probable case is that the planner failed and those searches found nothing to judge. Today that run is `completed` although its only model call failed. Make three cases a failure:

```ts
    const noModelCallWorked =
      gapCount > 0 && (allJudgesFailed || (plannerFailed && judged === 0));
```

- In the two existing summaries, change `completed` to `failed` and nothing else.
- Between them, add a branch for `plannerFailed && judged === 0`: `source-scout failed: query planning failed for ${gapCount} research gaps; the fallback searches found nothing to judge (planner error)`.

When `noModelCallWorked` is true, call `finalizeRunFailed` with the first `discardReason.message` in `state.judgments`. After a planner error there can be none: the state does not keep that message, and the run has an audit event with it.

A planner error stays `completed` when a judgment worked. Searches that find nothing after a good plan also stay `completed`. Delete the comment "Like the other graphs, a model outage completes with a summary that names it, rather than an apparently empty success.", which is no longer true.

**Verify**: `cd agent && vp test tests/source-scout.test.ts` fails in exactly one test, "names planner and total judge failures in the summary".

### 4. Drafter

Add `modelFailed` to `HypothesisDrafterAnnotation`, a boolean with the same `value` and `default` as `discarded`. Set it to `true` where `createDraftNode` returns on `generated.judgeError`. In `createSelfCheckNode`, set `modelFailed: checked.judgeError !== undefined` in the last return, the one with `discarded: true`. Change nothing in the revision path.

In `createSummarizeNode`, before the `state.discarded` branch, add:

```ts
        : state.modelFailed
          ? `hypothesis-drafter failed: model error: ${state.discardReason ?? "no message"}`
```

When that branch applies, call `finalizeRunFailed` with `state.discardReason`. A draft that the self-check refused stays `completed`. Three drafts that wait for review, no open correspondence, and a target that another run took also stay `completed`.

`nodes.ts` is 18,210 bytes and the limit is 20,000. Keep it below the limit.

**Verify**: `cd agent && vp test tests/hypothesis-drafter.test.ts` passes with no edit to that file.

### 5. Edit one existing test

In `agent/tests/source-scout.test.ts`, test "names planner and total judge failures in the summary", change two strings and nothing else. Keith approved this exact edit.

```diff
-      "source-scout completed: query planning failed for 1 research gaps; no searches run (planner error)",
+      "source-scout failed: query planning failed for 1 research gaps; no searches run (planner error)",
-      "source-scout completed: zero judgments; 2 judge errors discarded",
+      "source-scout failed: zero judgments; 2 judge errors discarded",
```

The file is 28,984 bytes and its size limit is 28,990. This edit makes it 6 bytes smaller. Put every new test in the new file.

**Verify**: `vp run test:agent` passes.

## Test plan

Create `agent/tests/model-outage.test.ts`. Use node factories with a fake `callTool` and a fake judge, as `agent/tests/correspondence-miner.test.ts` does. Let the failing judge throw `new Error("400 Your credit balance is too low to access the Anthropic API")`.

| Case | Expected |
|---|---|
| `finalizeRunFailed` with a run id | One `markAgentRunFailed` call with summary, `error.reason`, `error.message` and `traceUrl` |
| `finalizeRunFailed` with no run id | No call |
| `finalizeRunFailed` when the write throws `token=private` | No throw; an `error` event with `token=[REDACTED]` |
| Miner: judge loop and summary, every call fails | `markAgentRunFailed`, never `markAgentRunCompleted`; the message names the credit balance |
| Miner: one pair exists already, every other call fails | Same. This case fails on the old code |
| Miner: one call works, one fails | `markAgentRunCompleted` |
| Miner: every pair exists already | `markAgentRunCompleted` |
| Hunter: every call fails; one of two fails | Failed; completed |
| Scout: planner fails with no query; planner fails and the fallback finds nothing; every judgment fails | Failed, each |
| Scout: one of two judgments fails; planner fails and a judgment works; a good plan finds nothing | Completed, each |
| Drafter: the draft call fails | Failed |
| Drafter: the second self-check call fails | Failed |
| Drafter: the self-check refuses the draft twice | Completed |

Then undo step 2's `alreadyExists` change in your worktree, make sure that the second miner case fails, and restore it.

## Done criteria

- [ ] `APP_ENV=test vp run verify` exits 0, with the one exception named above.
- [ ] `git grep -n "completed: zero judgments\|completed: query planning failed" -- agent` returns nothing.
- [ ] `git diff --stat c4952c38..HEAD -- agent/tests` names only the new file and `source-scout.test.ts` with 2 changed lines.
- [ ] `git status --short` shows no file outside the scope.
- [ ] The `plans/README.md` row is updated. Add a section "Wave 7 (2027-01-01) at `c4952c38`" if it does not exist.

## STOP conditions

- The test in step 5 needs a change other than the two strings shown.
- Another existing test needs a change.
- A file in scope goes over its size limit.
- You need a change in `convex/` or in the worker's runner.

## Maintenance notes

- **Release**: the change works only after a new worker image is built and the cluster's image digest is raised. Keith approves that digest change. No backend deploy is needed.
- **After release**: no forced outage in production. The tests cover the failure. Look at the next daily miner run (05:00 UTC) and make sure that a normal run is still `completed`.
- A new graph that catches model errors must call `finalizeRunFailed` when none of its judgments worked.
- A run in which 19 of 20 calls failed stays `completed`. The miner's normal summary does not name its errors. That is left as it is.
- The runs of 28 December to 1 January keep their old status.
- Plan 059 covers the alert. This plan makes a failure visible on the runs page only.
