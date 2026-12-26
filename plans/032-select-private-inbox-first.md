# Plan 032: Show the right private Sources first in the inbox

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 145e46e4..HEAD -- convex/inbox.ts convex/schema.ts convex/shared docs/inbox-logic.md docs/schema.md docs/feature-map/research.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `145e46e4`, 2026-12-26. Replaces the version of 2026-12-12, which was larger. The maintainer approved this simpler form on 2026-12-26.

## Why this matters

`/display` shows the first 24 rows of the inbox. The query reads a limited number of the oldest Sources in each status and only then drops the ones that are not private. With enough older public Sources in one status, a private Source that needs work never appears. A blocked Source, which should come first, is hidden in the same way by older ones that are not blocked.

## Current state

`convex/inbox.ts`, query `list`:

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

`docs/inbox-logic.md` defines the order: private Sources only, blocked first, then by status (`ingested`, `text_ready`, then `extracted` and `review_needed` together), then the oldest `updatedAt`.

`blockedReason` is optional and has a fixed list of values, `SOURCE_BLOCKED_REASONS` in `convex/shared/statuses.ts`. One new index can therefore give every group in `updatedAt` order. `mergedStream` from `convex-helpers/server/stream` (installed, 0.1.136) merges several ranges of one index and reads each of them one row at a time.

`convex/schema.ts` is 46,790 bytes and may not pass 46,799, so two validators must move out to make room.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Focused tests | `APP_ENV=test vp test convex/inboxSelection.test.ts convex/sourceRecovery.test.ts convex/pdfCapture.test.ts convex/pdfCaptureLifecycle.test.ts convex/readerQueryTier1.test.ts harness/dashboard.harness.test.ts` | All pass after the fix |
| Types | `vp run typecheck` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/inboxSelection.test.ts` and `convex/shared/recipeFields.ts`: create.
- `convex/inbox.ts` and `convex/schema.ts` (baselined; gets smaller).
- `docs/schema.md`, `docs/inbox-logic.md` and `docs/feature-map/research.md`: one line each.

### Out of scope

No stored rank, new field, data migration or change to any code that writes Sources. Do not change `counts`, the returned fields, the next-action text or the other `sources` indexes: other queries use them.

## Git workflow

Use the assigned branch or `advisor/032-select-private-inbox-first`. One logical change with its tests, for example `fix(inbox): select private and blocked Sources before the row limit`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the tests

`convex/inboxSelection.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { describe, expect, test } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";
import {
  SOURCE_BLOCKED_REASONS,
  type SourceBlockedReason,
  type SourceStatus,
} from "./shared/statuses";

type Row = {
  title: string;
  status: SourceStatus;
  updatedAt: number;
  visibility?: "private" | "followers" | "public";
  blockedReason?: SourceBlockedReason;
};

async function inboxTitles(rows: Row[], limit?: number) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const row of rows)
      await ctx.db.insert("sources", {
        type: "url",
        dedupeKey: `url:example.org/${row.title}`,
        visibility: "private",
        createdBy: "system",
        createdAt: 1,
        ...row,
      });
  });
  const inbox = await t
    .withIdentity({ subject: "reader" })
    .query(api.inbox.list, { limit });
  return inbox.map((source) => source.title);
}

describe("inbox selection", () => {
  test("older public and follower Sources do not hide a private one", async () => {
    const shared: Row[] = [1, 2, 3].map((updatedAt) => ({
      title: `shared ${updatedAt}`,
      status: "ingested",
      updatedAt,
      visibility: updatedAt === 2 ? "followers" : "public",
    }));
    const mine: Row = { title: "private", status: "ingested", updatedAt: 4 };
    expect(await inboxTitles([...shared, mine], 1)).toEqual(["private"]);
  });

  test("older unblocked Sources do not hide a newer blocked one", async () => {
    const ready: Row[] = [1, 2, 3, 4].map((updatedAt) => ({
      title: `ready ${updatedAt}`,
      status: "text_ready",
      updatedAt,
    }));
    const blocked: Row = {
      title: "blocked",
      status: "text_ready",
      updatedAt: 5,
      blockedReason: "ai_error",
    };
    expect(await inboxTitles([...ready, blocked], 2)).toEqual([
      "blocked",
      "ready 1",
    ]);
  });

  test("blocked first, then by status priority, then oldest first", async () => {
    const rows: Row[] = [
      { title: "review 3", status: "review_needed", updatedAt: 3 },
      { title: "extracted 4", status: "extracted", updatedAt: 4 },
      { title: "extracted 2", status: "extracted", updatedAt: 2 },
      { title: "text_ready 1", status: "text_ready", updatedAt: 1 },
      { title: "ingested 6", status: "ingested", updatedAt: 6 },
      { title: "ingested 5", status: "ingested", updatedAt: 5 },
      {
        title: "blocked review 8",
        status: "review_needed",
        updatedAt: 8,
        blockedReason: "duplicate",
      },
      {
        title: "blocked extracted 7",
        status: "extracted",
        updatedAt: 7,
        blockedReason: "needs_tagging",
      },
      {
        title: "blocked text_ready 9",
        status: "text_ready",
        updatedAt: 9,
        blockedReason: "ai_error",
      },
      { title: "extracting", status: "extracting", updatedAt: 1 },
      { title: "triaged", status: "triaged", updatedAt: 1 },
      { title: "archived", status: "archived", updatedAt: 1 },
    ];
    const expected = [
      "blocked text_ready 9",
      "blocked extracted 7",
      "blocked review 8",
      "ingested 5",
      "ingested 6",
      "text_ready 1",
      "extracted 2",
      "review 3",
      "extracted 4",
    ];
    expect(await inboxTitles(rows)).toEqual(expected);
    expect(await inboxTitles(rows, 5)).toEqual(expected.slice(0, 5));
    expect(await inboxTitles(rows, 0)).toEqual([]);
  });

  test("a limit that is not a whole number still limits the rows", async () => {
    const rows = [1, 2, 3].map(
      (updatedAt): Row => ({
        title: `ready ${updatedAt}`,
        status: "text_ready",
        updatedAt,
      }),
    );
    expect(await inboxTitles(rows, 1.5)).toEqual(["ready 1"]);
    expect(await inboxTitles(rows, Number.NaN)).toEqual([]);
  });

  test("Sources with any blocked reason are listed oldest first", async () => {
    const rows = SOURCE_BLOCKED_REASONS.map(
      (blockedReason, index): Row => ({
        title: blockedReason,
        status: "ingested",
        updatedAt: SOURCE_BLOCKED_REASONS.length - index,
        blockedReason,
      }),
    );
    expect(await inboxTitles(rows)).toEqual(
      SOURCE_BLOCKED_REASONS.toReversed(),
    );
  });
});
```

**Verify.** `APP_ENV=test vp test convex/inboxSelection.test.ts` exits 1 with 3 failed and 2 passed. The first test returns `[]` and the second `ready 1` and `ready 2`. The test for limits that are not whole numbers fails because Convex rejects `NaN`. The other two already pass and protect the order.

### 2. Make room and add the index

`convex/shared/recipeFields.ts` (new file). The two validators move without changes:

```ts
// Pure cross-runtime contract module: imported by convex functions, web, and
// scripts. May import only convex/values, convex-helpers/validators, or zod —
// never convex/server or ./_generated/*.
import { v } from "convex/values";

// Machine-verification result attached to a recipe by the plan-05 verifier.
export const recipeVerificationValidator = v.object({
  passed: v.boolean(),
  checks: v.array(
    v.object({
      name: v.string(),
      passed: v.boolean(),
      detail: v.optional(v.string()),
    }),
  ),
  notes: v.optional(v.string()),
  artifacts: v.array(v.string()),
  verifiedAt: v.number(),
});

export const recipeStarterKitValidator = v.object({
  generatedAt: v.number(),
  path: v.string(),
  manifest: v.array(v.string()),
});
```

`convex/schema.ts`

```diff
@@ line 27 @@
 import { hypothesisCandidateRowValidator } from "./shared/hypothesisTournament";
+import {
+  recipeStarterKitValidator,
+  recipeVerificationValidator,
+} from "./shared/recipeFields";
 import { renderPlanSnapshotValidator } from "./shared/renderPlan";
@@ line 45 @@
 export {
+  recipeStarterKitValidator,
+  recipeVerificationValidator,
+} from "./shared/recipeFields";
+export {
   agentDraftHypothesisPayloadValidator,
@@ line 233 @@

-// Machine-verification result attached to a recipe by the plan-05 verifier.
-export const recipeVerificationValidator = v.object({
-  passed: v.boolean(),
-  checks: v.array(
-    v.object({
-      name: v.string(),
-      passed: v.boolean(),
-      detail: v.optional(v.string()),
-    }),
-  ),
-  notes: v.optional(v.string()),
-  artifacts: v.array(v.string()),
-  verifiedAt: v.number(),
-});
-
-export const recipeStarterKitValidator = v.object({
-  generatedAt: v.number(),
-  path: v.string(),
-  manifest: v.array(v.string()),
-});
-
 // Provenance stamped on hypotheses/recipes created by promoting an agent draft.
@@ line 561 @@
     .index("by_status_updatedAt", ["status", "updatedAt"])
+    // Inbox order: each tier is an equality range in updatedAt order.
+    .index("by_visibility_status_blockedReason_updatedAt", [
+      "visibility",
+      "status",
+      "blockedReason",
+      "updatedAt",
+    ])
     // Scout capture backlog: ingested URL Sources, least recently touched first.
```

**Verify.** `stat -c %s convex/schema.ts` prints 46799 or less (46,684 expected).

### 3. Select in inbox order

`convex/inbox.ts`

```diff
@@ line 1 @@
 import { v } from "convex/values";
+import { mergedStream, stream } from "convex-helpers/server/stream";
 import { currentExtractions } from "./extractions";
 import type { Doc } from "./_generated/dataModel";
+import type { DatabaseReader } from "./_generated/server";
 import { readStat } from "./dashboard";
@@ line 6 @@
 import { readsPdfText } from "./shared/pdfCapture";
-import { isMissingTextBlock } from "./shared/statuses";
+import schema from "./schema";
+import { isMissingTextBlock, SOURCE_BLOCKED_REASONS } from "./shared/statuses";
 import { publicSource, sourceReturnValidator } from "./validators";

-type InboxStatus = "ingested" | "text_ready" | "extracted" | "review_needed";
-
-const statusPriority: Record<InboxStatus, number> = {
-  ingested: 0,
-  text_ready: 1,
-  extracted: 2,
-  review_needed: 2,
-};
+// Statuses in one group have the same priority.
+const STATUS_PRIORITY = [
+  ["ingested"],
+  ["text_ready"],
+  ["extracted", "review_needed"],
+] as const;
+
+/** Private Sources in the order of docs/inbox-logic.md, at most `limit`. */
+async function selectInboxSources(db: DatabaseReader, limit: number) {
+  const selected: Doc<"sources">[] = [];
+  for (const reasons of [SOURCE_BLOCKED_REASONS, [undefined]]) {
+    for (const statuses of STATUS_PRIORITY) {
+      if (selected.length >= limit) return selected;
+      const oldestFirst = mergedStream(
+        statuses.flatMap((status) =>
+          reasons.map((blockedReason) =>
+            stream(db, schema)
+              .query("sources")
+              .withIndex("by_visibility_status_blockedReason_updatedAt", (q) =>
+                q
+                  .eq("visibility", "private")
+                  .eq("status", status)
+                  .eq("blockedReason", blockedReason),
+              ),
+          ),
+        ),
+        ["updatedAt"],
+      );
+      selected.push(...(await oldestFirst.take(limit - selected.length)));
+    }
+  }
+  return selected;
+}

@@ line 84 @@
-    const limit = ctx.readLimit(args.limit ?? 30);
+    // A stream's `take` stops only at a whole number.
+    const limit = Math.floor(ctx.readLimit(args.limit ?? 30)) || 0;
-    const statuses: InboxStatus[] = [
-      "ingested",
-      "text_ready",
-      "extracted",
-      "review_needed",
-    ];
-
-    let candidates: Doc<"sources">[] = [];
-
-    for (const status of statuses) {
-      const rows = await ctx.db
-        .query("sources")
-        .withIndex("by_status_updatedAt", (q) => q.eq("status", status))
-        .order("asc")
-        .take(limit * 2);
-
-      candidates = candidates.concat(
-        rows.filter((row) => row.visibility === "private"),
-      );
-    }
-
-    const deduped = Array.from(
-      new Map(candidates.map((s) => [s._id, s])).values(),
-    );
-
-    deduped.sort((a, b) => {
-      const blockedDelta =
-        Number(Boolean(b.blockedReason)) - Number(Boolean(a.blockedReason));
-      if (blockedDelta !== 0) return blockedDelta;
-
-      const ap = statusPriority[a.status as InboxStatus] ?? 99;
-      const bp = statusPriority[b.status as InboxStatus] ?? 99;
-      if (ap !== bp) return ap - bp;
-
-      return a.updatedAt - b.updatedAt;
-    });
-
-    const selected = deduped.slice(0, limit);
+    const selected = await selectInboxSources(ctx.db, limit);

```

**Verify.** The focused tests pass, including the 5 new ones. Then replace the new `limit` line with the old one: the test for limits that are not whole numbers must fail with all three rows. Undo that edit.

### 4. Describe it

- In the `sources` index list of `docs/schema.md`, change the line for `by_status_updatedAt` to end after its fields (remove `// Inbox queries`). Add after it: ``- `by_visibility_status_blockedReason_updatedAt (visibility, status, blockedReason, updatedAt)` // Inbox order``
- In `docs/inbox-logic.md`, add under the sort list: `The row limit applies after this order, so Sources that are not private or not blocked never hide one that is.`
- In row R09 of `docs/feature-map/research.md`, delete the sentence that starts "Planned, not shipped:" (plan 032).

## Done criteria

- [ ] Older public or follower Sources do not hide a private one, and older unblocked Sources do not hide a blocked one.
- [ ] The existing inbox tests pass without changes.
- [ ] The focused suites pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0.
- [ ] `git status --short` shows no unrelated edits. `node scripts/check-file-tokens.mjs` and `git diff --cached --check` exit 0 on the staged candidate before any commit.
- [ ] The 032 status row in `plans/README.md` is updated unless the dispatcher maintains it. The required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) is complete unless it is assigned to the dispatcher. Without a complete, current review the work is not done: report it.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change, an existing assertion that must change, or a check that fails again after one reasonable correction. No secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a Source can be blocked with a reason that is not in `SOURCE_BLOCKED_REASONS`.

## Maintenance notes

The new index is built at the next deploy; the operator checks that it is ready. The query reads whole Sources, so about 16 of them with 1 MB of text each at the front of the queue could pass Convex's read limit. The maintainer accepted that on 2026-12-26. A new blocked reason is included by itself, because the query uses the shared list.
