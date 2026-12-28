# Plan 052: Measure how close the home atlas is to its read limit

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/dashboard.ts convex/graph.ts convex/shared/embeddingText.ts convex/shared/extractionPrompt.ts convex/shared/agentContract.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

Convex stops a query that reads more than 16 MiB. The home page depends on two queries that read whole rows and return only a few fields:

- `graph.getConceptsForDomain` runs once per sector. It reads every concept in the sector's domains, plus every `general` concept, and keeps 24. A concept row can hold an embedding of 1,536 numbers, which is 13,826 bytes; the whole row is about 14.4 KB. About 1,160 embedded concepts reach the limit. The repository recorded 5,444 concepts in July 2026, and the count grows with every Extraction.
- `dashboard.pipelineItems` reads the 200 newest Sources with their full text. The same query also reads up to 4 MB of Extractions (the budget in `convex/extractions.ts:105`), up to about 2 MB of mention edges (the comment above the query) and 100 Hypotheses and recipes each. With those at their maximum, an average of about 54 KB per Source reaches the limit; with none of them, about 84 KB. One Source may hold 100,000 characters of captured text or a 400,000-character transcript.

When one of these queries passes the limit, it fails for everybody at once: a sector of the home page disappears, or the page and the site search lose all research items. The repository has no record of how close they are. This plan produces the numbers and a recommendation. It does not change the queries.

## Current state

`convex/graph.ts:877-885`

```ts
    // Fetch concepts using by_domain index for each matching domain
    const conceptLists = await Promise.all(
      domains.map((domain) =>
        ctx.db
          .query("concepts")
          .withIndex("by_domain", (q) => q.eq("domain", domain))
          .collect(),
      ),
    );
```

`resolveDomainsForSector` (`convex/shared/domainMappings.ts:90`) adds `general` to every sector.

`convex/dashboard.ts:577-583`

```ts
  handler: async (ctx) => {
    const [sources, extractions, hypotheses, recipes] = await Promise.all([
      ctx.db.query("sources").order("desc").take(200),
      listCurrentExtractions(ctx.db, 100),
      ctx.db.query("hypotheses").order("desc").take(100),
      ctx.db.query("recipes").order("desc").take(100),
    ]);
```

Limits per query: 16 MiB read, 32,000 documents scanned, 4,096 index reads ([Convex limits](https://docs.convex.dev/production/state/limits), read 2026-12-25). `convex/passages.ts:53` already plans around the 16 MiB limit.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/atlasReadHeadroom.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

The operator supplies production numbers. The executor does not query production.

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/atlasReadHeadroom.test.ts`: create. It stays as a guard for the numbers in the report.
- `docs/atlas-read-headroom.md`: create.

### Out of scope and constraints

Do not change `convex/dashboard.ts`, `convex/graph.ts`, the schema or the page. Do not remove embeddings, lower a limit or reduce what the page shows. Do not run any Convex CLI command or operator script.

## Git workflow

Use the assigned implementation branch or `advisor/052-measure-atlas-read-headroom`. Keep one logical change with its tests. If asked to commit, use a subject such as `docs: measure the home atlas read headroom`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Measure one document of each kind

Write a test with `convexTest(schema, modules)`. Follow the seed code in `convex/correspondenceCandidates.test.ts`. Insert synthetic rows, read them back and measure each with `getDocumentSize` from `convex/values`:

- a concept with 5 aliases and a 200-character description, once without an embedding and once with `EMBEDDING_DIMENSIONS` numbers;
- a Source with no text, and with `rawText` of 10,000 and 100,000 ASCII characters;
- a YouTube Source with a `transcript` of 400,000 characters.

Assert the facts that the report uses: an embedded concept is between 13 KB and 16 KB; a Source is its text length plus less than 2 KB; 1,300 embedded concepts exceed 16 MiB; 200 Sources of 100,000 characters exceed 16 MiB. Compute the totals by multiplication. Do not insert hundreds of large rows.

**Verify.** `APP_ENV=test vp test convex/atlasReadHeadroom.test.ts` passes in a few seconds.

### 2. Write the report

Create `docs/atlas-read-headroom.md`, at most two pages, with:

1. The number of concepts at which one sector query fails: with embeddings from the byte limit, without them from the byte limit or the 32,000-document limit, whichever comes first.
2. A table: average Source size (10, 25, 50, 84 and 100 KB) against the total for 200 Sources and the share of 16 MiB, first for Sources alone and then with 6 MB added for Extractions and mention edges.
3. The two read-only queries below, with a place for their results. The operator pastes each into the dashboard: Data page, `⋮` menu, "Custom query" ([Convex docs](https://docs.convex.dev/dashboard/deployments/data#writing-custom-queries)). The editor opens with a template: keep its import line and replace the body. The queries were tried with convex-test only, not in the dashboard. A run reads at most about 4 MB. To continue, put the returned `next` value into `cursor`.

   Size of the 200 newest Sources, 20 runs. Stop earlier if the first runs already add up to more than 50% of the limit:

   ```js
   const cursor = null;
   const page = await ctx.db
     .query("sources")
     .order("desc")
     .paginate({ numItems: 10, cursor });
   const sizes = page.page.map((row) => JSON.stringify(row).length);
   return {
     rows: sizes.length,
     total: sizes.reduce((a, b) => a + b, 0),
     largest: Math.max(0, ...sizes),
     next: page.continueCursor,
   };
   ```

   Concepts for each domain, as `[rows, rows with an embedding]`, until `done` is true (about 22 runs for 5,444 concepts):

   ```js
   const cursor = null;
   const page = await ctx.db
     .query("concepts")
     .paginate({ numItems: 250, cursor });
   const domains = {};
   for (const row of page.page) {
     const count = (domains[row.domain ?? "none"] ??= [0, 0]);
     count[0]++;
     if (row.embedding) count[1]++;
   }
   return { domains, done: page.isDone, next: page.continueCursor };
   ```

   For a sector, add its domains and `general`. The dashboard's Health page can also list functions that read too many bytes. Say in the report that this was not checked for a self-hosted dashboard.
4. A recommendation with a threshold. Compare the operator's numbers, with 6 MB added for the Sources query, to 16 MiB. Below 50%, record the number and check again in three months. Above 50%, write a fix plan now.
5. Fix options with their costs, for that later plan. For concepts: an index on domain and mention count, so the query reads only the 24 it returns, or embeddings in their own table. For Sources: a small projection table for the atlas, written when a Source changes, or a byte budget in the loop, as `listCurrentExtractions` in `convex/extractions.ts:72` has, which shows fewer Sources when texts are long.

**Verify.** Each number in the report comes from the test, from this plan or from the linked limits page. The report says that production numbers are still missing.

## Test plan

The test guards the four facts above, so the report fails visibly if the shape of a row changes.

## Done criteria

- [ ] The report gives the number of embedded concepts and the average Source size at which the home page fails.
- [ ] The operator can finish it from the dashboard with the two queries in the report. They only read.
- [ ] No runtime file changed.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 052 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if neither query reads whole rows any more. Then report that the risk is gone and close the plan.

## Maintenance notes

`convex/schema.ts` has 30 free bytes, so an index or a new table first needs room there. Two other open plans touch these pages: 030 the retry button and 035 the search. Neither changes what these queries read.
