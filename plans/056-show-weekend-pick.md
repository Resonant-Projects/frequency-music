# Plan 056: Show the Weekend Pick on the Weekly Turn page

> **Executor instructions.** Read this plan before editing. Run each check in order. Stop on unexpected results as specified below. Fix lint, format and type errors in your own code without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Your base must contain plan 054: `convex/weekendPicks.ts` exports `forBrief` and `answer`. Then run `git diff --stat eea1feb7..HEAD -- web` and `git status --short`. If a file in scope changed, compare it with the excerpts below. Stop if they conflict.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW. The page shows nothing new until a Turn has a pick.
- **Depends on**: [054](./054-store-weekend-picks.md). It does not need [055](./055-choose-weekend-pick.md).
- **Category**: direction
- **Planned at**: commit `eea1feb7`, 2026-12-26. Keith approved the [design](https://uwl7g19xsvp8.postplan.dev/v/2) on 2026-12-26.

## Why this matters

The Weekly Turn is long. The Weekend Pick puts one experiment at the top of its page, with the reasons, and lets the reader accept or refuse it there. It also shows what became of the pick before it.

## Current state

`web/src/routes/weekly-brief-detail.tsx` renders the page. The place for the card is after this notice and before "Campaign Context" (line 777); `b()` is the Turn:

```tsx
            <UINotice
              class={noticeSpacingClass}
              status={notice()}
              error={noticeError()}
            />

            <Show when={campaign()}>
```

The file has 38,820 bytes and its limit is 38,995 (`scripts/file-token-baseline.json`). Add one import line and one element, nothing else. All other code goes into the new component. `DESIGN.md` is full: do not touch it.

`api.weekendPicks` from 054:

- `forBrief({ briefId })` returns `null` or `{ pick, last }`. `pick` has `_id`, `recipeId`, `title`, `minutes`, `starterKitReady`, `changeMd`, `listenForMd`, `noteMd?`, `state` (`offered`, `taken`, `made`, `heard` or `passed`), `compositionId?`, `verdict?`, `reasons` (`claimId`, `textMd`, `stance`, `claimText?`, `sourceTitle?`, `sourceUrl?`) and `others` (`recipeId`, `title`, `whyNotMd`). `last` has `recipeId`, `title`, `noteMd?` and the same outcome fields.
- `answer({ pickId, answer: "take" | "pass", noteMd? })` returns `null`, or throws a `ConvexError` that `describeError` turns into text.

Check these names in `convex/weekendPicks.ts` first. The code there wins over this list.

Conventions, with a file to copy from:

- `createQuery`, `createMutation` and `describeError` from `../integrations/convex`, as in `web/src/components/source-recovery.tsx`. `createQuery` returns `undefined` while it loads and also when the backend does not know the function, so the card then shows nothing.
- `UIButton`, `UIBadge`, `UINotice`, `UITextarea`, `sectionLabel`, `goldDivider`, `badgeRowClass`, `fieldLabelClass` and `focusRingStyle` from `./ui`; `entityCellClass` from `./entity-card`; `css` from `../../styled-system/css`.
- At most one solid gold button is allowed on a page, and this page has "Publish". Use the default outline button for "I will make this" and `ghost` for "Not this one".
- `UINotice` is always mounted, never inside a `<Show>` of its own message.
- Links: `Link` to `/recipes/$recipeId` and `/compositions/$compositionId`, as in `web/src/components/recommended-action-card.tsx`. A source link passes through `publicSourceUrl` from `convex/shared/sourceRecovery` and opens as in `source-recovery.tsx`.
- From `convex/shared/weekendPicks` use only `import type`: the web build does not have zod. When you need its number for the note limit, put `maxLength={1000}` in the component with a comment that names the constant.
- The agent writes plain sentences. Show them as text, not through `Markdown`.

`web/tests/ui` holds browser tests with a fake Convex adapter. `vite.config.ts` there swaps `../integrations/convex` for a fixture by the name of the importing file. `forms-fixture.tsx`, `forms-convex-fixture.ts`, `forms.html` and `forms.spec.ts` are the pattern for a component.

## Commands you will need

Run from the repository root on Node 26. For a new worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. Without that script, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Styles, first time only | `cd web && vp run codegen` | Exit 0; writes ignored files |
| Browser tests | `cd web && vpx playwright test -c playwright.ui.config.ts --workers=1` | All pass. If Chromium is missing, run `vpx playwright install chromium` |
| Types | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 |

The browser tests use port 4186. If another program holds it, wait or report; do not stop that program. Never start the app against the live backend.

## Scope

In scope: `web/src/components/weekend-pick.tsx`, `web/src/routes/weekly-brief-detail.tsx`, the test files of step 3, `web/tests/ui/vite.config.ts` and `docs/feature-map/synthesis.md`.

Out of scope: `convex/`, `agent/`, the list page `weekly-turns.tsx`, a page for a claim, Notion, the Markdown renderer, `DESIGN.md` and all existing tests.

## Git workflow

Branch `advisor/056-show-weekend-pick`. One commit: `feat(web): show the Weekend Pick on the Weekly Turn page`. Keep hooks on. No co-author or assistance lines. Do not push, open a pull request or deploy.

## Steps

### 1. Add the component

`web/src/components/weekend-pick.tsx` exports `WeekendPick(props: { briefId: Id<"weeklyBriefs"> })`. It loads `forBrief` and shows nothing without a pick and a last pick.

**The pick**, under the label "Weekend Pick", in this order:

1. The recipe title as a link, with the badges "30 minutes" and, when `starterKitReady`, "Scale file ready".
2. "Change one thing" and `changeMd`.
3. "Listen for" and `listenForMd`.
4. "Why this one": each reason with its sentence, then in smaller text the claim and its source. A reason with the stance `contradicts` has the badge "Speaks against it". Without `claimText` show only the sentence. Without a safe URL show the source title as text.
5. The answer, see below.
6. "Also considered": the other recipes as links, each with its sentence. Leave the label out when there are none.

**The answer** depends on `state`:

| State | What the card shows |
|---|---|
| `offered` | "I will make this" and "Not this one" |
| `taken` | "You said you will make this." and "Not this one" |
| `made` | "You made it." with a link to the composition |
| `heard` | The same, with "Verdict: yes", "maybe" or "no" when a verdict exists |
| `passed` | "You passed on this one." and the note, if any |

"Not this one" opens a small form in the card: a text field with the label "Why not? (optional)", "Pass on this pick" and "Cancel". The note goes to the next choice, and the field's help text says so. Move the focus to the field when it opens, and back to "Not this one" on Cancel.

While a request runs, both buttons take `aria-disabled` and a second press does nothing, as `publishingBrief()` does on this page. On an error, show it in the card's `UINotice` and keep the typed note. A live update while the person types must not clear the note.

**The last pick**, a small line below under the label "Last pick": the title as a link and its outcome in the same words ("Not made" for `offered`, "Not made yet" for `taken`), with its note.

**Verify**: `vp run typecheck:web` exits 0.

### 2. Put it on the page

One import and `<WeekendPick briefId={b()._id} />` after the notice shown above.

**Verify**: `wc -c web/src/routes/weekly-brief-detail.tsx` prints at most 38995, and `git diff --stat` shows two added lines there, plus a blank one.

### 3. Test it in a browser

Add `weekend-pick-convex-fixture.ts`, `weekend-pick-fixture.tsx`, `weekend-pick.html` and `weekend-pick.spec.ts` to `web/tests/ui`. In its `vite.config.ts`, add one rule for `/weekend-pick.tsx` and the page to `optimizeDeps.entries`. The fixture mounts the real component in a memory router with `/recipes/$recipeId` and `/compositions/$compositionId`, and records each mutation. Buttons in the fixture page change the state from outside. Block every request that does not go to `127.0.0.1`, as `agent-runs.spec.ts` does.

1. An offered pick shows its title, change, minutes, reasons with claim and source, and the other recipes. The contradicting reason has its badge. A `javascript:` source URL is not a link.
2. "I will make this" sends `take` once, also after two fast presses. After the update the card says "You said you will make this."
3. "Not this one", a note and "Pass on this pick" sends `pass` with the note. An empty note sends no `noteMd`.
4. A refused request shows its message as an alert and keeps the note.
5. A live update while a note is typed keeps the note and the focus.
6. `made`, `heard` with a verdict and `passed` with a note show no "I will make this" button. `made` links to the composition.
7. With no pick and no last pick, and with `undefined`, the card adds no text to the page. With only a last pick, only that line shows.
8. The card works by keyboard alone: open the form, type, cancel, and the focus is on "Not this one".
9. At a width of 390 pixels the page has no sideways scroll, also with a claim text of 600 characters without spaces.

**Verify**: all browser tests pass, also the existing ones. Check that test 5 fails when the form is rebuilt on each update, for example with a keyed `<Show>`. Look at one screenshot at 1280 and one at 390 pixels, and describe them in the report. Do not commit them.

### 4. Record it

`docs/feature-map/synthesis.md`, row S08: add the Weekend Pick to the feature text, the new states to the edge cases and `weekend-pick.spec.ts` to the evidence. In the anchor table below, add the component and `convex/weekendPicks.ts` to S08.

**Verify**: run the full local gate and the staged checks.

## Done criteria

- [ ] `APP_ENV=test vp run verify` and the browser tests exit 0.
- [ ] `node scripts/check-file-tokens.mjs --all` exits 0 and `scripts/file-token-baseline.json` is unchanged.
- [ ] `git diff --stat <base> -- convex agent DESIGN.md` prints nothing.
- [ ] `grep -n "shared/weekendPicks" web/src -r` shows only `import type` lines.
- [ ] No existing test file changed except `web/tests/ui/vite.config.ts`.

## STOP conditions

- An excerpt does not match the code, or 054 is not in the base.
- `forBrief` lacks a field that the card needs.
- The page file does not fit its limit with the two lines.
- A browser test fails twice after a reasonable fix, or an existing one fails.

## Maintenance notes

- **Release order**: merge this only after the backend with 054 is deployed. Every merge to `main` deploys the web app, and the card stays empty without its query.
- A new outcome in `weekendPickStateZ` needs a row in the table of step 1.
- No page exists for a single claim. When one exists, link the claim text to it.
