# Plan 049: Make operator text scripts safe and honest about failures

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- scripts/lib/ingest.ts scripts/lib/ingest.test.ts scripts/smart-fetch.ts scripts/ingest-manifest.ts scripts/fetch-full-articles.ts scripts/fetch-notion-full-text.ts scripts/fetch-readwise-articles.ts scripts/fetch-youtube-transcripts.ts scripts/sync-notion-tag.ts convex/sources.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Decisions for the maintainer

1. **One existing fixture changes.** A test in `scripts/lib/ingest.test.ts` uses 2,000 repeated letters as a full article. That is one word, which the new check refuses, so it becomes `"full text ".repeat(200)`. Its assertions stay. Default: approved with this plan.
2. **A reported access change allows a refetch.** When a person marks a Source as "Access changed", the scripts may fetch it again. They never replace text that a person supplied. Default: allow it, because the report means that the page can now be read.

## Why this matters

The refetch scripts replace a Source's text with what they download. They accept a longer page even when it is a bot check or a teaser, so a good short text can be replaced by "Just a moment…". They also do not say which version they read, so a change made during the download is overwritten.

Seven scripts exit 0 after failures. A cron job or a shell `&&` therefore treats a failed run as a success.

## Current state

`scripts/lib/ingest.ts:218-229`

```ts
      try {
        const result = await fetchText(source.canonicalUrl);
        if (!result.ok || result.text.length <= currentLength) {
          log(`  ⏭ no better text${result.ok ? "" : ` (${result.error})`}`);
          summary.skipped++;
        } else {
          await client.mutation(api.sources.updateText, {
            id: source._id,
            rawText: result.text.slice(0, TEXT_CAP),
            devBypassSecret,
          });
          log(`  ✓ updated: ${result.text.length} chars`);
```

`convex/sources.ts:462-474` refuses to overwrite text that a person supplied, but only when the caller sends no version:

`convex/sources.ts:463-468`

```ts
      source.status === "archived" ||
      ((source.metadata?.sourceRecovery?.providedAt !== undefined ||
        source.metadata?.sourceRecovery?.accessChangedAt !== undefined) &&
        args.expectedUpdatedAt === undefined)
    ) {
      throw new ConvexError({
```

**This matters for the fix.** Sending `expectedUpdatedAt` without another check would let a refetch overwrite a person's text. The script must skip a Source with `providedAt` itself. `accessChangedAt` is different: it means that a person reported that the page can now be read, so a refetch that sends a version is wanted.

`unextractableTextReason` in `convex/shared/sourceText.ts` already recognizes bot walls, teasers and very short text.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test scripts/lib/ingest.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `scripts/lib/ingest.ts`, `scripts/lib/ingest.test.ts`, `scripts/smart-fetch.ts`.
- Exit codes only: `scripts/ingest-manifest.ts`, `scripts/fetch-full-articles.ts`, `scripts/fetch-notion-full-text.ts`, `scripts/fetch-readwise-articles.ts`, `scripts/fetch-youtube-transcripts.ts`, `scripts/sync-notion-tag.ts`.

### Out of scope and constraints

Do not run any of these scripts: they contact production. Do not change `convex/`, the rate limits, the selection of Sources by status, or first-time ingestion. Do not touch `scripts/archive/`.

## Git workflow

Use the assigned implementation branch or `advisor/049-guard-operator-text-scripts`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(scripts): refuse unusable text and report failures`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`scripts/lib/ingest.test.ts`

```diff
@@ line 14 @@
 vi.mock("varlock/auto-load", () => ({}));

-import { type MinimalClient, createSourceIngestor } from "./ingest";
+import {
+  type MinimalClient,
+  createSourceIngestor,
+  textUpdater,
+} from "./ingest";
+import type { Id } from "../../convex/_generated/dataModel";

 type Call = {
@@ line 215 @@
       rateMs: 0,
       fetchText: () =>
-        Promise.resolve({ ok: true as const, text: "F".repeat(2000) }),
+        Promise.resolve({ ok: true as const, text: "full text ".repeat(200) }),
       log: () => {},
     });
@@ line 266 @@
     ).toBe(0);
   });
+
+  test("keeps supplied text, refuses a bot wall and names the version it read", async () => {
+    const row = (id: string, extra: object = {}) => ({
+      _id: id,
+      type: "url",
+      status: "text_ready",
+      canonicalUrl: `https://${id}.example`,
+      rawText: "short",
+      title: id,
+      updatedAt: 7,
+      ...extra,
+    });
+    const { client, calls } = fakeClient({
+      "sources:listByStatus": () => [
+        row("supplied", { metadata: { sourceRecovery: { providedAt: 1 } } }),
+        row("walled"),
+        row("open", { metadata: { sourceRecovery: { accessChangedAt: 1 } } }),
+      ],
+      "sources:updateText": () => null,
+    });
+    const ingestor = createSourceIngestor({
+      client,
+      rateMs: 0,
+      fetchText: async (url) => ({
+        ok: true as const,
+        text: url.includes("walled")
+          ? "Just a moment... Performing security verification. This website uses a security service to protect against malicious bots."
+          : "full text ".repeat(200),
+      }),
+      log: () => {},
+    });
+    expect(await ingestor.refetchByStatus(["text_ready"])).toEqual({
+      updated: 1,
+      skipped: 1,
+      failed: 0,
+    });
+    const updates = calls.filter((call) => call.name === "sources:updateText");
+    expect(updates.map((call) => call.args)).toMatchObject([
+      { id: "open", expectedUpdatedAt: 7 },
+    ]);
+  });
+});
+
+describe("textUpdater", () => {
+  const setup = (source: unknown) => {
+    const saved: unknown[] = [];
+    const client = {
+      query: async () => source,
+      mutation: async (_ref: unknown, args: unknown) => void saved.push(args),
+    } as unknown as MinimalClient;
+    return { saved, updater: () => textUpdater(client, "s1" as Id<"sources">) };
+  };
+
+  test("saves against the version read before the fetch", async () => {
+    const { saved, updater } = setup({ updatedAt: 7 });
+    const save = await updater();
+    await save("full text ".repeat(20));
+    expect(saved).toMatchObject([{ id: "s1", expectedUpdatedAt: 7 }]);
+  });
+
+  test("refuses unusable text and Sources it must not touch", async () => {
+    const { saved, updater } = setup({ updatedAt: 7 });
+    await expect((await updater())("too short")).rejects.toThrow("2 words");
+    await expect(setup(null).updater()).rejects.toThrow("not found");
+    await expect(
+      setup({
+        updatedAt: 7,
+        metadata: { sourceRecovery: { providedAt: 1 } },
+      }).updater(),
+    ).rejects.toThrow("supplied");
+    expect(saved).toEqual([]);
+  });
 });
```

**Verify.** `APP_ENV=test vp test scripts/lib/ingest.test.ts`. The new tests fail.

### 2. Guard the shared module

`scripts/lib/ingest.ts`

```diff
@@ line 6 @@
 import { api } from "../../convex/_generated/api";
 import type { Id } from "../../convex/_generated/dataModel";
+import { unextractableTextReason } from "../../convex/shared/sourceText";
 import type { SourceStatus } from "../../convex/shared/statuses";
 import {
@@ line 70 @@
   rawText?: string;
   title?: string;
+  updatedAt: number;
+  metadata?: {
+    sourceRecovery?: { providedAt?: number };
+  };
+}
+
+/** A person supplied this text; never replace it with a download. */
+function hasSuppliedText({ metadata }: Pick<SourceRow, "metadata">): boolean {
+  return metadata?.sourceRecovery?.providedAt !== undefined;
 }

@@ line 208 @@
         const hasUrl = source.canonicalUrl?.startsWith("http") ?? false;
         const typeMatches = types === undefined || types.includes(source.type);
-        return typeMatches && hasUrl && textLength < minLength;
+        return (
+          typeMatches &&
+          hasUrl &&
+          textLength < minLength &&
+          !hasSuppliedText(source)
+        );
       })
       .slice(0, limit);
@@ line 218 @@
       try {
         const result = await fetchText(source.canonicalUrl);
-        if (!result.ok || result.text.length <= currentLength) {
-          log(`  ⏭ no better text${result.ok ? "" : ` (${result.error})`}`);
+        const refused = result.ok
+          ? unextractableTextReason(result.text)
+          : result.error;
+        if (!result.ok || refused || result.text.length <= currentLength) {
+          log(`  ⏭ no better text${refused ? ` (${refused})` : ""}`);
           summary.skipped++;
         } else {
@@ line 225 @@
             id: source._id,
             rawText: result.text.slice(0, TEXT_CAP),
+            expectedUpdatedAt: source.updatedAt,
             devBypassSecret,
           });
@@ line 256 @@
   return { alreadyIngested, ingest, refetchByStatus };
 }
+
+/**
+ * Reads the Source before the slow fetch, so a change made meanwhile is a
+ * conflict and not an overwrite. The returned save throws on unusable text.
+ */
+export async function textUpdater(client: MinimalClient, id: Id<"sources">) {
+  const devBypassSecret = getDevBypassSecret();
+  const source = await client.query(api.sources.get, { id, devBypassSecret });
+  if (!source) throw new Error(`Source ${id} not found`);
+  if (hasSuppliedText(source))
+    throw new Error(`Source ${id} holds text a person supplied`);
+  return async (text: string) => {
+    const refused = unextractableTextReason(text);
+    if (refused) throw new Error(refused);
+    await client.mutation(api.sources.updateText, {
+      id,
+      rawText: text,
+      expectedUpdatedAt: source.updatedAt,
+      devBypassSecret,
+    });
+  };
+}
```

**Verify.** The suite passes.

### 3. Use it in `smart-fetch.ts`

`scripts/smart-fetch.ts`

```diff
@@ line 9 @@
  */
 import "varlock/auto-load";
-import { api } from "../convex/_generated/api";
 import type { Id } from "../convex/_generated/dataModel";
-import { getConvexClient, getDevBypassSecret } from "./lib/convexClient";
+import { getConvexClient } from "./lib/convexClient";
 import { type FetchResult, fetchViaJina } from "./lib/fetchText";
-import { createSourceIngestor } from "./lib/ingest";
+import { createSourceIngestor, textUpdater } from "./lib/ingest";

 interface SmartResult {
@@ line 154 @@
       `\nDone: ${summary.updated} updated, ${summary.skipped} skipped, ${summary.failed} failed`,
     );
+    if (summary.failed > 0) process.exitCode = 1;
     return;
   }
@@ line 164 @@
   }

+  const update = sourceId
+    ? await textUpdater(
+        getConvexClient({ useCurrentDeploymentDefault: true }),
+        sourceId as Id<"sources">,
+      )
+    : undefined;
   console.error(`Fetching: ${url}`);
   const result = await smartFetch(url);
   console.error(`Method: ${result.method}, Chars: ${result.chars}`);

-  if (sourceId && result.chars > 200) {
-    await getConvexClient({ useCurrentDeploymentDefault: true }).mutation(
-      api.sources.updateText,
-      {
-        id: sourceId as Id<"sources">,
-        rawText: result.text,
-        devBypassSecret: getDevBypassSecret(),
-      },
-    );
+  if (update) {
+    await update(result.text);
     console.error("✓ Updated in Convex");
   }
@@ line 186 @@
 }

-main().catch(console.error);
+main().catch((error: unknown) => {
+  console.error(error);
+  process.exitCode = 1;
+});
```

### 4. Report failures

In the other six scripts, set `process.exitCode = 1` after the final summary line when the failure count is above zero. The count is `summary.failed`, `failed` or `errors`, depending on the script. In `fetch-readwise-articles.ts` and `fetch-youtube-transcripts.ts`, also replace `main().catch(console.error)` with the handler shown above for `smart-fetch.ts`.

**Verify.** `rg -n 'catch\(console\.error\)' scripts --glob '!**/archive/**'` finds only four scripts that are outside this plan: `find-dupes`, `audit-extractions`, `build-bibliography` and `list-extraction-ids`. `vp run typecheck:scripts` exits 0.

## Test plan

The tests use a fake client. They check that supplied text is never fetched again, that a Source with changed access still is, that a bot wall is refused, that the version is sent, and that `textUpdater` refuses a missing, supplied or unusable text.

## Done criteria

- [ ] No script replaces text with a bot wall, a teaser or fewer than 25 words.
- [ ] No script replaces text that a person supplied. A Source whose access a person reported as changed can still be fetched again.
- [ ] Every script in scope exits with a nonzero code when an item fails.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 049 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if `sources.updateText` has changed its version or recovery rules.

## Maintenance notes

Use `exitCode`, not `process.exit()`, so output is flushed. If a cron job runs one of these scripts, it may now report failures that were hidden before; that is the purpose. In the long run the check for supplied text belongs in `updateText` itself, for callers that send a version too.
