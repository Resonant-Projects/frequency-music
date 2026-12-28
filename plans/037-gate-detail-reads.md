# Plan 037: Require a signed-in reader for detail and Weekly Turn reads

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/hypotheses.ts convex/compositions.ts convex/weeklyBriefs.ts convex/graph.ts convex/recipes.ts convex/publicQueryAllowlist.ts convex/publicQueryAuth.test.ts scripts/lib/eval-dataset-helpers.ts scripts/langsmith/export-outcomes.ts scripts/export-eval-datasets.ts scripts/langsmith/materialize-curation-2026-07-18.test.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none. Shares `convex/recipes.ts` with 026, `convex/weeklyBriefs.ts` with 027, 031 and 039, and `convex/publicQueryAllowlist.ts` with 028. Rebase, do not run in parallel
- **Category**: security
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Decisions for the maintainer

1. **An existing test gets stricter.** `scripts/langsmith/materialize-curation-2026-07-18.test.ts` checks that `sources:get` receives the service secret. It will check every call except `extractions:get`. Default: approved with this plan.
2. **Builds with `VITE_AUTH_BYPASS` stop showing these pages.** Such a build has no signed-in user and must not contain the service secret. The Sources, inbox and listening pages already behave this way. Default: accept.

## Why this matters

Plan 020 made whole Source, inbox and listening reads require a signed-in user. Three detail reads that embed the same records were left on the old list of ungated queries, and so were the Weekly Turn reads. The records they return are marked private. This plan brings them under the rule that already covers their parts.

## Current state

`readerQuery` (`convex/readerQuery.ts`) is the existing gate. It accepts a signed-in reader or the service secret, adds the optional `devBypassSecret` argument and otherwise acts like `query`. Six queries still use plain `query`:

| Query | Location |
|---|---|
| `hypotheses.get` | `convex/hypotheses.ts:132` |
| `compositions.get`, `compositions.getLineage` | `convex/compositions.ts:60`, `:91` |
| `weeklyBriefs.list`, `.get`, `.getLatest` | `convex/weeklyBriefs.ts:144`, `:156`, `:164` |

`convex/hypotheses.ts:132-142`

```ts
export const get = query({
  args: { id: v.id("hypotheses") },
  returns: v.union(
    v.object({
      ...hypothesisReturnValidator.fields,
      sources: v.array(sourceReturnValidator),
      thesis: v.union(thesisReturnValidator, v.null()),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
```

`convex/publicQueryAllowlist.ts` lists every ungated query. `convex/publicQueryAuth.test.ts` fails if the list and the code disagree.

Three server callers use the public form and have no user identity in at least one path: `convex/graph.ts:738`, `convex/recipes.ts:446` and `convex/weeklyBriefs.ts:1149`. The last can use `internal.weeklyBriefs.getInternal`, which exists at `:178`. Its argument is `briefId`.

The web callers (`hypothesis-detail.tsx`, `composition-detail.tsx`, `weekly-turns.tsx`, `weekly-brief-detail.tsx`) already run for signed-in users. Three operator script files call the reads and need the secret.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/detailReads.test.ts convex/publicQueryAuth.test.ts convex/renders.test.ts convex/graphAuth.test.ts convex/recipes.test.ts convex/weeklyBriefs.test.ts` | All named suites pass after the fix |
| Focused tests | `APP_ENV=test vp test scripts/langsmith` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/hypotheses.ts`, `convex/compositions.ts`, `convex/weeklyBriefs.ts`: use `readerQuery`.
- `convex/graph.ts`, `convex/recipes.ts`: internal read.
- `convex/publicQueryAllowlist.ts`, `convex/publicQueryAuth.test.ts`: existing.
- `convex/detailReads.test.ts`: create.
- `scripts/lib/eval-dataset-helpers.ts`, `scripts/langsmith/export-outcomes.ts`, `scripts/export-eval-datasets.ts`: pass the secret.
- `scripts/langsmith/materialize-curation-2026-07-18.test.ts`: the condition named above.

### Out of scope and constraints

Do not gate other queries on the list. Do not change what any query returns, add a visibility filter or change roles. Do not run the operator scripts: they read production. Do not put a secret in web code.

## Git workflow

Use the assigned implementation branch or `advisor/037-gate-detail-reads`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): require a reader for detail and Weekly Turn reads`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

Create:

`convex/detailReads.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";

afterEach(() => void vi.unstubAllEnvs());

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      clerkUserId: "reader",
      role: "follower",
      createdAt: 1,
      updatedAt: 1,
    });
    const shared = {
      visibility: "private" as const,
      createdBy: "system" as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const hypothesis = await ctx.db.insert("hypotheses", {
      ...shared,
      title: "h",
      question: "q",
      hypothesis: "h",
      rationaleMd: "r",
      sourceIds: [],
      status: "draft",
    });
    const recipe = await ctx.db.insert("recipes", {
      ...shared,
      hypothesisId: hypothesis,
      title: "r",
      bodyMd: "b",
      parameters: [],
      dawChecklist: [],
      status: "draft",
    });
    const composition = await ctx.db.insert("compositions", {
      ...shared,
      recipeId: recipe,
      title: "c",
      artifactType: "microStudy",
      version: "1",
      status: "idea",
    });
    const brief = await ctx.db.insert("weeklyBriefs", {
      weekOf: "2026-01-05",
      model: "m",
      promptVersion: "p",
      bodyMd: "b",
      sourceIds: [],
      recommendedHypothesisIds: [],
      recommendedRecipeIds: [],
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
    });
    return { hypothesis, composition, brief };
  });
  return { t, ids };
}

type Caller = Pick<Awaited<ReturnType<typeof setup>>["t"], "query">;
type Ids = Awaited<ReturnType<typeof setup>>["ids"];
type Secret = { devBypassSecret?: string };

const reads: [string, (t: Caller, ids: Ids, s: Secret) => Promise<unknown>][] =
  [
    [
      "hypotheses.get",
      (t, ids, s) => t.query(api.hypotheses.get, { id: ids.hypothesis, ...s }),
    ],
    [
      "compositions.get",
      (t, ids, s) =>
        t.query(api.compositions.get, { id: ids.composition, ...s }),
    ],
    [
      "compositions.getLineage",
      (t, ids, s) =>
        t.query(api.compositions.getLineage, { id: ids.composition, ...s }),
    ],
    [
      "weeklyBriefs.get",
      (t, ids, s) => t.query(api.weeklyBriefs.get, { id: ids.brief, ...s }),
    ],
    ["weeklyBriefs.list", (t, _ids, s) => t.query(api.weeklyBriefs.list, s)],
    [
      "weeklyBriefs.getLatest",
      (t, _ids, s) => t.query(api.weeklyBriefs.getLatest, s),
    ],
  ];

test.each(reads)("%s needs a reader or the service", async (_name, read) => {
  vi.stubEnv("AUTH_BYPASS_ENABLED", "true");
  vi.stubEnv("AUTH_BYPASS_SECRET", "test-bypass-secret");
  const { t, ids } = await setup();
  await expect(read(t, ids, {})).rejects.toThrow();
  const signedIn = t.withIdentity({ subject: "reader" });
  await expect(read(signedIn, ids, {})).resolves.toBeDefined();
  await expect(
    read(t, ids, { devBypassSecret: "test-bypass-secret" }),
  ).resolves.toBeDefined();
});
```

Extend the ledger test. The helper now returns each query's code, so a second check can catch a query that embeds gated records:

`convex/publicQueryAuth.test.ts`

```diff
@@ line 23 @@
 }

-/** Keys ("<module>:<name>") of public queries that run with no gate. */
-function ungatedPublicQueries(): string[] {
-  const ungated: string[] = [];
+/** Public queries that run with no gate: "<module>:<name>" to its code. */
+function ungatedPublicQueries(): Map<string, string> {
+  const ungated = new Map<string, string>();
   for (const name of readdirSync(CONVEX_DIR).filter(isModuleFile).toSorted()) {
     const source = readFileSync(new URL(name, CONVEX_DIR), "utf8");
@@ line 39 @@
       const body = rest.slice(0, end);
       if (GATE_CALLS.some((call) => body.includes(call))) continue;
-      ungated.push(`${name.slice(0, -".ts".length)}:${match[1]}`);
+      ungated.set(`${name.slice(0, -".ts".length)}:${match[1]}`, body);
     }
   }
@@ line 46 @@

 describe("public query auth", () => {
-  const ungated = ungatedPublicQueries();
+  const bodies = ungatedPublicQueries();
+  const ungated = [...bodies.keys()];

   test("every ungated public query is on the allowlist", () => {
@@ line 61 @@
   });

-  test("Sources, inbox and listening reads are all gated", () => {
+  test("Sources, inbox, listening and Weekly Turn reads are all gated", () => {
     const tier = Object.keys(UNGATED_PUBLIC_QUERIES).filter((key) =>
-      /^(sources|inbox|listening):/.test(key),
+      /^(sources|inbox|listening|weeklyBriefs):/.test(key),
     );
     expect(tier).toEqual([]);
   });
+
+  test("no ungated query embeds whole Sources or listening sessions", () => {
+    const embedding = ungated.filter((key) =>
+      /publicSource|query\("listeningSessions"\)/.test(bodies.get(key)!),
+    );
+    expect(embedding).toEqual([]);
+  });
 });
```

**Verify.** `APP_ENV=test vp test convex/detailReads.test.ts convex/publicQueryAuth.test.ts`. All six reads fail, and so do three ledger checks: the stale-entry check, the changed one and the new one.

### 2. Gate the six queries

Change `query({` to `readerQuery({` for the six exports in the table. Import `readerQuery` from `./readerQuery` in each file. Remove the `query` import where nothing else uses it (`convex/weeklyBriefs.ts`). Delete the six keys from `convex/publicQueryAllowlist.ts`.

### 3. Give server callers an internal read

Add after `get` in `convex/hypotheses.ts`:

```ts
/** For server callers, which have no user identity. */
export const getInternal = internalQuery({
  args: { id: v.id("hypotheses") },
  returns: v.union(hypothesisReturnValidator, v.null()),
  handler: (ctx, args) => ctx.db.get("hypotheses", args.id),
});
```

In `convex/graph.ts:738` and `convex/recipes.ts:446`, replace `api.hypotheses.get` with `internal.hypotheses.getInternal`. Both use only the Hypothesis's own fields. In `convex/weeklyBriefs.ts:1149`, use `internal.weeklyBriefs.getInternal` with `{ briefId: args.id }`. Remove `api` imports that become unused in `graph.ts` and `weeklyBriefs.ts`.

**Verify.** The first focused command passes. `rg -n 'api\.(hypotheses\.get|compositions\.get(Lineage)?|weeklyBriefs\.(get|getLatest|list))\b' convex --glob '!*.test.ts'` finds nothing.

### 4. Pass the secret from operator scripts

`scripts/lib/eval-dataset-helpers.ts`

```diff
@@ line 63 @@
       }),
     hypothesis: (id) =>
-      client.query(api.hypotheses.get, { id: asId<"hypotheses">(id) }),
+      client.query(api.hypotheses.get, {
+        id: asId<"hypotheses">(id),
+        devBypassSecret,
+      }),
     recipe: (id) => client.query(api.recipes.get, { id: asId<"recipes">(id) }),
     weeklyBrief: (id) =>
-      client.query(api.weeklyBriefs.get, { id: asId<"weeklyBriefs">(id) }),
+      client.query(api.weeklyBriefs.get, {
+        id: asId<"weeklyBriefs">(id),
+        devBypassSecret,
+      }),
     thesesByIds: (ids) =>
       client.query(api.theses.getByIds, {
```

In `scripts/langsmith/export-outcomes.ts`, import `getDevBypassSecret` beside `getConvexClient`, read it once in `collectOutcomeRows` and add `devBypassSecret` to the `compositions.getLineage` arguments. In `scripts/export-eval-datasets.ts`, store `getDevBypassSecret()` in a constant, use it for `createEvalQuery` and add it to the `weeklyBriefs:list` arguments. Change the loop filter in the curation test to `c.name !== "extractions:get"`.

**Verify.** Both focused commands and both typechecks pass.

## Test plan

Each read is refused without an identity, allowed for a follower, and allowed for the service. The ledger test then keeps the list exact and stops a new ungated query from embedding whole Sources or listening sessions. The planned change was run with the full Convex and scripts suites green.

## Done criteria

- [ ] The six keys are gone from the ledger and the six queries use `readerQuery`.
- [ ] No server function calls a gated read through `api`.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 037 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a web page that works for signed-out visitors uses one of the six reads, or if a caller outside this repository is found.

## Maintenance notes

The rest of the ledger still says "not yet gated". Shrink it module by module in the same way. When a public query calls another table, ask whether that table's own read is gated.
