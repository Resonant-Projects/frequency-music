# Plan 044: Offer every undrafted Correspondence to the drafter

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/agentDrafts.ts convex/shared/correspondenceCandidates.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The hypothesis drafter asks for Correspondences that have no Hypothesis yet. The query reads the 100 oldest rows of each status and only then removes the ones that are already done. A row keeps its status after it produces a Hypothesis. So once 100 old rows are finished, every newer Correspondence is invisible and the drafter reports that there is nothing to do.

## Current state

`convex/agentDrafts.ts:699-724`

```ts
    const [evidenced, conjectured] = await Promise.all([
      ctx.db
        .query("correspondences")
        .withIndex("by_status_updatedAt", (q) => q.eq("status", "evidenced"))
        .take(DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT),
      ctx.db
        .query("correspondences")
        .withIndex("by_status_updatedAt", (q) => q.eq("status", "conjectured"))
        .take(DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT),
    ]);
    const ranked = [...evidenced, ...conjectured]
      .filter((row) => row.evidence.length > 0)
      .toSorted(compareDraftableCorrespondences);
    const selected = [];
    for (const row of ranked) {
      if (selected.length >= limit) break;
      if (pendingCorrespondenceIds.has(String(row._id))) continue;
      // Lazy membership check: only rows that survive the cheaper filters and
      // are still needed pay the by_correspondenceId read (avoids an up-front
      // query per ranked row).
      const existingHypothesis = await ctx.db
        .query("hypotheses")
        .withIndex("by_correspondenceId", (q) =>
          q.eq("correspondenceId", row._id),
        )
        .first();
```

`by_status_updatedAt` returns rows in ascending order here, so `take(100)` keeps the oldest.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/draftableCorrespondences.test.ts convex/agentDrafts.test.ts convex/correspondenceCandidates.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/agentDrafts.ts` (baselined at 35,770 bytes; the change must fit).
- `convex/draftableCorrespondences.test.ts`: create.

### Out of scope and constraints

Do not change the ranking function, the 28-day rest after a rejection, the returned fields, the caller's limit or the schema. Do not add a "drafted" status.

## Git workflow

Use the assigned implementation branch or `advisor/044-scan-past-drafted-correspondences`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): offer every undrafted correspondence to the drafter`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing test

`convex/draftableCorrespondences.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { expect, test } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

async function seedPair(ctx: MutationCtx) {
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
  const claim = {
    text: "claim",
    evidenceLevel: "reference" as const,
    citations: [],
  };
  const extractionId = await ctx.db.insert("extractions", {
    sourceId,
    model: "m",
    promptVersion: "p",
    inputHash: "i",
    summary: "s",
    claims: [claim],
    compositionParameters: [],
    topics: [],
    openQuestions: [],
    confidence: 1,
    createdBy: "system",
    createdAt: 1,
  });
  const claimId = await ctx.db.insert("claims", {
    extractionId,
    sourceId,
    ordinal: 0,
    ...claim,
    status: "active",
    createdBy: "system",
    createdAt: 1,
  });
  const concept = (name: string, domain: "cymatics" | "psychoacoustics") =>
    ctx.db.insert("concepts", {
      name,
      displayName: name,
      aliases: [],
      domain,
      domains: [domain],
      missionRelevance: "on",
      mentionCount: 1,
      hypothesisCount: 0,
      createdAt: 1,
      updatedAt: 1,
    });
  return {
    conceptAId: await concept("a", "cymatics"),
    conceptBId: await concept("b", "psychoacoustics"),
    claimId,
  };
}

test.each(["oldest", "newest"])(
  "the only undrafted Correspondence is offered when it is the %s of 151",
  async (position) => {
    const t = convexTest(schema, modules);
    const open = await t.run(async (ctx) => {
      const { claimId, ...pair } = await seedPair(ctx);
      let undrafted;
      for (let i = 0; i < 151; i++) {
        const id = await ctx.db.insert("correspondences", {
          ...pair,
          pairKey: `pair-${i}`,
          statement: `statement ${i}`,
          rationaleMd: "r",
          evidence: [
            { claimId, stance: "supports", addedBy: "agent", addedAt: 1 },
          ],
          status: "evidenced",
          createdBy: "system",
          createdAt: i + 1,
          updatedAt: i + 1,
        });
        if (i === (position === "oldest" ? 0 : 150)) {
          undrafted = id;
          continue;
        }
        await ctx.db.insert("hypotheses", {
          title: "t",
          question: "q",
          hypothesis: "h",
          rationaleMd: "r",
          sourceIds: [],
          status: "draft",
          visibility: "private",
          createdBy: "system",
          createdAt: 1,
          updatedAt: 1,
          correspondenceId: id,
        });
      }
      return undrafted;
    });
    const rows = await t.query(
      internal.agentDrafts.listDraftableCorrespondences,
      {},
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).toContain(open);
  },
);
```

**Verify.** `APP_ENV=test vp test convex/draftableCorrespondences.test.ts`. The "newest" case fails. The "oldest" case passes today and guards the new order.

### 2. Walk past finished rows

`convex/agentDrafts.ts`

```diff
@@ line 31 @@

 const draftKinds = new Set(["hypothesis_draft", "recipe_draft"]);
-const DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT = 100;
+const DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT = 500;
+const DRAFTABLE_CORRESPONDENCE_POOL = 100;
 const REVIEW_EVIDENCE_LIMIT = 20;
 const REVIEW_CORRESPONDENCE_LIMIT_PER_INDEX = 20;
@@ line 697 @@
       Date.now(),
     );
-    const [evidenced, conjectured] = await Promise.all([
-      ctx.db
-        .query("correspondences")
-        .withIndex("by_status_updatedAt", (q) => q.eq("status", "evidenced"))
-        .take(DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT),
-      ctx.db
+    // Rows that already produced a hypothesis stay "evidenced", so walk past
+    // them instead of letting a fixed page fill up with finished work.
+    const eligible: Doc<"correspondences">[] = [];
+    for (const status of ["evidenced", "conjectured"] as const) {
+      let scanned = 0;
+      for await (const row of ctx.db
         .query("correspondences")
-        .withIndex("by_status_updatedAt", (q) => q.eq("status", "conjectured"))
-        .take(DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT),
-    ]);
-    const ranked = [...evidenced, ...conjectured]
-      .filter((row) => row.evidence.length > 0)
-      .toSorted(compareDraftableCorrespondences);
+        .withIndex("by_status_updatedAt", (q) => q.eq("status", status))
+        .order("desc")) {
+        if (eligible.length >= DRAFTABLE_CORRESPONDENCE_POOL) break;
+        if (++scanned > DRAFTABLE_CORRESPONDENCE_SCAN_LIMIT) {
+          console.warn(`Draftable scan stopped at its limit: ${status}`);
+          break;
+        }
+        if (row.evidence.length === 0) continue;
+        if (pendingCorrespondenceIds.has(String(row._id))) continue;
+        const existingHypothesis = await ctx.db
+          .query("hypotheses")
+          .withIndex("by_correspondenceId", (q) =>
+            q.eq("correspondenceId", row._id),
+          )
+          .first();
+        if (existingHypothesis === null) eligible.push(row);
+      }
+    }
     const selected = [];
-    for (const row of ranked) {
+    for (const row of eligible.toSorted(compareDraftableCorrespondences)) {
       if (selected.length >= limit) break;
-      if (pendingCorrespondenceIds.has(String(row._id))) continue;
-      // Lazy membership check: only rows that survive the cheaper filters and
-      // are still needed pay the by_correspondenceId read (avoids an up-front
-      // query per ranked row).
-      const existingHypothesis = await ctx.db
-        .query("hypotheses")
-        .withIndex("by_correspondenceId", (q) =>
-          q.eq("correspondenceId", row._id),
-        )
-        .first();
-      if (existingHypothesis !== null) continue;
       const [conceptA, conceptB, evidenceClaims] = await Promise.all([
         ctx.db.get("concepts", row.conceptAId),
```

`Doc` is already imported. `for await` over an ordered index reads rows in small batches and stops at `break`.

**Verify.** All focused suites pass.

## Test plan

Both cases seed 151 Correspondences, of which one has no Hypothesis, and expect exactly that one.

## Done criteria

- [ ] The query fills a pool of up to 100 eligible rows, newest first, then ranks it as before.
- [ ] A scan that reaches 500 rows of one status logs a warning instead of stopping silently.
- [ ] `convex/agentDrafts.ts` is at most 35,770 bytes.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 044 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a run of this query in a test reports a Convex read limit.

## Maintenance notes

The worst case reads 1,000 Correspondences and does one Hypothesis lookup for each. Convex allows 16 MiB and 4,096 index reads per query ([limits](https://docs.convex.dev/production/state/limits), read 2026-12-25). At an estimated 3 KB per Correspondence and 4 KB per Hypothesis that is about 7 MB. Do not raise the scan limit without new numbers. When the warning appears in the logs, store a "has Hypothesis" marker on the row and index it, which needs room in `convex/schema.ts`.

The pool is filled from `evidenced` rows first. If 100 of those are open, `conjectured` rows wait, which matches the ranking.
