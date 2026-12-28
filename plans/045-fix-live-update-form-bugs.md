# Plan 045: Stop live updates from breaking open forms

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- web/src/components/source-recovery.tsx web/src/components/studio-comparison.tsx web/src/components/target-audio.tsx web/src/routes web/tests/ui` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

Four faults share one cause: a form reads a live Convex row at the wrong moment.

- On a Source that needs recovery, "Review current version and retry" sends the old version number, so the retry fails with the same message every time.
- Saving a new campaign title also sends the status the form opened with. If the campaign was paused elsewhere, saving the title makes it active again.
- "Set Active" on a campaign throws away an unsaved title at the next update.
- In nine other files, a live update recreates the options of a `<select>` and the browser drops the person's choice. In a tenth, it recreates an audio player while it plays.

## Current state

In Solid 2 a signal write is visible only after the next flush, but `requestSubmit()` runs the submit handler at once:

`web/src/components/source-recovery.tsx:463-468`

```tsx
                disabled={busy()}
                onClick={(event) => {
                  const form = event.currentTarget.form;
                  setExpectedUpdatedAt(props.source.updatedAt);
                  form?.requestSubmit();
                }}
```

The campaign form copies the status when it opens and always sends it:

`web/src/routes/weekly-turns.tsx:178-186`

```tsx

function buildDraft(campaign: Doc<"campaigns">): CampaignDraft {
  return {
    title: campaign.title,
    question: campaign.question,
    descriptionMd: campaign.descriptionMd ?? "",
    status: campaign.status,
  };
}
```

After activation it marks the whole form clean, so the next update replaces every field:

`web/src/routes/weekly-turns.tsx:276-283`

```tsx
        : null;
    heading?.focus();
    try {
      await props.onActivate(props.campaign._id);
      setDirty(false);
      setNotice("Active campaign updated.");
      // Activation bumps `updatedAt`, which reorders the list; moving the
      // card node resets focus inside it, so put it back on the heading.
```

Convex sends new row objects on every push, and `<For>` without `keyed` compares objects, so each push rebuilds every option.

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

- `web/src/components/source-recovery.tsx`, `web/src/routes/weekly-turns.tsx`.
- The files in the step 4 table.
- `web/tests/ui/vite.config.ts`: fixture alias and entry.
- `web/tests/ui/forms.html`, `forms-convex-fixture.ts`, `forms-fixture.tsx`, `forms.spec.ts`: create.

### Out of scope and constraints

Do not change any mutation, validator or label. Do not change `web/src/routes/agent-drafts.tsx` (plan [038](./038-keep-draft-decisions.md)). Do not key lists that hold no form control or player: they only redraw.

## Git workflow

Use the assigned implementation branch or `advisor/045-fix-live-update-form-bugs`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(web): stop live updates from breaking open forms`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the fixture and failing tests

`web/tests/ui/vite.config.ts`

```diff
@@ line 5 @@
 const essayIndex = "\0virtual:essay-index";
 const mockConvexFor = /\/(agent-drafts|agent-runs|intent-review-binding)\.tsx$/;
+const mockFormsFor = /\/(source-recovery|weekly-turns)\.tsx$/;

 // Standalone fixtures never import the app bootstrap, Clerk, or Convex client.
@@ line 15 @@
       resolveId(source, importer) {
         if (source === "virtual:essay-index") return essayIndex;
+        if (
+          source === "../integrations/convex" &&
+          importer &&
+          mockFormsFor.test(importer)
+        )
+          return new URL("./forms-convex-fixture.ts", import.meta.url).pathname;
         if (
           source === "../integrations/convex" &&
@@ line 42 @@
       "tests/ui/agent-runs.html",
       "tests/ui/search.html",
+      "tests/ui/forms.html",
     ],
   },
```

`web/tests/ui/forms.html` (new file)

```html
<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Form test fixture</title></head><body><main id="app"></main><script type="module" src="/tests/ui/forms-fixture.tsx"></script></body></html>
```

`web/tests/ui/forms-convex-fixture.ts` (new file)

```ts
import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { createSignal } from "solid-js";
export { describeError } from "../../src/integrations/convex/errors";

export const [calls, setCalls] = createSignal<
  Array<{ name: string; args: Record<string, unknown> }>
>([]);
export const [sourceVersion, setSourceVersion] = createSignal(1);

/** Records every call. A recovery write with an old version is refused. */
export function createMutation(mutation: FunctionReference<"mutation">) {
  return async (args: Record<string, unknown>) => {
    const name = getFunctionName(mutation);
    setCalls((previous) => [...previous, { name, args }]);
    if (
      name === "sources:requestSourceRecovery" &&
      args.expectedUpdatedAt !== sourceVersion()
    )
      throw new Error("Source changed since this form was opened.");
    return { transcriptQueued: false, pdfQueued: false };
  };
}
const unused = () => {
  throw new Error("Unexpected fixture call");
};
export const createAction = unused;
export const createQuery = unused;
export const createQueryWithStatus = unused;
```

`web/tests/ui/forms-fixture.tsx` (new file) renders `SourceRecovery` and `CampaignCard` with synthetic rows. The props of `CampaignCard` push the changed row before they resolve, as Convex does. A held save or activation pushes its row at once and resolves only on "Finish campaign save". It has a button for each event from elsewhere: "Change source elsewhere", "Pause campaign elsewhere", "Rename campaign elsewhere", "Push campaign update", "Hold campaign saves" and "Finish campaign save". An `<output aria-label="Calls">` lists the mutation calls. `CampaignCard` must be exported for this; do that part of step 3 now.

`web/tests/ui/forms.spec.ts` (new file) has eleven tests. "Base" is the result on the code before the fix:

| Test | Base |
|---|---|
| recovery retry sends the version the reviewer just looked at | fails |
| saving a title does not reactivate a campaign paused elsewhere | fails |
| a saved status is not sent again with a later title edit | fails |
| an edit made while a save runs is still unsaved (the title and a picked status) | fails |
| a status picked while a title save runs does not hold back a rename | fails |
| a status picked while an activation runs is still unsaved | passes |
| a save without an edit leaves the form live | passes |
| activating a campaign keeps an unsaved title edit | fails |
| activating after a status-only edit leaves the form live | passes |
| a picked status does not hold back a rename made elsewhere | fails |
| a recap saves a picked status first | passes |

**Verify.** `(cd web && vpx playwright test -c playwright.ui.config.ts forms --workers=1)`. The results match the table. The four tests that pass guard behavior that the fix must keep.

### 2. Fix the recovery retry

`web/src/components/source-recovery.tsx`

```diff
@@ line 1 @@
-import { createSignal, Show, untrack } from "solid-js";
+import { createSignal, flush, Show, untrack } from "solid-js";
 import type { Id } from "../../../convex/_generated/dataModel";
 import { api } from "../../../convex/_generated/api";
@@ line 464 @@
                 onClick={(event) => {
                   const form = event.currentTarget.form;
-                  setExpectedUpdatedAt(props.source.updatedAt);
+                  // submit() reads the version synchronously.
+                  flush(() => setExpectedUpdatedAt(props.source.updatedAt));
                   form?.requestSubmit();
                 }}
```

### 3. Fix the campaign form

`web/src/routes/weekly-turns.tsx`

```diff
@@ line 89 @@
   question: string;
   descriptionMd: string;
-  status: CampaignStatus;
 };

@@ line 97 @@
   question: string;
   descriptionMd?: string;
-  status: CampaignStatus;
+  status?: CampaignStatus;
 };

@@ line 182 @@
     question: campaign.question,
     descriptionMd: campaign.descriptionMd ?? "",
-    status: campaign.status,
   };
 }

-function CampaignCard(props: {
+export function CampaignCard(props: {
   campaign: Doc<"campaigns">;
   thesisTitleById: Map<string, string>;
@@ line 201 @@
     return previous && untrack(dirty) ? previous : buildDraft(campaign);
   });
+  // Unset means "whatever the campaign is now".
+  const [pickedStatus, setPickedStatus] = createSignal<CampaignStatus>();
   const [saving, setSaving] = createSignal(false);
   const [activating, setActivating] = createSignal(false);
@@ line 220 @@
   }

+  /** Forgets a settled pick, but not one made while the call ran. */
+  function settleStatus(settled: CampaignStatus | undefined) {
+    setPickedStatus((current) => (current === settled ? undefined : current));
+  }
+
   function clearNotice() {
     setNotice(null);
@@ line 227 @@
   async function saveCampaign() {
     const currentDraft = draft();
+    const status = pickedStatus();
     const title = currentDraft.title.trim();
     const question = currentDraft.question.trim();
@@ line 242 @@
         question,
         descriptionMd: currentDraft.descriptionMd.trim() || undefined,
-        status: currentDraft.status,
+        status,
       });
-      setDirty(false);
+      // An edit made while the save ran is still unsaved.
+      setDirty(dirty() && draft() !== currentDraft);
+      settleStatus(status);
       setNotice("Campaign updated.");
       // A save bumps `updatedAt`, which reorders the list and can drop focus
@@ line 266 @@
   async function handleActivate() {
     if (busy()) return;
+    const status = pickedStatus();
     setActivating(true);
     clearNotice();
@@ line 278 @@
     try {
       await props.onActivate(props.campaign._id);
-      setDirty(false);
+      settleStatus(status);
       setNotice("Active campaign updated.");
       // Activation bumps `updatedAt`, which reorders the list; moving the
@@ line 297 @@
     clearNotice();
     try {
-      if (dirty() && !(await saveCampaign())) return;
+      const unsaved = dirty() || pickedStatus() !== undefined;
+      if (unsaved && !(await saveCampaign())) return;
       await props.onCreateRecap(props.campaign._id);
     } catch (error) {
@@ line 393 @@
       <UISelect
         id={`campaign-${props.campaign._id}-status`}
-        value={draft().status}
+        value={pickedStatus() ?? props.campaign.status}
         onChange={(event) =>
-          updateDraft("status", event.currentTarget.value as CampaignStatus)
+          setPickedStatus(event.currentTarget.value as CampaignStatus)
         }
       >
```

The export in this diff was done in step 1. `api.campaigns.update` already accepts a missing status and leaves it unchanged.

The picked status has its own signal, so the draft and `dirty` hold text only. Do not put the status back in the draft: `draft() !== currentDraft` would then take a status picked during a save for a text edit, and the next save would send an old title.

**Verify.** All eleven tests pass.

### 4. Key the remaining lists

Apply the same edit to each list below. With a function in `keyed`, the child receives an accessor:

`web/src/routes/feedback.tsx`

```diff
@@ line 238 @@
         >
           <option value="">Select composition</option>
-          <For each={compositions() ?? []}>
-            {(item: Doc<"compositions">) => (
-              <option value={String(item._id)}>{item.title}</option>
-            )}
+          <For each={compositions() ?? []} keyed={(row) => row._id}>
+            {(item) => <option value={item()._id}>{item().title}</option>}
           </For>
         </UISelect>
```

| File | List | Key |
|---|---|---|
| `web/src/routes/feedback.tsx` | compositions | `_id` |
| `web/src/routes/compositions.tsx` | recipes, and earlier compositions | `_id` |
| `web/src/routes/recipes.tsx` | hypotheses (delete the unused `HypothesisRow` type) | `_id` |
| `web/src/routes/hypotheses.tsx` | theses in the create form | `_id` |
| `web/src/routes/hypothesis-detail.tsx` | theses | `_id` |
| `web/src/routes/failures.tsx` | theses filter | `_id` |
| `web/src/routes/thesis-detail.tsx` | attachable campaigns | `_id` |
| `web/src/routes/vocabulary-triage.tsx` | known targets | `_id` |
| `web/src/components/studio-comparison.tsx` | machine candidates | `artifactId` |
| `web/src/components/target-audio.tsx` | audio players | `artifactId` |

**Verify.** `vp run typecheck:web` and the full UI command pass. A missed `row()` call is a type error, with one exception: in `vocabulary-triage.tsx`, `target.name` on an accessor is the function's own name, so check by eye that it reads `target().name`.

## Test plan

The eleven browser tests cover steps 2 and 3. Ten single changes to the new code in `weekly-turns.tsx` each made a test fail. The browser suite can fail with an empty page if Docker starts a container on the same machine while the page loads: rerun it alone before you look for a fault. The keyed lists use the pattern that plan 038 tests in a browser; the type check covers each edit.

## Done criteria

- [ ] Every list in the step 4 table has `keyed`, and no other `<option>` in `web/src` is built from Convex rows in a `<For>` without it (`agent-drafts.tsx` belongs to plan 038).
- [ ] A retry after a conflict sends the version the reviewer saw.
- [ ] A campaign save sends a status only when the person changed it in this form.
- [ ] A change of the status alone never sends or keeps an old title.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 045 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if `api.campaigns.update` requires a status, or if a baselined file would pass its limit.

## Maintenance notes

The rule for reviewers: an option or player built from live rows needs a key, and a form sends a status only when the person picked one. The text fields are still sent together, so a title edit also sends the question and description that the form holds.
