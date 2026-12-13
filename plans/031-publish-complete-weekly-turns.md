# Plan 031: Publish complete Weekly Turns to Notion

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat d673fafa..HEAD -- convex/weeklyBriefs.ts convex/weeklyNotion.ts convex/weeklyNotion.test.ts convex/briefMarkdownExport.test.ts docs/weekly-notion-recovery.md plans/README.md` and `git status --short` first. Confirm 027 has landed in the checkout, not just in the ledger. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: [027](./027-preserve-weekly-turn-markdown.md)
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `d673fafa`, 2026-12-13. Excerpts use this revision.
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The Notion converter returns only the first 100 blocks. A successful page creation marks the Turn public and stores a final page ID. Later attempts return that ID without sending the missing content. Publish every converted block in order and never treat a partially written page as complete.

## Current state

`convex/weeklyBriefs.ts:1013-1132` converts headings, bullets and paragraphs and chunks rich text. An offline conversion of 101 numbered headings returned only 100. Plan 027 moves the converter to `convex/weeklyNotion.ts` and replaces truncation with a single-request size check in the action.

`convex/weeklyBriefs.ts:1128-1132`

```ts
  flushBuffer();

  // Notion API limits 100 blocks per request
  return blocks.slice(0, 100);
}
```

`convex/weeklyBriefs.ts:1166-1169`

```ts
    if (!brief) throw new Error("Brief not found");
    if (brief.notionPageId) {
      return { notionPageId: brief.notionPageId, notionUrl: undefined };
    }
```

`convex/weeklyBriefs.ts:1206-1212`

```ts
    const page = (await response.json()) as { id: string; url?: string };
    await ctx.runMutation(internal.weeklyBriefs.setPublished, {
      id: args.id,
      notionPageId: page.id,
    });

    return { notionPageId: page.id, notionUrl: page.url };
```

`web/src/routes/weekly-brief-detail.tsx:469-492,650` reports success on a resolved action and hides the button when `notionPageId` exists. Keep that ID final-only. The existing string settings contract supports a small internal progress record without adding partial state to public brief reads:

`convex/settings.ts:45-55`

```ts
export const get = internalQuery({
  args: { key: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: (ctx, args) => readSetting(ctx, args.key),
});

export const set = internalMutation({
  args: { key: v.string(), value: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await writeSetting(ctx, args.key, args.value);
```

The REST contract to check before execution is Notion's *Append block children* and *Retrieve block children*. Keep the application's existing `Notion-Version: 2022-06-28` header. The append endpoint accepts at most 100 children per call. The list endpoint returns `results`, `has_more` and `next_cursor`. Use mocks only. No production capability check is part of this plan.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/weeklyNotion.test.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/weeklyBriefs.ts`: existing, 38,687 bytes maximum at planning time.
- `convex/weeklyNotion.ts`: existing after 027, extend the converter and add delivery helpers.
- `convex/weeklyNotion.test.ts`: create.
- `convex/briefMarkdownExport.test.ts`: existing after 027, adapt the mock for read-back.
- `docs/weekly-notion-recovery.md`: create.

### Out of scope and constraints

Requires the export fix in 027. The generation fix in #321 leaves export unchanged. Do not strip metadata again. Do not change the independent `publish` mutation, public action signature, approvals, credentials, weekly schedule, audio or Notion database properties. Do not patch old published pages, delete external content, automatically retry an uncertain create, or claim a remote draft is invisible to Notion collaborators.

## Git workflow

Use the assigned implementation branch or `advisor/031-publish-complete-weekly-turns`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): publish complete Weekly Turns to Notion`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Reproduce truncation with a fake transport

Create `convex/weeklyNotion.test.ts`. Seed a private Turn with 101 numbered headings using `convexTest(schema, modules)`. Stub Notion configuration and intercept all fetch calls. Return a fake page ID for creation and collect the children of every write. Call the real action as a test writer. Check the complete ordered heading list, not only the page response. Reset stubs after each test.

**Verify.** `APP_ENV=test vp test convex/weeklyNotion.test.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts`. After 027 the new success case fails with a size error and zero requests. The existing rejection tests pass. No external calls occur.

### 2. Separate complete conversion from bounded delivery

Before changing production code, confirm approval for the single-writer and manual recovery policy in step 3. Keep the complete block list returned by 027. In `convex/weeklyNotion.ts`, add page and child request helpers without registering Convex functions. Preserve the page parent, title, date, model and auth headers.

Pack ordered children into `POST /v1/pages`, then sequential `PATCH /v1/blocks/{pageId}/children` calls. Use at most 100 blocks and a conservative 500,000 bytes per request. Measure the UTF-8 bytes of the exact JSON string sent, including escaping, the create properties or the append envelope. Check each rich-text array has at most 100 entries.

Preflight the entire delivery before creating a page. If the first block fits only in an append, create the page without children. Reject a property envelope or individual block that cannot fit on its own before sending anything. On resume, pack the missing suffix using the append envelope. Never parallelize appends or send an empty trailing batch. Check every response, reject failed or malformed replies and keep raw responses and headers out of errors.

Add helper tests for 0, 1, 99, 100, 101, 200 and 201 blocks. For short blocks verify `201` produces ordered sizes `100,100,1`. Follow 100 short headings with 100 headings of 1,500 emoji each. Require multiple appends, bounded byte lengths and exact ordered text. Test escaped strings, the larger create envelope and an impossible single block with zero calls.

Keep the single-request guard in place until step 3 wires the complete delivery path. Then replace it with the per-request checks and update the 027 overflow fixtures to require successful, ordered delivery across bounded requests. Retain the zero-call rejection of an impossible envelope or block.

**Verify.** `APP_ENV=test vp test convex/weeklyNotion.test.ts -t 'batch boundaries'` passes the new helper group named `batch boundaries`. `vp run typecheck:scripts` exits 0.

### 3. Resume the same page after a failed append

Keep `requireAuth` and the completed-ID short circuit. Two retries can read the same prefix before either appends. Reproduce that with the fake transport before enabling resume. A shared-page retry must have one writer. The proposed change adds one owner token to the proposed per-brief progress record and requires manual reconciliation if an owner dies. Confirm that recovery tradeoff with the maintainer before implementing it. Do not ship uncoordinated retries.

Use an internal mutation in `weeklyBriefs.ts` to read and claim `weeklyNotion:<id>` in one transaction with `readSetting` and `writeSetting` from `convex/settings.ts:20-43`. Separate get and set calls cannot establish ownership. In the same mutation check the stored brief, return the completed ID if present, reject a mismatched digest or ambiguous create, and reject a second owner before any remote request. Persist a unique attempt token, a versioned digest of the intended content and destination, the pending page ID when known, and the creation state. Compute the digest with `stableContentDigest` from `convex/shared/decisionIntents.ts:254` over the canonical page properties, destination and ordered blocks.

Persist creation intent before POST, then the returned ID before any PATCH. For a definite no-create rejection, clear only this matching intent with an internal mutation in `weeklyBriefs.ts` using `settings.by_key`. Never clear a saved page ID on a transport error. For ambiguous creation without an ID, report reconciliation required and never blindly create a second page.

Require the same owner and digest for every progress write, release and finalization. Hold ownership across all remote reads and writes. Release this owner's claim on a settled failure, retaining the page ID or ambiguous create state.

For #315, record the intended range and a unique append attempt token before each append. On a caught timeout or lost reply, release the owner but retain the unresolved range and its token. An unresolved range permits inspection only. A retry can acknowledge it if the whole range matches the remote prefix. If any part is missing, require operator confirmation that the request has settled before resending. Do not treat a short prefix as proof of rejection. Never automatically take over an abandoned claim. An operator must verify the writer has stopped and reconcile the remote page before releasing it.

Include the confirmation step in the recovery policy submitted for approval. If the operator confirms a missing append has settled, the internal mutation `weeklyBriefs:confirmSettledAppend` must require the operator identity as in `convex/sources.ts:80-90` and check that the claim is free and the page ID, export digest, unresolved range and original append attempt token still match. In one transaction clear only that unresolved range and its token. Keep the pending page and digest. Never send a request from the confirmation mutation. A stale or repeated confirmation must have no effect. The next explicit retry must claim ownership and verify the remote prefix again before sending any missing suffix.

On an explicit retry with a pending ID and newly acquired ownership, verify the digest and read the page's children in order using `GET /v1/blocks/{pageId}/children`, following `start_cursor`. Bound reads by expected length plus one and reject non-advancing cursors. Compare each supported block type and its rich text against the intended prefix. Ignore generated IDs. The exporter writes plain text. Require text runs with matching content, no link or href, default color and no bold, italic, underline, strikethrough or code annotations. Normalize absent defaults and null links. Join adjacent equivalent runs so harmless splitting compares equal. Reject mentions, equations or unexpected formatting even when the displayed text matches. Use this comparison for both resume and final verification. Resume at the first missing block only for an exact prefix.

All exported blocks are leaves. Reject `has_children: true`, missing child flags, divergent, extra or unreadable content. Never delete a collaborator's additions. Do not infer progress from an attempted PATCH alone. Preserve pending state on failure.

Before calling `internal.weeklyBriefs.setPublished`, read back the entire page using the same paginated comparison. Require the exact ordered list, including the expected count and no extra children. This also applies to a successful create with no appends. A retry that just verified the complete page needs no second read. On mismatch or read failure retain the pending ID and report reconciliation required. This check verifies a snapshot, not an atomic lock against later edits.

Update the 027 export mock to return paginated Notion results on GET with plain text and `has_children: false` for the captured children and assert one create rather than one total request. Keep all text assertions.

Pass the expected body digest to that internal mutation. Recompute it from the stored body and compare before finalizing. Also require the matching pending page ID and export digest. Clear the pending setting in the same mutation using its indexed row. Leave visibility and publication timestamps unchanged on failure. An existing completed ID remains a no-op. Return the original result shape.

**Verify.** `APP_ENV=test vp test convex/weeklyNotion.test.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts`. The 101-block action passes. Simulated failure before and after a committed append reuses the same page, with no missing or duplicated blocks. `vp run typecheck:scripts` exits 0.

### 4. Document recovery and confirm the failure states

In `docs/weekly-notion-recovery.md`, distinguish a confirmed rejection from an unresolved append, ambiguous create or edited page. Describe interrupted owners and how to confirm no writer remains. Specify the proposed admin invocation of `weeklyBriefs:confirmSettledAppend` by the deployment operator. Use the admin client pattern at `scripts/wave2-revision-backfill.ts:99-116` for internal function access and require the separate operator argument for the application check. Document the brief ID and matching fields required above. Require approval of this path before implementation. Do not run or modify the backfill script, expose a public endpoint or include credentials. Give the operator the key format, what page content to compare, and when to stop for an approved reconciliation. Do not provide an automatic overwrite or reset command. Include a note that already-truncated linked pages require separate human review.

**Verify.** `APP_ENV=test vp test convex/weeklyNotion.test.ts convex/weeklyBriefs.test.ts convex/briefMarkdownExport.test.ts`. The action never reports success on a partial write. `rg -n 'return blocks\.slice\(0, 100\)' convex/weeklyBriefs.ts convex/weeklyNotion.ts` returns no matches.

## Test plan

Use the registered action with a fake fetch that records pages and can commit a batch before returning an error. Pause one retry after it reads the pending prefix. Start a second retry and verify it exits busy before calling Notion. Resume the first and assert one append per missing batch, one finalization and exact ordered content. A stale token cannot release or finalize a newer attempt.

Add a hyperlink to a paragraph without changing its visible text. Repeat with bold text. Test both changes before resume and again before final verification. Require reconciliation with no further writes and no finalization. A server response splitting plain text into equivalent runs with explicit default annotations must pass.

Make an initial block disappear between creation and a successful final append. In separate cases add a nested child under an unchanged paragraph before resume and before final verification. Require no finalization, no overwrite and an intact pending ID. Delay a timed-out append's commit until after the next prefix read. Assert no duplicate request and exactly one copy after reconciliation.

Call `t.mutation(internal.weeklyBriefs.confirmSettledAppend, args)` in the offline fixture with inert operator configuration. Simulate a timed-out append that never committed. An ordinary retry must withhold it. Reject confirmation from a non-operator, for a different page, digest, range or token, or while a writer holds the claim. Confirm the exact settled request, then retry and assert one replacement append. Replay the old confirmation and verify it cannot clear a newer unresolved attempt.

Cover multi-page prefix reads, a lost append reply, a definite create rejection, an ambiguous create, a changed brief, an edited remote prefix, auth denial, a completed-ID retry and a finalization retry. Assert the number of POSTs, every page ID, ordered text, saved pending state, visibility and `publishedAt`. A retry of a published Turn must make no additional writes. A retry of a complete remote page with pending local state only finalizes the local record. Keep short-page publication and the authored-fence regression green.

## Done criteria

- [ ] The mocked 201-block export delivers 201 ordered blocks on one page, including after an interrupted append. Only completion sets the final page ID.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 031 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the configured integration cannot read and append children under its pinned version, the settings path cannot represent pending state without publishing it, the single-writer recovery policy lacks approval, or product owners require transactional remote visibility. Do not upgrade Notion, request credentials, or use a live page to find out. This plan does not guarantee automatic recovery of an unacknowledged create.

## Maintenance notes

When adding new block kinds, extend the prefix comparison and its fixtures before enabling retries. Keep per-call limits in delivery only. The operator must approve any reconciliation of historical pages or ambiguous creates.
