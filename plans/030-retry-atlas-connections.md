# Plan 030: Make Atlas Retry restart the active subscription

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat d673fafa..HEAD -- web/src/integrations/convex/query.ts web/src/integrations/convex/query.test.ts web/src/routes/zodiac-3d.tsx web/src/lib/atlas-queries.ts plans/README.md` and `git status --short` first. Confirm 029 has landed in the checkout, not just in the ledger. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: [029](./029-run-web-unit-tests.md)
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `d673fafa`, 2026-12-13. Excerpts use this revision.
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The atlas shows Retry after a connection query fails. Clicking it recomputes the same ID arguments, so the equality check suppresses the subscription effect. Users get neither another request nor a recovery path for the selected record.

## Current state

`web/src/routes/zodiac-3d.tsx:153-167,610-621` reads a counter inside each argument accessor. Only one of the concept and research queries is active. The button increments the counter:

`web/src/routes/zodiac-3d.tsx:153-160`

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

`web/src/routes/zodiac-3d.tsx:613-618`

```tsx
                            <button
                              type="button"
                              class="atlas-text-button"
                              onClick={() => setRetry((value) => value + 1)}
                            >
                              Retry
```

`web/src/integrations/convex/query.ts` intentionally suppresses equivalent arguments and guards callbacks with a version. The effect, not its argument memo, owns resubscription:

`web/src/integrations/convex/query.ts:86-97`

```ts
    undefined,
    { equals: sameQueryArgs },
  );

  let unsubscribe: (() => void) | null = null;
  let isMounted = true;
  let requestVersion = 0;

  createEffect(() => {
    const nextArgs = resolvedArgs();
    const version = ++requestVersion;
    let hasReceivedData = false;
```

Follow the existing fake client and Solid root helper in `web/src/integrations/convex/query.test.ts`:

`web/src/integrations/convex/query.test.ts:38-42`

```ts
/** Effects run when the root settles, so set up inside it and act outside. */
function mount<T>(setup: () => T): T & { dispose: () => void } {
  return createRoot((dispose) => ({ ...setup(), dispose }));
}
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `(cd web && APP_ENV=test vp test --environment node src/integrations/convex/query.test.ts src/lib/query-args.test.ts)` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `web/src/integrations/convex/query.ts`: existing.
- `web/src/integrations/convex/query.test.ts`: existing.
- `web/src/routes/zodiac-3d.tsx`: existing, 25,027 bytes maximum at planning time.
- `web/src/lib/atlas-queries.ts`: optional split.

### Out of scope and constraints

Keep `createQuery`, `sameQueryArgs`, `QueryStatus`, existing two-argument callers, the Convex endpoints and backend validators unchanged. Do not put a nonce in query arguments. Keep the button, alert, keyboard behavior, selection history and non-WebGL support. The route uses 24,870 of its 25,027 bytes. Preserve the live `hasAtlasMention` queries and identity reset added in #321 at `web/src/routes/zodiac-3d.tsx:178-232`.

## Git workflow

Use the assigned implementation branch or `advisor/030-retry-atlas-connections`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(web): make Atlas Retry restart the active subscription`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Reproduce a failed same-ID retry

Extend the fake client to count unsubscribe and one-shot calls and to retain callbacks by generation. Mount a status query with a retry signal read only in its argument accessor, as in the route. Fail its listener and one-shot request, await `flush`, increment the signal and expect a second subscription with the same arguments. Restore spies and dispose the root even on assertion failure.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src/integrations/convex/query.test.ts src/lib/query-args.test.ts)`. Only the new retry expectation fails: one subscription instead of two. Existing equal-argument tests pass.

### 2. Track explicit refresh outside argument equality

Add an optional third `refresh?: () => unknown` parameter to `createQueryWithStatus`. Read it synchronously inside `createEffect` alongside `resolvedArgs()`. Reuse the current version increment, clear, unsubscribe, `skip` branch, listener and one-shot read. Never depend on the error signal itself. Pass the retry accessor as the third parameter in the new test, not inside the args builder.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src/integrations/convex/query.test.ts src/lib/query-args.test.ts)`. One retry creates one new listener and one new read. A late result or failure from the previous generation cannot change the replacement state. `vp run typecheck:web` exits 0.

### 3. Wire the two inspector queries

Remove both `retry();` reads from the route argument functions. Pass `retry` only to `detailQ` and `relationsQ` as the third argument. Keep `selectedError()` and the button's increment. The skipped query must not make a request. If formatting increases the file size, move both query declarations into `web/src/lib/atlas-queries.ts` as a small typed Solid helper that receives the selected accessor and the retry accessor. Prefer that extraction over compressing markup.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src/integrations/convex/query.test.ts src/lib/query-args.test.ts)`. `vp run typecheck:web` exits 0. `wc -c web/src/routes/zodiac-3d.tsx` is at most 25,027. `rg -n 'retry\(\);' web/src/routes/zodiac-3d.tsx` finds no stale reads.

## Test plan

Add same-ID failure then success, equal arguments with no explicit refresh, a skipped query paired with an active query, selection change during a pending retry, late callbacks and disposal. Assert error clears on retry, loading becomes true, success replaces it, only the active listener is replaced and disposal unsubscribes once. Keep the existing missing-function and argument equality tests.

## Done criteria

- [ ] An explicit refresh replaces the failed subscription once. Ordinary equivalent arguments retain their subscription, and stale callbacks cannot overwrite the new result.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 030 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if explicit refresh alters ordinary equal-argument subscriptions, if the client reuses the failed listener despite unsubscribe, or if the implementation would require a server argument change. Do not remove memo equality to force a notification.

## Maintenance notes

A user-requested refresh and an argument change are separate reasons to run the same subscription lifecycle. Keep the version checks on both the listener and the one-shot fallback.
