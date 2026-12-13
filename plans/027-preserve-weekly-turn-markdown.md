# Plan 027: Preserve authored Markdown in Weekly Turns

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat d673fafa..HEAD -- convex/weeklyBriefs.ts convex/shared/weeklyMetadataFooter.ts convex/weeklyNotion.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `d673fafa`, 2026-12-13. Excerpts use this revision.
- **Status**: IN PROGRESS. [#321](https://github.com/Resonant-Projects/frequency-music/pull/321) fixed generation. Notion export still drops examples.

## Why this matters

The editor can show the full Weekly Turn while the published page loses a rhythm example and the listening notes that follow it. The exporter treats saved Markdown as if it still contained a model response footer.

## Current state

**Completed in #321.** `convex/shared/weeklyMetadataFooter.ts:4-16` identifies the final top-level JSON fence. `parseBriefResponse` in `convex/weeklyBriefs.ts:398-440` removes it only when it supplies a supported todo or prompt. The parser tests cover list examples and inline code. On December 13 the two existing Weekly Turn suites passed all 14 tests with `APP_ENV=test vp test convex/weeklyBriefs.test.ts harness/weeklyBriefs.harness.test.ts`.

**Remaining loss.** `publishToNotion` passes the stored `brief.bodyMd` to the converter at `convex/weeklyBriefs.ts:1197`. Running the converter offline on a heading followed by a fenced example produced just the heading. With two examples, it also lost the intervening listening result. The expression below can match the first opener through the last closer.

`convex/weeklyBriefs.ts:1032-1043`

````ts
function stripTrailingFencedBlock(md: string): string {
  const trimmed = md.trimEnd();
  const match = trimmed.match(
    /^(?<body>[\s\S]*?)\n```(?:[a-zA-Z0-9_-]+)?[^\n]*\n[\s\S]*\n```$/,
  );

  return match?.groups?.body?.trimEnd() ?? trimmed;
}

function markdownToNotionBlocks(md: string): NotionBlock[] {
  const blocks: NotionBlock[] = [];
  const lines = stripTrailingFencedBlock(md).split("\n");
````

Deleting the strip alone would still let the prose formatter trim examples and turn their contents into headings or bullets at `convex/weeklyBriefs.ts:1046-1126`. Plan 031 separately covers the 100-block limit.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts harness/weeklyBriefs.harness.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/weeklyBriefs.ts`: existing, 38,687 bytes maximum at planning time.
- `convex/weeklyNotion.ts`: create a pure converter module without registered functions.
- `convex/briefMarkdownExport.test.ts`: create.

### Out of scope and constraints

Leave generation, the footer helper and parser tests unchanged. Treat the saved body, including human edits, as Markdown at export. Preserve the public parser export, the prompt, the recency gate, edit captures, text-only weekly delivery and Notion request limits. Do not rewrite historical rows, add a Markdown dependency or change prose formatting.

## Git workflow

Use the assigned implementation branch or `advisor/027-preserve-weekly-turn-markdown`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): preserve fenced examples in Weekly Turn exports`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Reproduce the loss at publication

Create `convex/briefMarkdownExport.test.ts`. Use `convexTest(schema, modules)` to insert an edited private brief. Provide inert configuration, intercept every fetch and call `api.weeklyBriefs.publishToNotion` as a test writer. Capture the request body, return a fake page ID and restore stubs after each test.

Start with `# Week`, a blank line and a terminal three-backtick text fence containing `# Set the tempo`, a blank line, `- beat` and `* accent`. Assert the heading and one literal paragraph whose joined rich text equals the complete fenced example. Repeat with two examples separated by `## Listening result` and `The rhythm changed.`. Make the second example a JSON fence containing a todo. Check all blocks in order. Saved JSON is authored text, even at the end.

**Verify.** `APP_ENV=test vp test convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts harness/weeklyBriefs.harness.test.ts`. The new cases receive only the Week heading. The existing suites pass.

### 2. Preserve literal spans during conversion

Move `NotionRichText`, `NotionBlock`, `chunkText` and `markdownToNotionBlocks` into `convex/weeklyNotion.ts`. Import the converter in `weeklyBriefs.ts`. Delete `stripTrailingFencedBlock` and perform no metadata detection on the saved body.

Separate fenced blocks from prose before formatting. Use the existing Markdown lexer for block recognition where practical. Read the original source slices to preserve indentation, delimiters, trailing spaces, blank lines and line endings. Token text alone loses formatting. For list items, account for the marker and padding before testing the fence indentation. End an unterminated span at its container boundary or end of input.

Flush preceding prose and emit the fenced span as literal paragraphs. Split rich text into pieces of at most 2,000 UTF-16 units without breaking a surrogate pair. Group at most 100 pieces per paragraph with no inserted separators. Resume the existing prose conversion after the fence.

Return the complete ordered block list. Remove the converter's slice. Until 031, enforce both limits in `publishToNotion` before the single create request. Serialize the complete create body once, including parent, properties and children. Send that exact string only if it has at most 100 children and at most 500,000 UTF-8 bytes. On overflow, report that the Turn exceeds single-page request limits. Leave the brief unchanged and send nothing. Never finalize a truncated page.

**Verify.** `APP_ENV=test vp test convex/briefMarkdownExport.test.ts` passes both cases with one mocked page creation each. `rg -n 'stripTrailingFencedBlock' convex/weeklyBriefs.ts convex/weeklyNotion.ts` finds no matches. `vp run typecheck:scripts` exits 0.

### 3. Check boundaries and formatting

After `- item`, indent an opening fence, heading, blank line, bullet and matching closer by four spaces. Compare the literal span including indentation and confirm that a dedented heading converts normally. Check ordinary bullets outside the example. Exercise a 200,001-letter ASCII span and an emoji crossing the chunk boundary. Reassemble each span from all its paragraphs and compare it with the input.

**Verify.** `APP_ENV=test vp test convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts harness/weeklyBriefs.harness.test.ts` passes. The long example spans multiple paragraphs within the rich-text limits. Each successful fixture needs one request. Oversized fixtures send none.

## Test plan

Check 98 headings, two adjacent short text fences and a final heading. The old converter merges the examples into one paragraph. Separating them creates 101 blocks. Assert the converter retains the last heading and the action rejects the oversized request. Repeat with 90 headings of 1,500 emoji each, which exceed 500,000 bytes even without the page properties. Check both limits independently, including exact fits and overflow caused by the properties. On refusal assert zero fetches and unchanged visibility, publication time and page ID. Plan 031 will convert these refusal tests to successful batched delivery tests.

Include CRLF, tilde fences, a longer closing run with trailing whitespace, literal shorter runs, an unterminated example and an inline backtick span before an ordinary heading. Assert exact example content and the surrounding block types. Keep the tests independent of future page batching.

## Done criteria

- [x] Generation preserves examples and extracts the supported terminal footer in #321.
- [ ] Export preserves the full examples, intervening prose and ordinary formatting in the mocked page request. Oversized Turns remain unpublished with an explicit error.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 027 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if another consumer relies on stripping saved examples or if mocked publication cannot be isolated. Never discard uncertain text to make a test pass.

## Maintenance notes

The generation parser owns the footer contract. Export cannot restore already truncated Turns. Keep `markdownToNotionBlocks` free of prompt parsing when publication is split into batches.
