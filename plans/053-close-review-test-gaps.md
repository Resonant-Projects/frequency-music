# Plan 053: Close the test gaps the reviewers found

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 475c935d..HEAD -- convex/workflows.ts convex/workflows.test.ts convex/queuedExtraction.test.ts convex/draftableCorrespondences.test.ts web/tests/ui/forms-fixture.tsx web/tests/ui/forms.spec.ts web/tests/auth/auth.spec.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests, and one small bug
- **Planned at**: commit `475c935d`, 2026-12-26. The maintainer approved the five items on 2026-12-26.

## Why this matters

Reviewers of #382, #392 and #393 pointed out three behaviors that no test protects. One sign-in test fails now and then on a slow CI machine. The batch extraction also reports a skipped Source as a success, so the stored counts can hide a batch in which every real attempt failed.

## Current state

- `convex/workflows.ts`, `batchExtractionWorkflow`: `extractQueuedSource` returns `{ skipped: true, reason }` without an error when a Source is too short, unchanged or already running. The loop ignores the result and records a success.
- `convex/queuedExtraction.test.ts` always pastes 80 words. #382 removed a rule that left texts under 100 characters waiting for ever; no test would notice if it came back.
- `convex/agentDrafts.ts`, `listDraftableCorrespondences`: after 500 rows of one status the scan stops, warns and goes on with the next status. The tests use 151 rows.
- `web/tests/ui/forms.spec.ts`: "a recap saves a picked status first" checks only that a save started. The recap callback of the fixture is empty.
- `web/tests/auth/auth.spec.ts`: the first test needs to look at the page within 300 ms after the fake Clerk starts to load. On a slow machine the app is already there.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Focused tests | `APP_ENV=test vp test convex/workflows.test.ts convex/queuedExtraction.test.ts convex/draftableCorrespondences.test.ts` | All pass after the fix |
| Types | `vp run typecheck` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |
| Sign-in tests | `(cd web && vpx playwright test -c tests/auth/playwright.config.ts --workers=1)` | 6 pass |
| Form tests | `(cd web && vpx playwright test -c playwright.ui.config.ts forms.spec.ts --workers=1)` | 11 pass |

If Chromium is missing, run `(cd web && vpx playwright install chromium)`. If the generated styles are missing, run `(cd web && vpx panda codegen && vpx panda cssgen)`.

## Scope

Only modify the seven files in the steps below and your status row in `plans/README.md`. Keep every file under 20,000 bytes or its recorded baseline. Never raise or bypass the baseline.

### Out of scope

Do not change `countBatchExtractionOutcomes`, `recordBatchExtractionOutcome`, the scan limit, the campaign form or the fake Clerk. Do not change or remove an existing assertion: the steps only add to them.

## Git workflow

Use the assigned branch or `advisor/053-close-review-test-gaps`. Two commits: `fix(convex): do not count skipped Sources as extracted` for step 1, and `test: cover the gaps found in review` for the rest. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Do not count a skipped Source

Add the tests first.

`convex/workflows.test.ts`

```diff
@@ line 1 @@
 import { describe, expect, test, vi } from "vite-plus/test";
 import { getFunctionName } from "convex/server";
 import type { WorkflowCtx } from "@convex-dev/workflow";
 import {
+  batchExtractionWorkflow,
   countBatchExtractionOutcomes,
   fullPipelineWorkflow,
 } from "./workflows";

@@ line 33 @@
     });
   });
 });

+test.each([
+  [["skipped", "ok", "error"], { attempted: 2, succeeded: 1, failed: 1 }],
+  [["skipped", "error"], { attempted: 1, succeeded: 0, failed: 1 }],
+  [["skipped", "skipped"], { attempted: 0, succeeded: 0, failed: 0 }],
+])("a batch of %j counts no skipped Source", async (results, counts) => {
+  vi.spyOn(console, "log").mockImplementation(() => {});
+  vi.spyOn(console, "error").mockImplementation(() => {});
+  const runMutation = vi.fn(async (_ref: unknown, _args: unknown) => null);
+  const ctx = {
+    runQuery: async () => results.map((_, i) => ({ _id: `source-${i}` })),
+    runAction: async (_ref: unknown, args: { sourceId: string }) => {
+      const result = results[Number(args.sourceId.at(-1))];
+      if (result === "error") throw new Error("provider unavailable");
+      return result === "ok"
+        ? { success: true }
+        : { skipped: true, reason: "too short" };
+    },
+    runMutation,
+  };
+  try {
+    const { handler } = batchExtractionWorkflow as unknown as {
+      handler: (ctx: WorkflowCtx, args: object) => Promise<void>;
+    };
+    await handler(ctx as unknown as WorkflowCtx, {});
+    expect(runMutation).toHaveBeenCalledTimes(1);
+    expect(runMutation.mock.calls[0]![1]).toEqual({
+      ...counts,
+      allFailed: counts.attempted > 0 && counts.succeeded === 0,
+    });
+  } finally {
+    vi.restoreAllMocks();
+  }
+});
+
 test("the full pipeline disables extraction retries and continues independent work", async () => {
   const runQuery = vi.fn(async (ref) =>
     getFunctionName(ref) === "sourceReads:listByStatus"
       ? [{ _id: "source-a" }, { _id: "source-b" }]
```

**Verify.** `APP_ENV=test vp test convex/workflows.test.ts` exits 1: the three new cases fail.

`convex/workflows.ts`

```diff
@@ line 87 @@

     const outcomes: boolean[] = [];
     for (const source of sources) {
       try {
-        await ctx.runAction(
+        const outcome = await ctx.runAction(
           internal.extract.extractQueuedSource,
           { sourceId: source._id, model: args.model },
           { retry: false },
         );
-
+        if ("skipped" in outcome) {
+          console.log(`Skipped source ${source._id}: ${outcome.reason}`);
+          continue;
+        }
         outcomes.push(true);
       } catch (e) {
         outcomes.push(false);
         console.error("Failed to extract source", source._id, e);
```

**Verify.** The same command exits 0. A skipped Source is not an attempt: it adds to no count, so a batch of one failure and one skip now reports that every attempt failed.

### 2. Cover the short paste and the scan limit

`convex/queuedExtraction.test.ts`

```diff
@@ line 72 @@
   expect(provider.prompts).toHaveLength(1);
   expect(await attempts()).toHaveLength(1);
 });

+test("a very short paste is marked as missing text, not left waiting", async () => {
+  const { t, writer, drain, attempts } = await setup();
+  await writer.action(api.sources.createFromUrlAndQueue, {
+    url: "https://example.org/short",
+    rawText: "Too short to extract.",
+  });
+  await drain();
+  const source = await t.run((ctx) => ctx.db.query("sources").first());
+  expect(source).toMatchObject({
+    status: "review_needed",
+    blockedReason: "no_text",
+  });
+  expect(await attempts()).toEqual([]);
+  expect(provider.prompts).toEqual([]);
+});
+
 test("a pasted transcript is extracted without raw text", async () => {
   const { t, writer, drain } = await setup();
   await writer.action(api.sources.createFromYouTubeAndQueue, {
     url: video,
```

`convex/draftableCorrespondences.test.ts`

```diff
@@ line 1 @@
 import { convexTest } from "convex-test";
-import { expect, test } from "vite-plus/test";
+import { expect, test, vi } from "vite-plus/test";
 import { modules } from "../harness/modules";
 import { internal } from "./_generated/api";
 import type { MutationCtx } from "./_generated/server";
 import schema from "./schema";
@@ line 112 @@
     expect(rows).toHaveLength(1);
     expect(JSON.stringify(rows)).toContain(open);
   },
 );
+
+test("a full scan of evidenced rows does not stop the conjectured ones", async () => {
+  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
+  const t = convexTest(schema, modules);
+  const open = await t.run(async (ctx) => {
+    const { claimId, ...pair } = await seedPair(ctx);
+    const insert = (index: number, status: "evidenced" | "conjectured") =>
+      ctx.db.insert("correspondences", {
+        ...pair,
+        pairKey: `pair-${index}`,
+        statement: `statement ${index}`,
+        rationaleMd: "r",
+        // A row without evidence can never be drafted, but it is scanned.
+        evidence:
+          status === "conjectured"
+            ? [{ claimId, stance: "supports", addedBy: "agent", addedAt: 1 }]
+            : [],
+        status,
+        createdBy: "system",
+        createdAt: 1,
+        updatedAt: 1,
+      });
+    for (let i = 0; i < 501; i++) await insert(i, "evidenced");
+    return await insert(501, "conjectured");
+  });
+  const rows = await t.query(
+    internal.agentDrafts.listDraftableCorrespondences,
+    {},
+  );
+  expect(rows.map((row) => row.correspondenceId)).toEqual([open]);
+  expect(warn.mock.calls).toEqual([
+    ["Draftable scan stopped at its limit: evidenced"],
+  ]);
+  warn.mockRestore();
+});
```

**Verify.** Both files pass. Then prove that each test can fail, and undo each edit afterwards:

- In `extractSourceWorkflow`, change the check for missing text to `if (!source.rawText || source.rawText.length < 100) {`: the short paste test fails.
- In `listDraftableCorrespondences`, make the limit end the whole search instead of one status: the scan test fails.

### 3. Prove that the recap waits for the save

`web/tests/ui/forms-fixture.tsx`

```diff
@@ line 94 @@
             setCampaignVersion((version) => version + 1);
           });
           await heldSave;
         }}
-        onCreateRecap={async () => {}}
+        onCreateRecap={async (id) => {
+          setCalls((previous) => [
+            ...previous,
+            { name: "campaigns:recap", args: { id } },
+          ]);
+        }}
         onSave={async (args) => {
           setCalls((previous) => [
             ...previous,
             { name: "campaigns:update", args },
```

`web/tests/ui/forms.spec.ts`

```diff
@@ line 154 @@
   await expect(page.getByLabel("Status")).toHaveValue("active");
 });

 test("a recap saves a picked status first", async ({ page }) => {
+  await page.getByRole("button", { name: "Hold campaign saves" }).click();
   await page.getByLabel("Status").selectOption("completed");
   await page.getByRole("button", { name: /recap|summary/i }).click();
   await expect
     .poll(async () => (await calls(page)).map((call) => call.args.status))
     .toEqual(["completed"]);
+  const names = async () => (await calls(page)).map((call) => call.name);
+  expect(await names()).toEqual(["campaigns:update"]);
+  await page.getByRole("button", { name: "Finish campaign save" }).click();
+  await expect.poll(names).toEqual(["campaigns:update", "campaigns:recap"]);
 });
```

**Verify.** The form tests pass. In `handleCreateRecap` of `web/src/routes/weekly-turns.tsx`, replace the line that awaits `saveCampaign()` with `if (unsaved) void saveCampaign();`: the recap test fails. Undo the edit.

### 4. Stop the clock in the sign-in test

`web/tests/auth/auth.spec.ts`

```diff
@@ line 44 @@

 test("signed-in user sees the app and Convex gets the convex template token", async ({
   page,
 }) => {
+  await page.clock.install({ time: 0 });
+  await page.clock.pauseAt(1000);
   await page.goto(fixtureUrl("signed-in"));
   // While clerk-js loads, neither the app nor the sign-in notice shows.
+  await expect
+    .poll(async () => (await fixtureLog(page)).clerk.loadOptions.length)
+    .toBe(1);
   await expect(page.getByRole("heading")).toHaveCount(0);
+  await page.clock.resume();
   await expect(
     page.getByRole("heading", { name: "Protected content" }),
   ).toBeVisible();
   await expect(page.getByTestId("user")).toHaveText("user_fixture");
```

The page's timers stand still until `resume()`, so the check no longer depends on the speed of the machine.

**Verify.** The sign-in tests pass with `--repeat-each=5`. Then change the 300 in `web/tests/auth/clerk-fixture.ts` to 0, which is what a slow machine amounts to: the test still passes, and the version from `git show HEAD:web/tests/auth/auth.spec.ts` fails. Undo both.

## Done criteria

- [ ] Every new check was seen to fail when its behavior is broken, and all of these edits are undone.
- [ ] The sign-in and form tests pass.
- [ ] The focused suites pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0.
- [ ] `git status --short` shows no unrelated edits. `node scripts/check-file-tokens.mjs` and `git diff --cached --check` exit 0 on the staged candidate before any commit.
- [ ] The 053 status row in `plans/README.md` is updated unless the dispatcher maintains it. The required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) is complete unless it is assigned to the dispatcher. Without a complete, current review the work is not done: report it.

## STOP conditions

Stop for conflicting drift, an out-of-scope change, an existing assertion that must change, or a check that fails again after one reasonable correction. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

## Maintenance notes

The batch counts start to be right after the next backend deploy. Old values stay until the next batch runs.
