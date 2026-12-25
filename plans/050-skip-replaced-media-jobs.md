# Plan 050: Do not requeue a media job that a newer one replaced

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/operationFailures.ts convex/mediaJobsRecovery.test.ts convex/mediaJobs.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

When a media job fails, a person can ask for the same work again, which creates a new job. The failure record of the old job stays open. If someone later approves its retry, the old job goes back into the queue beside the new one. The same audio is then rendered twice, and for a hosted voice it is paid for twice.

## Current state

`mediaJobs.enqueue` prevents two active jobs with the same input. The retry does not go through it. It checks only the old job's own status:

`convex/operationFailures.ts:546-560`

```ts
    if (failure.target.kind === "audioUpload") {
      const job = await ctx.db.get(failure.target.jobId);
      if (job?.status === "done") {
        await finishRecovery(ctx, failureId, true);
        return true;
      }
      // An active job already has an owner. Never steal its lease.
      if (job?.status !== "parked" && job?.status !== "failed") return false;
      await ctx.db.patch(job._id, {
        status: "queued",
        finishedAt: undefined,
        error: undefined,
      });
      await ctx.db.patch(failureId, {
        status: "recovering",
```

`convex/operationFailures.ts` is at its size limit, so a helper must move out to make room.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/mediaJobsRecovery.test.ts convex/mediaJobs.test.ts convex/mediaJobsRendererClaims.test.ts convex/mediaJobsNarration.test.ts convex/sourceRecovery.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/mediaJobRecovery.ts`: create.
- `convex/operationFailures.ts` (baselined; gets smaller).
- `convex/mediaJobsRecovery.test.ts`: three new tests, five cases.
- `docs/pipeline-recovery.md`: one sentence.

### Out of scope and constraints

Do not change `enqueue`, the dedupe key, leases, the retry approval, the 60-second recheck or the constraint rules. Do not cancel or delete jobs.

## Git workflow

Use the assigned implementation branch or `advisor/050-skip-replaced-media-jobs`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): do not requeue a replaced media job`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing test

`convex/mediaJobsRecovery.test.ts`

```diff
@@ line 142 @@
   );

+  test.each(["queued", "claimed", "done"] as const)(
+    "a retry leaves a newer identical job that is %s alone",
+    async (status) => {
+      const { t, jobId, failureId } = await approvedMediaRecovery();
+      await t.run((ctx) => ctx.db.patch(jobId, { status: "parked" }));
+      const newer = await t.mutation(internal.mediaJobs.enqueue, {
+        input: probe,
+      });
+      expect(newer.created).toBe(true);
+      await t.run(async (ctx) => {
+        await ctx.db.patch(newer.jobId, { status });
+        await ctx.db.patch(failureId, { status: "retrying", attempts: 1 });
+      });
+      await t.mutation(internal.operationFailures.dispatch, {
+        failureId,
+        attempt: 1,
+      });
+      const jobs = await t.run((ctx) => ctx.db.query("mediaJobs").collect());
+      expect(jobs.map((job) => job.status)).toEqual(["parked", status]);
+      expect((await t.run((ctx) => ctx.db.get(failureId)))?.status).toBe(
+        "resolved",
+      );
+    },
+  );
+
+  test("two identical parked jobs are retried as one", async () => {
+    const { t, jobId, failureId } = await approvedMediaRecovery();
+    await t.run((ctx) => ctx.db.patch(jobId, { status: "parked" }));
+    const newer = await t.mutation(internal.mediaJobs.enqueue, {
+      input: probe,
+    });
+    const newerFailureId = await t.run(async (ctx) => {
+      await ctx.db.patch(newer.jobId, { status: "parked" });
+      await ctx.db.patch(failureId, { status: "retrying", attempts: 1 });
+      const { _id, _creationTime, ...failure } = (await ctx.db.get(failureId))!;
+      return await ctx.db.insert("operationFailures", {
+        ...failure,
+        operationId: `media:${newer.jobId}`,
+        target: { kind: "audioUpload", jobId: newer.jobId },
+      });
+    });
+    for (const id of [failureId, newerFailureId])
+      await t.mutation(internal.operationFailures.dispatch, {
+        failureId: id,
+        attempt: 1,
+      });
+    const jobs = await t.run((ctx) => ctx.db.query("mediaJobs").collect());
+    expect(jobs.map((job) => job.status)).toEqual(["queued", "parked"]);
+    expect((await t.run((ctx) => ctx.db.get(newerFailureId)))?.status).toBe(
+      "resolved",
+    );
+  });
+
+  test("a retry leaves its own active job alone", async () => {
+    const { t, failureId } = await approvedMediaRecovery();
+    await t.run((ctx) =>
+      ctx.db.patch(failureId, { status: "retrying", attempts: 1 }),
+    );
+    expect(
+      await t.mutation(internal.operationFailures.dispatch, {
+        failureId,
+        attempt: 1,
+      }),
+    ).toBe(false);
+    expect((await t.run((ctx) => ctx.db.get(failureId)))?.status).toBe(
+      "retrying",
+    );
+  });
+
   test("new media prerequisites block an already approved retry", async () => {
     const { t, jobId, failureId } = await approvedMediaRecovery();
```

**Verify.** `APP_ENV=test vp test convex/mediaJobsRecovery.test.ts`. Four of the five new cases fail: a job that another one replaced is `queued` again. The last one, "a retry leaves its own active job alone", passes already. It protects the existing status check, which the fix relies on.

### 2. Move the helper and add the check

`convex/mediaJobRecovery.ts` (new file)

```ts
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export function mediaRecoveryConstraint(job: Doc<"mediaJobs"> | null) {
  if (!job) return "Media job no longer exists";
  if (job.input.rendererVersion.startsWith("essay-"))
    return "Operator renderer must resume its retained local audio";
  if (
    /renderer version mismatch|checkpoint missing|checksum mismatch|over the .*upload cap|no handler for kind/i.test(
      job.error ?? "",
    )
  )
    return "Media prerequisites require operator review";
  return undefined;
}

/** For a parked or failed job: does another job with this input own the work? */
export async function replacedMediaJob(
  ctx: Pick<QueryCtx, "db">,
  job: Doc<"mediaJobs">,
): Promise<boolean> {
  for (const status of ["queued", "claimed", "done"] as const) {
    const other = await ctx.db
      .query("mediaJobs")
      .withIndex("by_dedupeKey_status", (q) =>
        q.eq("dedupeKey", job.dedupeKey).eq("status", status),
      )
      .first();
    if (other) return true;
  }
  return false;
}
```

`mediaRecoveryConstraint` moves without changes. The new check follows the rule in `enqueue`: any identical job that is queued, claimed or done owns the work, whether it is older or newer. It must stay below the check for an active job, or a job would count itself.

`convex/operationFailures.ts`

```diff
@@ line 1 @@
 import { v } from "convex/values";
 import { zodToConvex } from "convex-helpers/server/zod4";
+import { mediaRecoveryConstraint, replacedMediaJob } from "./mediaJobRecovery";
 import { internal } from "./_generated/api";
 import type { Doc, Id } from "./_generated/dataModel";
@@ line 323 @@
 }

-function mediaRecoveryConstraint(job: Doc<"mediaJobs"> | null) {
-  if (!job) return "Media job no longer exists";
-  if (job.input.rendererVersion.startsWith("essay-"))
-    return "Operator renderer must resume its retained local audio";
-  if (
-    /renderer version mismatch|checkpoint missing|checksum mismatch|over the .*upload cap|no handler for kind/i.test(
-      job.error ?? "",
-    )
-  )
-    return "Media prerequisites require operator review";
-  return undefined;
-}
-
 async function extractionRecoveryConstraint(
   attempt: Doc<"extractionAttempts"> | null,
@@ line 552 @@
       // An active job already has an owner. Never steal its lease.
       if (job?.status !== "parked" && job?.status !== "failed") return false;
+      if (await replacedMediaJob(ctx, job)) {
+        await finishRecovery(ctx, failureId, true);
+        return true;
+      }
       await ctx.db.patch(job._id, {
         status: "queued",
```

**Verify.** All focused suites pass.

### 3. Describe it

In `docs/pipeline-recovery.md`, put this sentence at the start of the paragraph that begins "Each supported media recovery requeue grants one further leased execution.", before that sentence:

> If another job with the same input is already queued, claimed or done, an approved media retry closes its failure and requeues nothing.

## Test plan

The new test approves a retry after an identical job was created, once each for a newer job that is queued, claimed and done. The old job must stay parked, the newer one keeps its status, and the failure must be resolved. The second test has two identical parked jobs with approved retries: only the first is queued. The third keeps a job's own active run alone. Existing tests cover the normal retry and the constraints.

## Done criteria

- [ ] A retry whose work another job owns or has finished closes the failure and queues nothing.
- [ ] A retry with no other active or finished identical job behaves as before.
- [ ] Of two identical failed jobs, only one is queued again.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 050 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the index `by_dedupeKey_status` no longer exists.

## Maintenance notes

The check looks at `queued`, `claimed` and `done`. If a new active status is added to media jobs, add it here and in `enqueue`.
