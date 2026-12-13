# Plan 027: Preserve authored Markdown in Weekly Turns

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/weeklyBriefs.ts convex/briefMetadata.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A Weekly Turn that includes a fenced rhythm example, a listening result and final JSON metadata can be saved with only the title left. The parser takes metadata from the first matching JSON example and strips text with a different expression. Publication can strip a second section from an edited body.

## Current state

`convex/weeklyBriefs.ts:352-363` asks for a final JSON block containing `todo` and `studioPrompts`. The generated body is saved as `parsed.cleanBodyMd` at line 944. These two independent matches can span different blocks:

`convex/weeklyBriefs.ts:397-405`

````ts
export function parseBriefResponse(text: string): ParsedBriefMetadata {
  let todo: string[] = [];
  let studioPrompts: StudioPromptVariants = { ...DEFAULT_STUDIO_PROMPTS };

  const jsonMatch = text.match(/```json\s*(\{[\s\S]*?\})\s*```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1] ?? "{}") as {
        todo?: unknown;
````

`convex/weeklyBriefs.ts:1038-1049`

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

The existing `convex/weeklyBriefs.test.ts:17-40` checks a single metadata block. Preserve its normalized todo and prompt defaults:

`convex/weeklyBriefs.test.ts:33-39`

```ts
    const parsed = parseBriefResponse(response);

    expect(parsed.todo).toEqual(["Try branch A", "Print comparison bounce"]);
    expect(parsed.studioPrompts.tenMinuteMd).toBe("Ten minute prompt");
    expect(parsed.studioPrompts.thirtyMinuteMd).toBe("Thirty minute prompt");
    expect(parsed.studioPrompts.ninetyMinuteMd).toBe("Ninety minute prompt");
    expect(parsed.cleanBodyMd).toBe("# Week of March 26\n\nResearch summary.");
```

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
- `convex/briefMetadata.ts`: create.
- `convex/weeklyBriefs.test.ts`: existing.
- `convex/briefMarkdownExport.test.ts`: create.

### Out of scope and constraints

Only recognize the model's terminal metadata during generation. Treat the saved body, including human edits, as Markdown at export. Preserve the public parser export, the prompt, the recency gate, edit captures, text-only weekly delivery and Notion request limits. Do not rewrite historical rows, add a Markdown dependency or change prose formatting.

## Git workflow

Use the assigned implementation branch or `advisor/027-preserve-weekly-turn-markdown`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): preserve authored Markdown in Weekly Turns`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Capture a minimal loss case

In `convex/weeklyBriefs.test.ts`, join lines with LF: a title, an opening three-backtick `text` line, `beat 1`, its closing fence, `## Listening result`, `The rhythm changed.`, then a fenced JSON object with `todo: ["Listen again"]`. Compare the entire retained body to the original prefix, not just the heading. Add an earlier JSON example with a different todo to prove the last block supplies both decisions. In a separate fixture, open a three-backtick `text` block, write a literal three-backtick `json` line and `{"todo":["Example only"]}`, then close the text block with one bare fence. Expect the entire example including its closing fence and the default metadata.

**Verify.** `APP_ENV=test vp test convex/weeklyBriefs.test.ts harness/weeklyBriefs.harness.test.ts`. Only new cases fail. On the first fixture the old body is just the title.

### 2. Split the terminal block once

Create `convex/briefMetadata.ts` as a pure helper. Scan lines in order and track the open fence's character and length. Recognize backtick and tilde fences of at least three characters with up to three spaces relative to the current container. For a list, track the content column from each marker and its following padding. Match continuation lines against that column, including nested items, before applying the three-space rule. Leave the list when a new block dedents out of it. Close a list-contained span at its container boundary if the item ends without a closer. Never strip indentation from the saved slice. For example, four spaces after a line containing `- item` leave two spaces relative to that item.

A backtick opener cannot have backticks in its info string. Close only on a matching run at least as long, with up to three container-relative spaces and only spaces or tabs after it. Ignore that whitespace for recognition only. Inside a fence, treat a labelled opener as example content.

Reserve metadata for a top-level three-backtick `json` opener at column zero outside any fence, paired with its own closing fence on the final nonblank line. A list marker, quote prefix, tab or even one leading space excludes an opener from metadata. Still track indented examples as fenced content. If the producer indents what looks like a footer, keep it as authored text rather than guessing. Keep the original offsets for slicing. Handle LF and CRLF while preserving original body bytes apart from the existing final `trimEnd`. Parse that one payload once. Recognize a non-array object with a supported todo or prompt field. If missing, unrelated, malformed or ambiguous, return the entire trimmed input and defaults. Do not choose an earlier example instead.

Keep the existing per-field parsing in `parseBriefResponse`, including a string todo, string arrays and each studio prompt fallback. Use the split result for both the values and `cleanBodyMd`. Delete `stripTrailingFencedBlock`.

In `markdownToNotionBlocks`, consume the saved Markdown directly, without a second metadata pass. Reuse the scan in `briefMetadata.ts` to separate prose and fenced spans at export. Flush the prose buffer before a fence. Emit each fenced span as literal paragraphs, including delimiters, indentation, blank lines and any unterminated remainder. Keep each `chunkText` piece within 2,000 UTF-16 units without breaking a surrogate pair. Group at most 100 pieces per paragraph. Do not add separators or run heading or bullet parsing on those paragraphs. Resume existing conversion for prose after the fence. Keep the 100-block limit until 031. If necessary to meet the size limit, move the pure metadata field parsing to `briefMetadata.ts` and keep the exported wrapper in `weeklyBriefs.ts`.

**Verify.** `APP_ENV=test vp test convex/weeklyBriefs.test.ts harness/weeklyBriefs.harness.test.ts`. All parser cases pass. `rg -n 'stripTrailingFencedBlock|const jsonMatch' convex/weeklyBriefs.ts` returns no matches.

### 3. Check the publication boundary

Add `convex/briefMarkdownExport.test.ts`. Use `convexTest(schema, modules)` to insert an edited private brief, stub configuration with inert test values and replace `fetch` before invoking `api.weeklyBriefs.publishToNotion` as the system test identity. Capture the request body and return a fake page ID. Put `# Set the tempo`, a blank line, `- beat` and `* accent` in a terminal fenced example. Join the emitted paragraph's rich text and assert exact equality with the example including markers and fences. Confirm those lines produced no heading or list blocks and that ordinary headings and bullets outside an earlier fence still convert.

Repeat after `- item` with a four-space-indented opening fence, heading, blank line, bullet and matching closer. Compare the emitted span exactly, including the four spaces. Follow it with a dedented heading that must convert normally.

Test a fenced span containing 200,001 ASCII letters. Require multiple paragraphs, each with at most 100 rich-text entries, and exact reconstruction by concatenation. Include an emoji crossing the 2,000-unit boundary. Restore stubs after each test. Use the single-page path only.

**Verify.** `APP_ENV=test vp test convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts harness/weeklyBriefs.harness.test.ts`. All three suites pass, with exactly one mocked page request in the export case. `vp run typecheck:scripts` exits 0.

## Test plan

Extend the existing parser suite with a single valid block, multiple examples, a final non-JSON fence, unrelated JSON, malformed metadata, incomplete fences, JSON examples inside text, tilde and four-backtick fences, trailing prose, whitespace, CRLF and an empty prefix. For #310, end a list item with a two-space-indented JSON fence containing `{"todo":["Example"]}`. With no footer, expect the entire trimmed input and defaults. Repeat with a separate column-zero footer and require only its todo. Close an earlier text example with spaces and a tab after the fence, then add prose and the real footer. Require the footer values and preserve the example, including the internal trailing whitespace. Preserve earlier Markdown exactly.

For #317, put a three-backtick inline code span closed on the same line before a real footer. Preserve that line and read the footer. Cover string and array todos and partial studio prompts. Keep the export test independent of block batch size.

## Done criteria

- [ ] The multiple-fence fixture retains the full prefix. Metadata comes from the final block alone, and saved examples survive export.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 027 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if an active producer requires unlabelled metadata removal, if another consumer relies on stripping saved examples, or if mocked publication cannot be isolated. Never discard uncertain text to make a test pass.

## Maintenance notes

Update the prompt contract and the split tests together. This change cannot restore already truncated Turns. Keep `markdownToNotionBlocks` free of prompt parsing when publication is split into batches.
