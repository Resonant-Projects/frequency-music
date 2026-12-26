# Plan 030: Make Atlas Retry ask again

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- web/src/integrations/convex/query.ts web/src/integrations/convex/query.test.ts web/src/routes/zodiac-3d.tsx` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none. Land [029](./029-run-web-unit-tests.md) first if both are open, so the local gate runs this suite
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25. Rewritten: the 2026-12-12 version extended an effect that the move to Solid 2 replaced
- **Initial status**: TODO. The index tracks execution.

## Why this matters

When a connection query fails, the atlas shows a Retry button. Pressing it does nothing: no request is sent and the error stays. The person must select another record or reload the page.

## Current state

The button changes a counter that the two argument functions read:

`web/src/routes/zodiac-3d.tsx:150-157`

```tsx
  const [retry, setRetry] = createSignal(0);
  const detailQ = createQueryWithStatus(api.graph.getConceptDetail, () => {
    retry();
    const node = selected();
    return node?.kind === "concept"
      ? { conceptId: node.recordId as Id<"concepts"> }
      : "skip";
  });
```

`web/src/routes/zodiac-3d.tsx:606-612`

```tsx
                            <button
                              type="button"
                              class="atlas-text-button"
                              onClick={() => setRetry((value) => value + 1)}
                            >
                              Retry
                            </button>
```

The counter does not change the arguments. The Convex adapter (`@resonant-projects/convex-solidjs` 2.0.0) compares arguments and keeps the current subscription when they are equal, so nothing happens. The only way to make it subscribe again with equal arguments is to skip the query first.

The shared wrapper is the right place for this:

`web/src/integrations/convex/query.ts:23-44`

```ts
export function createQueryWithStatus<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): QueryStatus<FunctionReturnType<Query>> {
  // Options occupy the third slot even when the query takes no arguments.
  const input = args.length ? args : ([{}] as QueryArgsInput<Query>);
  const result = subscribe(query, ...input, { initialQuery: true });
  createEffect(result.error, (error) => {
    if (error)
      console.error("createQueryWithStatus subscription error:", error);
  });
  return {
    data: result.data,
    error: createMemo(() => {
      const error = result.error();
      return error ? toError(error) : null;
    }),
    // A skipped prerequisite has no result yet. Never show "not found" for it.
    isLoading: () => result.isSkipped() || result.isLoading(),
    isError: result.isError,
  };
}
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `(cd web && vp test src/integrations/convex/query.test.ts src/lib/query-args.test.ts)` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `web/src/integrations/convex/query.ts`, `web/src/integrations/convex/query.test.ts`.
- `web/src/routes/zodiac-3d.tsx` (baselined at 25,027 bytes; the change makes it smaller than the limit by about 130 bytes).

### Out of scope and constraints

Do not put a counter into the query arguments that go to the server. Do not change the adapter, `createQuery`, other callers, the alert text or the selection history. Keep the `hasAtlasMention` queries in the same file as they are.

## Git workflow

Use the assigned implementation branch or `advisor/030-retry-atlas-connections`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(web): make Atlas Retry ask again`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`web/src/integrations/convex/query.test.ts`

```diff
@@ line 285 @@
 });

+describe("retrying a failed query", () => {
+  it("drops the failed subscription and asks again with the same args", async () => {
+    vi.spyOn(console, "error").mockImplementation(() => {});
+    oneShot = () => Promise.reject(new Error("request failed"));
+    const view = mount(() => createQueryWithStatus(listQuery, { id: "a" }));
+    subscriptions[0].onError?.(new Error("request failed"));
+    await settle();
+    flush();
+    expect(view.isError()).toBe(true);
+
+    const second = Promise.withResolvers<string>();
+    oneShot = () => second.promise;
+    view.retry();
+    flush();
+    expect(subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
+    expect(subscriptions.map((listener) => listener.args)).toEqual([
+      { id: "a" },
+      { id: "a" },
+    ]);
+    expect(client.query).toHaveBeenCalledTimes(2);
+    expect(view.isError()).toBe(false);
+    expect(view.isLoading()).toBe(true);
+
+    subscriptions[1].onResult("recovered");
+    flush();
+    expect(view.data()).toBe("recovered");
+    view.dispose();
+  });
+
+  it("does not subscribe while its args are skipped", () => {
+    const view = mount(() => createQueryWithStatus(listQuery, () => "skip"));
+    view.retry();
+    flush();
+    expect(subscriptions).toHaveLength(0);
+    view.dispose();
+  });
+});
+
 describe("query failure notices", () => {
   it("keeps request details out of notices and preserves the underlying cause", () => {
```

**Verify.** The focused command. The two new tests fail because `retry` does not exist. All others pass.

### 2. Add `retry` to the wrapper

`web/src/integrations/convex/query.ts`

```diff
@@ line 5 @@
 } from "@resonant-projects/convex-solidjs";
 import type { FunctionReturnType } from "convex/server";
-import { type Accessor, createEffect, createMemo } from "solid-js";
+import {
+  type Accessor,
+  createEffect,
+  createMemo,
+  createSignal,
+  flush,
+} from "solid-js";
 import { toError } from "./errors";
 import type { QueryStatus } from "./status";
@@ line 24 @@
   query: Query,
   ...args: QueryArgsInput<Query>
-): QueryStatus<FunctionReturnType<Query>> {
+): QueryStatus<FunctionReturnType<Query>> & { retry: () => void } {
+  const [paused, setPaused] = createSignal(false);
+  const input = () => {
+    if (paused()) return "skip" as const;
+    const value: unknown = args[0];
+    return typeof value === "function" ? value() : (value ?? {});
+  };
   // Options occupy the third slot even when the query takes no arguments.
-  const input = args.length ? args : ([{}] as QueryArgsInput<Query>);
-  const result = subscribe(query, ...input, { initialQuery: true });
+  const result = subscribe(
+    query,
+    ...([input] as unknown as QueryArgsInput<Query>),
+    { initialQuery: true },
+  );
   createEffect(result.error, (error) => {
     if (error)
@@ line 41 @@
     isLoading: () => result.isSkipped() || result.isLoading(),
     isError: result.isError,
+    // Equal args never resubscribe, so drop the subscription before asking again.
+    retry: () => {
+      flush(() => setPaused(true));
+      setPaused(false);
+    },
   };
 }
```

The flush matters. Without it Solid sees only the final value, and the adapter keeps the failed subscription.

### 3. Use it in the atlas

`web/src/routes/zodiac-3d.tsx`

```diff
@@ line 148 @@
   const [unavailable, setUnavailable] = createSignal(false);
   const [ready, setReady] = createSignal(false);
-  const [retry, setRetry] = createSignal(0);
   const detailQ = createQueryWithStatus(api.graph.getConceptDetail, () => {
-    retry();
     const node = selected();
     return node?.kind === "concept"
@@ line 157 @@
   });
   const relationsQ = createQueryWithStatus(api.dashboard.itemRelations, () => {
-    retry();
     const node = selected();
     return node && node.kind !== "concept" && node.kind !== "domain"
@@ line 607 @@
                               type="button"
                               class="atlas-text-button"
-                              onClick={() => setRetry((value) => value + 1)}
+                              onClick={() => {
+                                detailQ.retry();
+                                relationsQ.retry();
+                              }}
                             >
                               Retry
```

A query that is skipped by its own arguments stays skipped, so calling both is safe.

**Verify.** The focused command and `vp run typecheck:web` pass. `wc -c web/src/routes/zodiac-3d.tsx` prints at most 25,027.

## Test plan

The first test fails a subscription and its one-shot request, calls `retry`, and expects one unsubscribe, a second subscription with the same arguments, a cleared error, the loading state and then the new data. The second test checks that a skipped query does not subscribe. The whole web suite was run on the planned change and passed.

## Done criteria

- [ ] Retry sends one new request for the failed query.
- [ ] Equal arguments without a retry still keep their subscription. The existing tests for that pass unchanged.
- [ ] `rg -n 'setRetry' web/src/routes/zodiac-3d.tsx` finds nothing.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 030 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a new adapter version offers its own retry. Then use that and report the change.

## Maintenance notes

`retry` is now available on every status query. Other error states in the app can use it when they get a button, but do not add buttons in this plan.
