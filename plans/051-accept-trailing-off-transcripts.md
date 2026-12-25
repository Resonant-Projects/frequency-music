# Plan 051: Accept transcripts whose speaker trails off

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/shared/sourceText.ts convex/extractInternal.ts convex/sources.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: [028](./028-extract-pasted-transcripts.md), which lets pasted transcripts reach this check. Shares `convex/sources.ts` with 033
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

Issue [#327](https://github.com/Resonant-Projects/frequency-music/issues/327). A short text that ends in an ellipsis is treated as a cut-off feed teaser and parked for review. In a video transcript an ellipsis means that the speaker trailed off. Short video transcripts with that ending are therefore refused, although they are complete.

## Current state

`convex/shared/sourceText.ts:22-25`

```ts
  // A truncated description: an ellipsis or a bracketed one closes the text.
  /(?:\[\s*(?:…|\.\.\.|&hellip;)\s*\]|…|&hellip;|\.\.\.)$/,
];

```

The function gets only the text, so it cannot know that the text was spoken. Four callers check a stored Source: `convex/extractInternal.ts:416`, `:822`, `:875` and `convex/sources.ts:158`. All four use `rawText`, or else `transcript`.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/spokenTranscript.test.ts convex/operatorExtraction.test.ts convex/extractions.test.ts convex/sourceTextWriters.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/shared/sourceText.ts`.
- `convex/extractInternal.ts` (baselined at 35,062 bytes; about 185 are free), `convex/sources.ts`.
- `convex/spokenTranscript.test.ts`: create.

### Out of scope and constraints

Do not change the word limits, the bot-wall check, the other markers, or callers that check newly captured web text. Do not reprocess parked Sources.

## Git workflow

Use the assigned implementation branch or `advisor/051-accept-trailing-off-transcripts`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): accept transcripts whose speaker trails off`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`convex/spokenTranscript.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api, internal } from "./_generated/api";
import { MODELS } from "./llm";
import schema from "./schema";
import { extractionInputHash } from "./shared/extractionPrompt";

const BYPASS = "operator-secret";
beforeEach(() => {
  vi.stubEnv("AUTH_BYPASS_ENABLED", "true");
  vi.stubEnv("AUTH_BYPASS_SECRET", BYPASS);
});
afterEach(() => void vi.unstubAllEnvs());

const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");

type Field = "transcript" | "rawText";

async function setup(type: "youtube" | "rss", text: string, field: Field) {
  const t = convexTest(schema, modules);
  const sourceId = await t.run((ctx) =>
    ctx.db.insert("sources", {
      type,
      title: type,
      [field]: text,
      status: "text_ready",
      dedupeKey: type,
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  return { t, sourceId, inputHash: await extractionInputHash(text) };
}

async function verdicts(
  type: "youtube" | "rss",
  text: string,
  field: Field = type === "youtube" ? "transcript" : "rawText",
) {
  const exported = await setup(type, text, field);
  const { page } = await exported.t.query(api.sources.operatorExtractionPage, {
    devBypassSecret: BYPASS,
  });
  const admitted = await setup(type, text, field);
  const admission = await admitted.t.mutation(
    internal.extractInternal.beginExtraction,
    { sourceId: admitted.sourceId, model: MODELS.sonnet },
  );
  const parked = await setup(type, text, field);
  const parking = await parked.t.mutation(
    internal.extractInternal.parkOperatorUnextractable,
    { sourceId: parked.sourceId, inputHash: parked.inputHash },
  );
  const stored = await setup(type, text, field);
  const storing = await stored.t.mutation(
    internal.extractInternal.storeOperatorExtraction,
    {
      sourceId: stored.sourceId,
      inputHash: stored.inputHash,
      model: MODELS.sonnet,
      summary: "Summary",
      claims: [],
      compositionParameters: [],
      topics: [],
      openQuestions: [],
    },
  );
  return {
    exportRefuses: page[0]?.unextractable !== undefined,
    admissionRefuses: admission.skipped === true,
    storeRefuses: "skipped" in storing,
    parks: parking.parked,
  };
}

const refused = {
  exportRefuses: true,
  admissionRefuses: true,
  storeRefuses: true,
  parks: true,
};
const accepted = {
  exportRefuses: false,
  admissionRefuses: false,
  storeRefuses: false,
  parks: false,
};

test.each(["...", "…", "&hellip;"])(
  "a speaker trailing off with %s is not a feed excerpt",
  async (ending) => {
    expect(await verdicts("youtube", words + ending)).toEqual(accepted);
    expect(await verdicts("rss", words + ending)).toEqual(refused);
  },
);

test("a video's cut-off description is still a feed excerpt", async () => {
  expect(await verdicts("youtube", `${words}...`, "rawText")).toEqual(refused);
});

test.each([`${words} [...]`, `${words}. Read more`, "word ".repeat(10)])(
  "a transcript still fails the other checks: %#",
  async (text) => {
    expect(await verdicts("youtube", text)).toEqual(refused);
  },
);
```

**Verify.** `APP_ENV=test vp test convex/spokenTranscript.test.ts`. The three "trailing off" cases fail and four pass.

### 2. Split the marker

`convex/shared/sourceText.ts`

```diff
@@ line 20 @@
   // a closing bracket or a line break, so "wanted to read more." is prose.
   /(?:[.!?…"”’)\]]\s*|\n\s*)(?:read more|continue reading|keep reading|read the full (?:article|story|post))\s*(?:→|»|›|&rarr;|&raquo;|…|\.\.\.)?\s*[.!]?$/i,
-  // A truncated description: an ellipsis or a bracketed one closes the text.
-  /(?:\[\s*(?:…|\.\.\.|&hellip;)\s*\]|…|&hellip;|\.\.\.)$/,
+  // A truncated description: a bracketed ellipsis closes the text.
+  /\[\s*(?:…|\.\.\.|&hellip;)\s*\]$/,
 ];
+// A bare closing ellipsis marks a truncated description, but in a transcript
+// it is a speaker trailing off.
+const TRAILING_ELLIPSIS = /(?:…|&hellip;|\.\.\.)$/;

 /** Why captured text should not be extracted, or null when it should. */
 export function unextractableTextReason(
   text: string,
-  options: { allowExcerpt?: boolean } = {},
+  options: { allowExcerpt?: boolean; spoken?: boolean } = {},
 ): string | null {
   const trimmed = text.trim();
@@ line 48 @@
     !options.allowExcerpt &&
     words <= EXCERPT_MAX_WORDS &&
-    EXCERPT_MARKERS.some((marker) => marker.test(prose))
+    (EXCERPT_MARKERS.some((marker) => marker.test(prose)) ||
+      (!options.spoken && TRAILING_ELLIPSIS.test(prose)))
   ) {
     return `Captured text is a ${words}-word feed excerpt; the full text was not captured.`;
@@ line 54 @@
   return null;
 }
+
+/** The same check for the text a stored Source would send to Extraction. */
+export function unextractableSourceReason(source: {
+  type: string;
+  rawText?: string;
+  transcript?: string;
+}): string | null {
+  return unextractableTextReason(source.rawText || source.transcript || "", {
+    spoken: source.type === "youtube" && !source.rawText,
+  });
+}
```

### 3. Pass the Source at the four callers

Replace each call with `unextractableSourceReason(source)`, or `(checked.source)` where the caller has `checked`. For example:

`convex/extractInternal.ts`

```diff
@@ line 820 @@
     );
     if (checked.outcome) return checked.outcome;
-    const refused = unextractableTextReason(checked.content);
+    const refused = unextractableSourceReason(checked.source);
     if (refused) {
       await setSourceStatus(ctx, checked.source, "review_needed", {
```

Fix the imports. `convex/sources.ts` still uses the old function elsewhere, so it imports both.

**Verify.** All focused suites pass.

## Test plan

Each case runs the export, the admission, the operator's store and the parking path on the same words, so each of the four callers is covered, once as a video transcript and once as a feed item. A bracketed ellipsis, "Read more" and a very short text still fail in a transcript, and so does a cut-off description stored in a video's `rawText`. No test covers the `youtube` type condition: it is a limit of today, not a rule to protect.

## Done criteria

- [ ] A YouTube transcript that ends in "…" or "..." is accepted by all three paths.
- [ ] The same words from a feed are still refused.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 051 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the four paths no longer read the text from the same fields.

## Maintenance notes

Only `youtube` Sources without `rawText` count as spoken. Add podcasts here when they get transcripts. Sources that were parked for this reason stay parked. "Request recovery" does not release them, because it only queues a video that has no transcript yet. To release one, paste its transcript again as a transcript, without the final ellipsis: the check on newly pasted text still refuses that ending. Close the issue when this lands.
