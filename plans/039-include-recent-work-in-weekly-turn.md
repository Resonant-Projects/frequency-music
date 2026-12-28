# Plan 039: Report this week's drafts in the Weekly Turn

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/weeklyBriefs.ts convex/campaigns.ts convex/crons.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none. Shares `convex/weeklyBriefs.ts` with 027, 031 and 037. Rebase, do not run in parallel
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Decisions made

1. **The Weekly Turn reports all new work of the week.** Keith decided this on 2026-12-25. It also holds when the active campaign has theses: work under them comes first in the list, then the other new work. The theses, the campaign text and the recommended actions stay those of the campaign.

## Why this matters

The Friday job writes a Weekly Turn from the last seven days of Hypotheses and recipes. One old Hypothesis with status `active` is enough to hide every new draft: the job then throws "No recent hypotheses or recipes found" and writes nothing. An active campaign with no theses has the same effect, and one with theses hides all new work outside them. New work starts as a draft, so as soon as one Hypothesis is active, or a campaign without theses is, a normal week fails. With neither, the job falls back to the newest twelve Hypotheses and works. Which case production is in was not checked.

## Current state

The job asks for its inputs through the recommended-actions context, which is meant for choosing what to do next and so prefers active work:

`convex/campaigns.ts:139-152`

```ts
async function loadFallbackHypotheses(
  db: DatabaseReader,
): Promise<Doc<"hypotheses">[]> {
  const active = await db
    .query("hypotheses")
    .withIndex("by_status_updatedAt", (q) => q.eq("status", "active"))
    .order("desc")
    .take(12);
  if (active.length > 0) return active;
  // When nothing is active (the common state while every hypothesis is still
  // a draft), fall back to the newest rows regardless of status so downstream
  // consumers — the weekly brief especially — still see this week's movement.
  return await db.query("hypotheses").order("desc").take(12);
}
```

With an active campaign, `loadScope` (`convex/campaigns.ts:186-194`) returns only the Hypotheses of its theses, and none if it has no theses. The job filters by date only afterwards:

`convex/weeklyBriefs.ts:777-792`

```ts
    loopReport,
  } = briefContext;
  const hypotheses = recommendationContext.hypotheses;
  const recipes = recommendationContext.recipes;
  const { recentHypotheses, recentRecipes, sourceIds } =
    selectRecentBriefInputs({
      hypotheses,
      recipes,
      cutoff,
    });

  if (recentHypotheses.length === 0 && recentRecipes.length === 0) {
    throw new Error(
      "No recent hypotheses or recipes found. Generate some first.",
    );
  }
```

`campaigns.ts` has about 100 free bytes, and other screens use its context, so the fix belongs beside the Weekly Turn.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/weeklyBriefWindow.test.ts convex/weeklyBriefs.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/weeklyBriefWindow.ts`: create.
- `convex/weeklyBriefWindow.test.ts`: create.
- `convex/weeklyBriefs.ts` (baselined at 38,687 bytes): one argument and one call.
- `convex/campaigns.ts` (baselined at 20,515 bytes): one comment, step 4.

### Out of scope and constraints

Do not change any code in `convex/campaigns.ts`, the recommended actions, the prompt, the cron or the error for a week with no new work. Do not generate a real Weekly Turn.

## Git workflow

Use the assigned implementation branch or `advisor/039-include-recent-work-in-weekly-turn`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): report this week's drafts in the Weekly Turn`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`convex/weeklyBriefWindow.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import schema from "./schema";
import { generateBriefCore, selectRecentBriefInputs } from "./weeklyBriefs";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 25);

beforeEach(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

async function setup(seed: (ctx: MutationCtx) => Promise<unknown>) {
  const t = convexTest(schema, modules);
  await t.run(seed);
  const cutoff = now - 7 * DAY;
  const { recommendationContext } = await t.query(
    internal.weeklyBriefs.loadBriefContext,
    { createdAfter: cutoff },
  );
  return selectRecentBriefInputs({ ...recommendationContext, cutoff });
}

function hypothesis(
  title: string,
  status: "draft" | "active",
  createdAt: number,
) {
  return {
    title,
    question: "q",
    hypothesis: "h",
    rationaleMd: "r",
    sourceIds: [],
    status,
    visibility: "private" as const,
    createdBy: "system" as const,
    createdAt,
    updatedAt: createdAt,
  };
}

function campaign(thesisIds: Id<"theses">[]) {
  return {
    title: "c",
    question: "q",
    status: "active" as const,
    visibility: "private" as const,
    thesisIds,
    createdBy: "system" as const,
    createdAt: now,
    updatedAt: now,
  };
}

test("an old active Hypothesis does not hide this week's drafts", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    await ctx.db.insert(
      "hypotheses",
      hypothesis("old", "active", now - 60 * DAY),
    );
    await ctx.db.insert("hypotheses", hypothesis("new", "draft", now));
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual(["new"]);
});

test("an active campaign without theses still reports this week's drafts", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    await ctx.db.insert("campaigns", campaign([]));
    await ctx.db.insert("hypotheses", hypothesis("new", "draft", now));
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual(["new"]);
});

test("a campaign with theses also reports new work outside them", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    const thesisId = await ctx.db.insert("theses", {
      title: "t",
      statement: "s",
      status: "active",
      visibility: "private",
      createdBy: "system",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("campaigns", campaign([thesisId]));
    await ctx.db.insert("hypotheses", hypothesis("outside", "draft", now));
    await ctx.db.insert("hypotheses", {
      ...hypothesis("inside", "draft", now),
      thesisId,
    });
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual([
    "inside",
    "outside",
  ]);
});

test("the weekly job asks for the rows of its own window", async () => {
  const runQuery = vi.fn().mockRejectedValue(new Error("stop here"));
  await expect(
    generateBriefCore({ runQuery } as unknown as ActionCtx, { daysBack: 7 }),
  ).rejects.toThrow("stop here");
  expect(runQuery.mock.calls[0]?.[1]).toEqual({ createdAfter: now - 7 * DAY });
});
```

**Verify.** `APP_ENV=test vp test convex/weeklyBriefWindow.test.ts` fails four times: the first three tests with "Unexpected field `createdAfter`", the fourth because the job passes `{}`. To see the fault itself, temporarily pass `{}` in place of `{ createdAfter: cutoff }`: the first two tests then get `[]` where they expect `["new"]`, and the third gets `["inside"]` without `"outside"`. Restore the argument.

### 2. Add the window

`convex/weeklyBriefWindow.ts` (new file)

```ts
import type { Doc } from "./_generated/dataModel";
import type { DatabaseReader } from "./_generated/server";

const RECENT_ROW_LIMIT = 20;

type BriefRows = {
  hypotheses: Doc<"hypotheses">[];
  recipes: Doc<"recipes">[];
};

function mergeById<Row extends { _id: string }>(first: Row[], more: Row[]) {
  const ids = new Set(first.map((row) => row._id));
  return [...first, ...more.filter((row) => !ids.has(row._id))];
}

/**
 * Recommendations stay on active work, but a Weekly Turn also reports what was
 * written in its window, whatever its status or Campaign.
 */
export async function withRecentRows<Context extends BriefRows>(
  db: Pick<DatabaseReader, "query">,
  context: Context,
  createdAfter?: number,
): Promise<Context> {
  if (createdAfter === undefined) return context;
  const [hypotheses, recipes] = await Promise.all([
    db
      .query("hypotheses")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", createdAfter))
      .order("desc")
      .take(RECENT_ROW_LIMIT),
    db
      .query("recipes")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", createdAfter))
      .order("desc")
      .take(RECENT_ROW_LIMIT),
  ]);
  return {
    ...context,
    hypotheses: mergeById(context.hypotheses, hypotheses),
    recipes: mergeById(context.recipes, recipes),
  };
}
```

### 3. Use it

`convex/weeklyBriefs.ts`

```diff
@@ line 728 @@
 // here (V8 runtime) and receives it over ctx.runQuery.
 export const loadBriefContext = internalQuery({
-  args: {},
+  args: { createdAfter: v.optional(v.number()) },
   returns: loadBriefContextReturnsValidator,
-  handler: async (ctx) => {
+  handler: async (ctx, { createdAfter }) => {
     const [recommendationContext, editorialSignals, loopReport] =
       await Promise.all([
@@ line 746 @@
             .take(10);
     return {
-      recommendationContext,
+      recommendationContext: await withRecentRows(
+        ctx.db,
+        recommendationContext,
+        createdAfter,
+      ),
       extraActiveTheses,
       editorialSignals,
@@ line 769 @@
   const briefContext: LoadBriefContext = await ctx.runQuery(
     internal.weeklyBriefs.loadBriefContext,
-    {},
+    { createdAfter: cutoff },
   );
   const {
```

Import `withRecentRows` from `./weeklyBriefWindow`.

**Verify.** Both focused suites pass. Then replace `{ createdAfter: cutoff }` with `{}` in `generateBriefCore` for one run: only the fourth test fails. Restore it.

### 4. Correct one comment

The fallback comment names the Weekly Turn as its main consumer, which is no longer right. Change only the comment.

`convex/campaigns.ts`

```diff
   // When nothing is active (the common state while every hypothesis is still
-  // a draft), fall back to the newest rows regardless of status so downstream
-  // consumers — the weekly brief especially — still see this week's movement.
+  // a draft), fall back to the newest rows regardless of status so consumers
+  // still see recent work. Weekly Turns also read their own window.
   return await db.query("hypotheses").order("desc").take(12);
```

**Verify.** `git diff -- convex/campaigns.ts` shows two changed comment lines and nothing else.

## Test plan

Three tests cover an old active Hypothesis beside a new draft, an active campaign with no theses, and one with a thesis beside new work outside it. The fourth checks that the job passes its window to the query: without it, removing that argument leaves every other test green. On the original code the first two return no rows and the third misses the outside draft. All pass with the change. `selectRecentBriefInputs` keeps its own date filter, so rows outside the window cannot enter.

## Done criteria

- [ ] A draft written this week reaches the Weekly Turn in all three cases.
- [ ] Recommended actions are the same as before for the same data.
- [ ] Removing the `createdAfter` argument in `generateBriefCore` makes a test fail.
- [ ] `convex/weeklyBriefs.ts` is at most 38,687 bytes.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 039 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if another caller of `loadBriefContext` has appeared, or if plan 031 has changed how the inputs are selected.

## Maintenance notes

The limit is 20 new Hypotheses and 20 new recipes. The generator also creates Hypotheses in batches of three, so the limit is well above a normal week. If the selection rules grow, move `selectRecentBriefInputs` into the new file.
