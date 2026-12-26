# Plan 038: Keep draft decisions intact when the queue updates

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- web/src/routes/agent-drafts.tsx web/tests/ui/convex-fixture.ts web/tests/ui/draft-review-fixture.tsx web/tests/ui/draft-review.spec.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

`/agent-drafts` is where a person approves or rejects what the agents propose. Two faults make that unreliable:

- Approving a draft from the open queue works on the server, but the page shows an error, or nothing, in place of "Decision recorded" and the link to the new record. The person may try again.
- While a person types a decision note, any change to the queue clears the note, the chosen decision and the chosen replacement. A running agent changes the queue often.

## Current state

Convex sends new row objects on every push. In Solid 2 an effect's second function runs each time its first function is recomputed, even when the value is the same. So this effect clears the form on every push:

`web/src/routes/agent-drafts.tsx:228-238`

```tsx
  createEffect(
    () => draft()._id,
    () => {
      setDecision(null);
      setOverflowOpen(false);
      setNote("");
      setSupersedingDraftId("");
      setBusy(false);
      setError(null);
    },
  );
```

The approval path reads the draft and its props after the mutation resolves. By then the live update has removed the draft and the bar may be gone:

`web/src/routes/agent-drafts.tsx:284-306`

```tsx
    // Capture before awaiting: the queue subscription can retire this draft
    // (and unmount this bar) before the mutation promise resolves.
    const decidedId = draft()._id;
    const decidedTitle = draft().title;
    const onDecided = props.onDecided;
    setBusy(true);
    setError(null);
    try {
      if (selected === "approve") {
        const payload = normalizePayloadForApproval(props.payload);
        const result = await approve({
          draftId: draft()._id,
          ...(note().trim() ? { decisionNote: note().trim() } : {}),
          ...(props.editedFields.length > 0 && payload
            ? { amendedPayload: payload }
            : {}),
        });
        props.onApproved({
          kind: draft().kind,
          promotedId: String(result.promotedId),
        });
      } else if (selected === "reject") {
        await reject({
```

The replacement list (`:526-534`) uses `<For>` without a key, so each push recreates its options and the browser drops the selection.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `(cd web && vpx playwright test -c playwright.ui.config.ts --workers=1)` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

The browser suite needs generated styles and Chromium. Run `(cd web && vpx panda codegen && vpx panda cssgen && vpx playwright install chromium)` once. The output is ignored by git.

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `web/src/routes/agent-drafts.tsx` (baselined at 35,328 bytes; about 160 bytes are free).
- `web/tests/ui/convex-fixture.ts`, `web/tests/ui/draft-review-fixture.tsx`, `web/tests/ui/draft-review.spec.ts`.

### Out of scope and constraints

Do not change the mutations, the payload, the shortcut keys, the focus handling or the text. Do not disable the confirm button while it is busy: a comment in the file explains why. Do not change other lists on this page.

## Git workflow

Use the assigned implementation branch or `advisor/038-keep-draft-decisions`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(web): keep draft decisions intact when the queue updates`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Make the fixture behave like Convex

The current fixture never pushes new row objects and refuses draft mutations. Apply:

`web/tests/ui/convex-fixture.ts`

```diff
@@ line 1 @@
-import { createMemo, createSignal } from "solid-js";
+import { createMemo, createSignal, flush } from "solid-js";
 import { getFunctionName } from "convex/server";
 import type {
@@ line 15 @@
 export const [intentRejected, setIntentRejected] = createSignal(false);
 export const [retired, setRetired] = createSignal(false);
+// Each push rebuilds every row, as a live Convex update does.
+export const [queuePushes, setQueuePushes] = createSignal(0);
+export const [decidedId, setDecidedId] = createSignal<string | null>(null);
+const [contextPending, setContextPending] = createSignal(false);
 function draft(id: string) {
+  queuePushes();
   return {
+    payload: { title: `Synthetic ${id}`, sourceIds: [] },
     _id: id,
     kind: "hypothesis_draft",
     title: `Synthetic ${id}`,
     summary: `Summary ${id}`,
-    status: id === "terminal" || retired() ? "rejected" : "pending_review",
+    status:
+      id === "terminal" || id === decidedId() || retired()
+        ? "rejected"
+        : "pending_review",
     createdAt: 1,
     agentRunId: "run",
@@ line 54 @@
     } else if (name === "agentDrafts:listPending")
       value =
-        queuePopulated() && !retired() ? [draft("one"), draft("two")] : [];
+        queuePopulated() && !retired()
+          ? ["one", "two"].filter((id) => id !== decidedId()).map(draft)
+          : [];
     else if (name.includes("countPending"))
       value = queuePopulated() && !retired() ? 2 : 0;
     else if (name === "agentDrafts:getReviewContext") {
       const id = input?.draftId;
-      if (id === "missing") return undefined;
+      if (id === "missing" || contextPending()) return undefined;
       value = {
         draft: draft(id),
@@ line 121 @@
     isLoading: () => {
       const input = resolved();
+      if (name === "agentDrafts:getReviewContext" && contextPending())
+        return true;
       return input !== "skip" && input?.intentId === "loading";
     },
@@ line 153 @@
   return (args: FunctionArgs<M>): Promise<FunctionReturnType<M>> => {
     const name = getFunctionName(mutation);
+    if (name.startsWith("agentDrafts:")) {
+      setMutationCalls((calls) => [...calls, { name, args }]);
+      // Convex delivers the updated queue before the reply, and the next
+      // draft's context is still loading when the reply arrives.
+      setDecidedId(String((args as { draftId: string }).draftId));
+      setContextPending(true);
+      flush();
+      return Promise.resolve({
+        promotedId: "promoted-one",
+      } as FunctionReturnType<M>);
+    }
     if (!name.startsWith("decisionIntents:"))
       throw new Error("Unexpected mutation");
```

`web/tests/ui/draft-review-fixture.tsx`

```diff
@@ line 19 @@
   failMutation,
+  setDecidedId,
   setQueuePopulated,
+  setQueuePushes,
   setRetired,
 } from "./convex-fixture";
@@ line 27 @@
       <button onClick={() => setQueuePopulated(true)}>Populate queue</button>
       <button onClick={() => setRetired(true)}>Retire queue drafts</button>
+      <button onClick={() => setQueuePushes((count) => count + 1)}>
+        Push queue update
+      </button>
+      <button onClick={() => setDecidedId("two")}>Decide draft two</button>
       <button onClick={() => finishMutation()}>Finish mutation</button>
       <button onClick={() => finishMutation(true)}>Reject domain</button>
```

### 2. Add the failing tests

`web/tests/ui/draft-review.spec.ts`

```diff
@@ line 73 @@
   await expect(page.getByRole("button", { name: /Summary one/ })).toBeFocused();
 });
+
+test("approving from the open queue reports the result after the live update lands", async ({
+  page,
+}) => {
+  await page.goto("/agent-drafts");
+  await page.getByRole("button", { name: "Populate queue" }).click();
+  await page.getByRole("button", { name: /^Approve/ }).click();
+  await page.getByRole("button", { name: "Confirm approval" }).click();
+  await expect(
+    page.getByText("Decision recorded: Synthetic one", { exact: false }),
+  ).toBeVisible();
+  await expect(page.locator('a[href*="promoted-one"]')).toBeVisible();
+});
+
+test("a queue update keeps the open decision, note and replacement", async ({
+  page,
+}) => {
+  await page.goto("/agent-drafts?draft=one");
+  await page.getByRole("button", { name: "Populate queue" }).click();
+  await page.getByRole("button", { name: /^More decisions/ }).click();
+  await page.getByRole("button", { name: /^Supersede with draft/ }).click();
+  await page.getByLabel("Replacement draft").selectOption("two");
+  await page.getByLabel(/^Decision note/).fill("Too close to an earlier draft");
+  await page.getByRole("button", { name: "Push queue update" }).click();
+  await expect(page.getByLabel(/^Decision note/)).toHaveValue(
+    "Too close to an earlier draft",
+  );
+  await expect(page.getByLabel("Replacement draft")).toHaveValue("two");
+});
+
+test("a replacement that leaves the queue can no longer be confirmed", async ({
+  page,
+}) => {
+  await page.goto("/agent-drafts?draft=one");
+  await page.getByRole("button", { name: "Populate queue" }).click();
+  await page.getByRole("button", { name: /^More decisions/ }).click();
+  await page.getByRole("button", { name: /^Supersede with draft/ }).click();
+  await page.getByLabel("Replacement draft").selectOption("two");
+  const confirm = page.getByRole("button", { name: "Confirm supersede" });
+  await expect(confirm).toBeEnabled();
+  await page.getByRole("button", { name: "Decide draft two" }).click();
+  await expect(confirm).toBeDisabled();
+});
```

**Verify.** `(cd web && vpx playwright test -c playwright.ui.config.ts draft-review --workers=1)`. The first two new tests fail and the existing four pass. The third also fails, because the old page closes the decision on every update.

### 3. Fix the page

`web/src/routes/agent-drafts.tsx`

```diff
@@ line 226 @@
   const draft = () => props.context.draft;

+  // A live update rebuilds the row; only a different draft clears the form.
   createEffect(
-    () => draft()._id,
+    createMemo(() => draft()._id),
     () => {
       setDecision(null);
@@ line 245 @@
     if (decision() === "reject") return note().trim().length > 0;
-    if (decision() === "supersede") return supersedingDraftId().length > 0;
+    if (decision() === "supersede")
+      return alternatives().some((row) => row._id === supersedingDraftId());
     return false;
@@ line 285 @@
     // (and unmount this bar) before the mutation promise resolves.
     const decidedId = draft()._id;
-    const decidedTitle = draft().title;
-    const onDecided = props.onDecided;
+    const { kind, title: decidedTitle } = draft();
+    const { onApproved, onDecided } = props;
     setBusy(true);
     setError(null);
@@ line 299 @@
             : {}),
         });
-        props.onApproved({
-          kind: draft().kind,
-          promotedId: String(result.promotedId),
-        });
+        onApproved({ kind, promotedId: String(result.promotedId) });
       } else if (selected === "reject") {
         await reject({
@@ line 529 @@
           >
             <option value="">Choose a pending draft…</option>
-            <For each={alternatives()}>
-              {(row) => <option value={row._id}>{row.title}</option>}
+            <For each={alternatives()} keyed={(row) => row._id}>
+              {(row) => <option value={row()._id}>{row().title}</option>}
             </For>
           </UISelect>
```

With `keyed` set to a function, the child receives an accessor, so read `row()._id`. `createMemo` is already imported. The decision now survives an update, so `canConfirm` must check that the chosen replacement is still in the queue. Without that check the button stays enabled and does nothing.

**Verify.** The same command passes all seven tests. Undo only the `canConfirm` change: the third new test fails. Restore it. The full UI command passes.

## Test plan

One test approves from the open queue and expects the message and the link after the live update. The other opens a supersede decision, chooses a replacement, types a note, pushes an unrelated update and expects all three to remain. The third chooses a replacement, removes that draft from the queue and expects a disabled confirm button.

## Done criteria

- [ ] An approval reports its result when the queue updates before the reply. Reject and supersede use the same code path: read it and confirm that nothing after the `await` reads a live row.
- [ ] Selecting a different draft still clears the form. The memo changes when the id changes.
- [ ] A replacement that has left the queue cannot be confirmed.
- [ ] `web/src/routes/agent-drafts.tsx` is at most 35,328 bytes.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 038 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the fixture change breaks an intent-review or agent-runs test after one correction. Those suites share the fixture.

## Maintenance notes

The same two patterns cause faults elsewhere: an effect that resets state from a row property, and `<select>` options in an unkeyed `<For>`. Plan [045](./045-fix-live-update-form-bugs.md) covers the known remaining lists. In review, ask for a memo or a key wherever a form depends on a live row.
