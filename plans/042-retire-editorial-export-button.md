# Plan 042: Remove the "Export public snapshot" button

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/editorialArtifacts.ts convex/editorialExports.ts convex/_generated/api.d.ts web/src/routes/editorial.tsx harness/modules.ts harness/extractionCompletion.harness.test.ts scripts/export-editorial.ts .github/workflows/public-editorial-export.yml` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: [028](./028-extract-pasted-transcripts.md), which lowers the same count in `docs/feature-map/apis.md`. 035 also edits that file
- **Category**: security
- **Planned at**: commit `1aeaac7a`, 2026-12-25. Replaces an earlier 042 that kept the button and gave each export its own directory
- **Initial status**: TODO. The index tracks execution.

## Decisions made

Keith decided both on 2026-12-25.

1. **Remove the button and both export actions.**
2. **Remove the two internal helpers as well, and change one test to use the public query.** `getExportBundleInternal` and `setAstroExportMetadataInternal` exist only for the removed action. One harness test calls the first. It calls `getPublicExportBundle` instead, which runs the same code and is what the working export uses. Its assertions stay the same.

## Why this matters

The button writes files on the Convex server, where nobody reads them. Its action also takes a directory from the caller, and empties that directory before it writes. No screen or script passes one, but a wrong value would remove files on the server. The public files come from another route: a person starts the Public Editorial Export workflow on GitHub (`.github/workflows/public-editorial-export.yml`), which runs `scripts/export-editorial.ts`.

## Current state

`web/src/routes/editorial.tsx:84-87`

```tsx
      const result = await exportForAstro({});
      setNotice(
        `Exported ${result.exportedCount} public artifact(s) to ${result.manifestPath}.`,
      );
```

`convex/editorialExports.ts:17-23`

```ts
export const exportForAstroInternal = internalAction({
  args: {
    outputDir: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const outputDir = args.outputDir ?? "exports/public-editorial/v1";
    const appBaseUrl =
```

`convex/editorialExports.ts:39-40`

```ts
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
```

The script reads with `getPublicExportBundle` and records each export with `setAstroExportMetadata`. Both are public functions with `requireAuth`, and both stay.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test harness/extractionCompletion.harness.test.ts convex/phase4.test.ts convex/runtimeBoundaries.test.ts` | All named suites pass |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `web/src/routes/editorial.tsx`, `convex/editorialArtifacts.ts` (baselined; the change makes it smaller).
- `convex/editorialExports.ts`: delete.
- `convex/_generated/api.d.ts`: remove two lines by hand. Do not run codegen: it contacts the live backend.
- `harness/modules.ts` and one test in `harness/extractionCompletion.harness.test.ts`.
- `docs/feature-map.md`, `docs/feature-map/apis.md`, `docs/feature-map/surfaces.md`, `docs/feature-map/synthesis.md` and `docs/implementation-checkpoints.md`.

### Out of scope and constraints

Keep `scripts/export-editorial.ts`, its workflow, the tracked files in `exports/`, `getPublicExportBundle`, `listPublicExport`, `setAstroExportMetadata`, `buildExportEntry` and the `astro` field on artifacts. Keep the "ready for export" count on the page. Do not edit `docs/evidence/`, `docs/archive/` or `docs/frequency-candidate-semantic-review.md`: they record past states.

## Git workflow

Use the assigned implementation branch or `advisor/042-retire-editorial-export-button`. Keep one logical change. If asked to commit, use a subject such as `refactor(editorial): remove the export button that wrote on the server`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Remove the button

`web/src/routes/editorial.tsx`: remove the `exportForAstro` action, the three signals `notice`, `noticeError` and `exporting`, and the function `handleExport`. Then replace the first `UICard` with this one:

```tsx
      <UICard>
        <h1 class={pageTitleClass}>Editorial</h1>
        <p
          class={css({
            color: "zodiac.cream/66",
            lineHeight: "prose",
            maxW: "reading",
          })}
        >
          Curate public-safe narrative artifacts here. The Public Editorial
          Export workflow on GitHub writes the published ones for Astro.
        </p>
        <div
          class={css({
            display: "flex",
            gap: "2",
            flexWrap: "wrap",
            mt: "3",
          })}
        >
          <UIBadge tone="cream">{rows().length} artifacts</UIBadge>
          <UIBadge tone="gold">
            {publishedPublicCount()} ready for export
          </UIBadge>
        </div>
      </UICard>
```

Remove the imports that are now unused: `createSignal`, `UIButton`, `createAction` and `describeError`. `UINotice` is still used below.

**Verify.** `vp run typecheck:web` exits 0. `rg -n 'exportForAstro|handleExport' web/src` finds nothing.

### 2. Remove the actions and their helpers

Delete `convex/editorialExports.ts`. In `convex/editorialArtifacts.ts` delete the last three exports: `setAstroExportMetadataInternal`, `getExportBundleInternal` and `exportForAstro`. Fix its imports:

`convex/editorialArtifacts.ts`

```diff
@@ line 2 @@
 import { currentExtractions } from "./extractions";
 import type { Doc, Id } from "./_generated/dataModel";
-import { internal } from "./_generated/api";
-import {
-  action,
-  type DatabaseReader,
-  internalMutation,
-  internalQuery,
-  mutation,
-  query,
-} from "./_generated/server";
+import { type DatabaseReader, mutation, query } from "./_generated/server";
 import { type AppIdentity, requireAuth } from "./auth";
 import { creatorOf } from "./creatorIdentity";
```

`convex/_generated/api.d.ts`

```diff
@@ line 45 @@
 import type * as editorialArtifacts from "../editorialArtifacts.js";
-import type * as editorialExports from "../editorialExports.js";
 import type * as embeddings from "../embeddings.js";
@@ line 164 @@
   editorialArtifacts: typeof editorialArtifacts;
-  editorialExports: typeof editorialExports;
   embeddings: typeof embeddings;
```

`harness/modules.ts`

```diff
@@ line 42 @@
   "./editorialArtifacts.ts": () => import("../convex/editorialArtifacts"),
-  "./editorialExports.ts": () => import("../convex/editorialExports"),
   "./embeddings.ts": () => import("../convex/embeddings"),
```

`harness/extractionCompletion.harness.test.ts`

This file may not grow past 70,398 bytes and has 70,383. The diff below gives 70,393. Do not raise the limit.

```diff
@@ line 354 @@
-    const { t, sourceId } = await setup(true);
+    const { t, operator, sourceId } = await setup(true);
@@ line 398 @@
     await addArtifact(0);
-    const initial = await t.query(
-      internal.editorialArtifacts.getExportBundleInternal,
+    const initial = await operator.query(
+      api.editorialArtifacts.getPublicExportBundle,
       {},
@@ line 406 @@
     await expect(
-      t.query(internal.editorialArtifacts.getExportBundleInternal, {}),
+      operator.query(api.editorialArtifacts.getPublicExportBundle, {}),
     ).rejects.toThrow("Published export privacy coverage is incomplete");
```

**Verify.** `vp run typecheck:scripts` exits 0, and the focused tests pass.

### 3. Update the documents

- `docs/feature-map/apis.md`: remove `` , `exportForAstro` (a) `` from the `editorialArtifacts` row and change the declaration count on line 7 from 250 to 249. Plan 028 changed it from 251 to 250.
- `docs/feature-map/surfaces.md`: remove `` `editorialExports`, `` from the list of internal modules. On line 92, change "251 query, mutation and action exports" to "249 …": 028 did not lower this copy of the count.
- `docs/feature-map.md`: in the S09 row, change "phase4/editorialExports + script tests" to "phase4 + script tests". On line 72, change "251 declarations" to "249 declarations".
- `docs/feature-map/synthesis.md`: make the same change in the S09 row and replace "; export controls." with ". Export: the Public Editorial Export workflow.". In the S09 file list, replace the link to `convex/editorialExports.ts` with `[scripts/export-editorial.ts](../../scripts/export-editorial.ts)`.
- `docs/implementation-checkpoints.md`: remove the line `` - `editorialArtifacts:exportForAstro` ``.

**Verify.** `rg -n 'exportForAstro|editorialExports|ExportBundleInternal|MetadataInternal' --glob '!docs/evidence/**' --glob '!docs/archive/**' --glob '!plans/**' .` finds two lines, both in `docs/frequency-candidate-semantic-review.md`. Keep the final `.`: without a path, `rg` can wait for input.

## Test plan

The harness test "published export refuses incomplete shared privacy coverage" now checks the query that the real export uses. `convex/phase4.test.ts` covers the exported file format and `scripts/workflow-hardening.test.ts` the workflow; neither changes. No new test: this plan only removes code.

## Done criteria

- [ ] `/editorial` has no export button, still shows both counts and still lists the artifacts.
- [ ] No Convex function writes or removes files by a path from its caller.
- [ ] `scripts/export-editorial.ts` and its workflow are unchanged.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 042 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if another caller of a removed function has appeared.

## Maintenance notes

After the deploy, a browser tab that still shows the old page gives an error when somebody presses the button. A reload fixes it. If a button is wanted again, let it start the GitHub workflow instead of writing on the server.
