# Plan 041: Carry claim corrections into the claim rows

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/extractions.ts convex/claims.ts convex/embeddings.ts web/src/routes/composition-detail.tsx` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A person can correct an extracted claim on a composition's page. The correction is saved on the Extraction only. Claim search, Correspondence discovery, draft evidence and the hypothesis tournament read the separate `claims` table, so they keep using the wrong text. The person sees the corrected version and has no sign that the rest of the system does not.

## Current state

Each Extraction holds its claims twice: in its own `claims` array and as rows in the `claims` table, which carry status, embeddings and references from evidence. The edit changes only the first:

`convex/extractions.ts:411-426`

```ts
    if (updates.topics !== undefined) {
      await ctx.scheduler.runAfter(
        0,
        internal.graph.reconcileExtractionConcepts,
        { extractionId: id },
      );
      await ctx.scheduler.runAfter(0, internal.graph.linkExtraction, {
        extractionId: id,
      });
    }
    return null;
  },
});

/**
 * Backfill first-class claim rows from the denormalized extraction payloads.
```

A new Extraction already supersedes the previous one's rows instead of rewriting them, because evidence cites claim ids. A row that changed its text in place would make old evidence cite words it never saw. The edit must follow the same rule.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/claimRows.test.ts convex/extractions.test.ts convex/correspondenceCandidates.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/claimRows.ts`: create.
- `convex/claimRows.test.ts`: create.
- `convex/extractions.ts`: call it from `editExtraction`.

### Out of scope and constraints

Do not change the edit form, the edit capture, how a new Extraction supersedes an old one, or claims cited by existing evidence. Do not backfill earlier edits here. Do not run an embedding job by hand.

## Git workflow

Use the assigned implementation branch or `advisor/041-sync-edited-claims`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): carry claim corrections into the claim rows`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`convex/claimRows.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

// Pending embedding jobs must not run after the test ends.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const claim = (text: string) => ({
  text,
  evidenceLevel: "reference" as const,
  citations: [],
});

async function insertExtraction(
  ctx: MutationCtx,
  sourceId: Id<"sources">,
  status: "active" | "superseded",
) {
  const claims = [claim("wrong"), claim("kept")];
  const extractionId = await ctx.db.insert("extractions", {
    sourceId,
    model: "m",
    promptVersion: "p",
    inputHash: "i",
    summary: "s",
    claims,
    compositionParameters: [],
    topics: [],
    openQuestions: [],
    confidence: 1,
    createdBy: "system",
    createdAt: 1,
  });
  const claimIds: Id<"claims">[] = [];
  for (const [ordinal, row] of claims.entries())
    claimIds.push(
      await ctx.db.insert("claims", {
        extractionId,
        sourceId,
        ordinal,
        ...row,
        status,
        createdBy: "system",
        createdAt: 1,
      }),
    );
  return { extractionId, claimIds };
}

async function setup() {
  const t = convexTest(schema, modules);
  const seeded = await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      clerkUserId: "human",
      role: "collaborator",
      createdAt: 1,
      updatedAt: 1,
    });
    const sourceId = await ctx.db.insert("sources", {
      type: "url",
      title: "s",
      status: "extracted",
      dedupeKey: "s",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    });
    return {
      older: await insertExtraction(ctx, sourceId, "superseded"),
      current: await insertExtraction(ctx, sourceId, "active"),
    };
  });
  return {
    ...seeded,
    scheduled: () =>
      t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()),
    edit: (id: Id<"extractions">, texts: string[]) =>
      t
        .withIdentity({ subject: "human" })
        .mutation(api.extractions.editExtraction, {
          id,
          claims: texts.map(claim),
        }),
    rows: (extractionId: Id<"extractions">) =>
      t.run((ctx) =>
        ctx.db
          .query("claims")
          .filter((q) => q.eq(q.field("extractionId"), extractionId))
          .collect(),
      ),
  };
}

test("a corrected claim supersedes its row and leaves the others alone", async () => {
  const { current, edit, rows, scheduled } = await setup();
  await edit(current.extractionId, ["right", "kept"]);
  const after = await rows(current.extractionId);
  const active = after.filter((row) => row.status === "active");
  expect(
    Object.fromEntries(active.map((row) => [row.ordinal, row.text])),
  ).toEqual({ 0: "right", 1: "kept" });
  expect(active.map((row) => row._id)).toContain(current.claimIds[1]);
  const replaced = after.find((row) => row._id === current.claimIds[0]);
  expect(replaced).toMatchObject({
    text: "wrong",
    status: "superseded",
    supersededBy: active.find((row) => row.text === "right")?._id,
  });
  expect((await scheduled()).map((job) => job.args)).toEqual([
    [{ claimIds: [replaced?.supersededBy] }],
  ]);
});

test("removing and reordering claims keeps matching rows", async () => {
  const { current, edit, rows } = await setup();
  await edit(current.extractionId, ["kept"]);
  const active = (await rows(current.extractionId)).filter(
    (row) => row.status === "active",
  );
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({ _id: current.claimIds[1], ordinal: 0 });
});

test("editing an older Extraction does not reactivate its claims", async () => {
  const { older, edit, rows } = await setup();
  await edit(older.extractionId, ["right", "kept"]);
  expect((await rows(older.extractionId)).map((row) => row.status)).toEqual([
    "superseded",
    "superseded",
  ]);
});
```

**Verify.** `APP_ENV=test vp test convex/claimRows.test.ts`. The first two fail and the third passes.

### 2. Add the sync

`convex/claimRows.ts` (new file)

```ts
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/**
 * Bring an Extraction's active claim rows in line with its edited claims. A
 * claim whose text is unchanged keeps its row, so evidence citing it stays
 * valid. Changed or removed text supersedes the old row and never rewrites it.
 * Returns the inserted rows, which still need embeddings.
 */
export async function syncClaimRows(
  ctx: Pick<MutationCtx, "db">,
  extraction: Doc<"extractions">,
  claims: Doc<"extractions">["claims"],
): Promise<Id<"claims">[]> {
  const active = await ctx.db
    .query("claims")
    .withIndex("by_extractionId_status", (q) =>
      q.eq("extractionId", extraction._id).eq("status", "active"),
    )
    .collect();
  const unmatched = [...active];
  const inserted: Id<"claims">[] = [];
  const replacementAt = new Map<number, Id<"claims">>();
  const added: number[] = [];
  for (const [ordinal, claim] of claims.entries()) {
    const index = unmatched.findIndex((row) => row.text === claim.text);
    if (index === -1) {
      added.push(ordinal);
      continue;
    }
    const [row] = unmatched.splice(index, 1);
    await ctx.db.patch(row!._id, {
      ordinal,
      evidenceLevel: claim.evidenceLevel,
      truthConfidence: claim.truthConfidence,
      interestLevel: claim.interestLevel,
      citations: claim.citations,
    });
  }
  for (const ordinal of added) {
    const id = await ctx.db.insert("claims", {
      extractionId: extraction._id,
      sourceId: extraction.sourceId,
      ordinal,
      ...claims[ordinal]!,
      status: "active",
      createdBy: extraction.createdBy,
      createdAt: Date.now(),
    });
    inserted.push(id);
    replacementAt.set(ordinal, id);
  }
  for (const row of unmatched)
    await ctx.db.patch(row._id, {
      status: "superseded",
      supersededBy: replacementAt.get(row.ordinal),
    });
  return inserted;
}
```

### 3. Call it from the edit

`convex/extractions.ts`

```diff
@@ line 9 @@
 } from "./_generated/server";
 import { requireAuth } from "./auth";
+import { syncClaimRows } from "./claimRows";
 import { internal } from "./_generated/api";
 import { recordEditCapture } from "./editCaptures";
@@ line 409 @@

     await ctx.db.patch("extractions", id, updates);
+    if (updates.claims !== undefined) {
+      const current = await currentExtractions(
+        ctx.db,
+        extraction.sourceId,
+      ).first();
+      // Rows of an older Extraction stay superseded.
+      if (current?._id === id) {
+        const claimIds = await syncClaimRows(ctx, extraction, updates.claims);
+        if (claimIds.length > 0)
+          await ctx.scheduler.runAfter(0, internal.embeddings.embedClaims, {
+            claimIds,
+          });
+      }
+    }
     if (updates.topics !== undefined) {
       await ctx.scheduler.runAfter(
```

`currentExtractions` already exists in this file. An edit to an older Extraction must not bring its superseded claims back.

**Verify.** All focused suites pass.

## Test plan

The tests go through the public mutation as a signed-in collaborator. They check a corrected claim, a removed and reordered claim, and an edit to an older Extraction. In the first two, an unchanged claim must keep its row id. The first also checks that only the new row is sent for embedding.

## Done criteria

- [ ] A corrected claim has a new active row, and the old row is superseded and points to it.
- [ ] Unchanged claims keep their ids, so evidence and embeddings stay valid.
- [ ] Only new rows are sent for embedding.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 041 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if another function now writes claim rows for an edited Extraction, or if evidence in the current code follows `supersededBy` in a way that an edit would break.

## Maintenance notes

Corrections made before this change stay in the Extraction only. To find them, compare `editCaptures` rows for Extractions with their claim rows. Calling `editExtraction` with the same claims brings its rows in line. The web form cannot do that, because it does not send unchanged claims. If a large backlog exists, a separate plan should cover it.

A Correspondence that already cites the old claim keeps citing it: `convex/agentDrafts.ts:731` loads cited claims by id and does not look at their status. That is right for a record of past evidence, but a draft made from such a Correspondence still quotes the old words.

Reviewers should check the matching rule: claims match on exact text, first unmatched row first. Two identical claims therefore keep both rows.
