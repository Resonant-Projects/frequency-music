# Plan 054: Store one Weekend Pick for each Friday's Weekly Turn

> **Executor instructions.** Read this plan before editing. Run each check in order. Stop on unexpected results as specified below. Fix lint, format and type errors in your own code without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat eea1feb7..HEAD -- convex harness docs .env.schema .env.test data/eval/README.md` and `git status --short` first. If a file in scope changed, compare it with the excerpts below. Stop if they conflict.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW. Everything is new and the trigger is off by default.
- **Depends on**: none. Plans [055](./055-choose-weekend-pick.md) and [056](./056-show-weekend-pick.md) build on it.
- **Category**: direction
- **Planned at**: commit `eea1feb7`, 2026-12-26. Keith approved the [design](https://uwl7g19xsvp8.postplan.dev/v/2) on 2026-12-26.

## Why this matters

The Weekly Turn lists many ideas and no single next step. A Weekend Pick is one recipe to make this weekend, with reasons taken from claims. The `weekly-brief` agent chooses it (055) and the Turn page shows it (056). This plan adds the storage, the rules, the two agent tools and the trigger. Nothing changes for the user until `WEEKEND_PICK_ENABLED` is `true`.

## Decisions

1. One pick for each Turn, and at most two other recipes that were considered.
2. A recipe is never picked twice, also when the pick was not answered or was refused. When no open recipe is left, that Turn has no pick.
3. Only the Friday job starts a run. The "Generate" button of the web app does not, because each run uses up a recipe.
4. The agent can only save a pick. A person answers it.
5. The trial lasts three Fridays. The pick stays only if at least one of the three was made.

## Current state

`convex/weeklyBriefs.ts:991` is the job that the Friday cron calls. The button calls `generate` (line 975), which has the same body behind `requireAuth`:

```ts
export const generateInternal = internalAction({
  args: { daysBack: v.optional(v.number()), model: v.optional(v.string()) },
  returns: generateReturnsValidator,
  handler: async (ctx, args) => {
    return await generateBriefCore(ctx, args);
  },
});
```

`internal.agentRuns.enqueue` (`convex/agentRuns.ts:310`) takes `{ graphName, input? }` and inserts a queued run. `weekly-brief` is already in `KNOWN_GRAPH_NAMES`.

`convex/recipes.ts:397` changes a recipe status with nothing else: `ctx.db.patch("recipes", id, { status, updatedAt: Date.now() })`. Statuses are `draft`, `in_use` and `archived`.

Useful indexes: `recipes.by_status_updatedAt`, `compositions.by_recipeId_updatedAt`, `listeningSessions.by_compositionId_createdAt`.

An agent tool needs an entry in five places: `convex/shared/agentToolArgs.ts` (zod arguments), `convex/shared/agentToolManifest.ts` (description), `convex/agentToolRegistry.ts` (`runs`), `convex/agentTools.ts` (one export line) and the generated table in `docs/agent-tool-surface.md`. HTTP routes follow from the manifest.

### Files that are almost full

A hook refuses a staged file above 20,000 bytes, or above its recorded size in `scripts/file-token-baseline.json`. Never raise a recorded size. Steps 1 and 2 make the room:

| File | Bytes now | Limit | What makes room |
|---|---|---|---|
| `convex/schema.ts` | 46,684 | 46,799 | step 1 moves about 1,900 bytes out |
| `convex/shared/agentToolManifest.ts` | 21,526 | 21,544 | step 2 moves about 3,900 bytes out |
| `docs/agent-tool-surface.md` | 25,550 | 25,568 | step 2 moves about 500 bytes out |
| `docs/decision-log.md` | 36,336 | 36,336 | full: do not touch |
| `convex/agentRuns.ts` | 24,204 | 24,204 | full: do not touch |

## Commands you will need

Run from the repository root on Node 26. For a new worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. Without that script, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Focused tests | `APP_ENV=test vp test convex/weekendPicks.test.ts convex/weeklyBriefs.test.ts convex/agentToolRegistry.test.ts convex/shared/agentToolManifest.test.ts convex/publicQueryAuth.test.ts` | All pass |
| Tool docs | `vpx tsx scripts/generate-agent-tool-docs.ts` | `docs/agent-tool-surface.md regenerated.` |
| Types | `vp run typecheck` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 |

Never run `vpx convex codegen`, `dev`, `deploy` or `run`: they contact the live backend.

## Scope

In scope: only the files that the steps name.

Out of scope: `agent/`, `web/`, `convex/agentRuns.ts`, `convex/recipes.ts`, the text of the Turn, `generateBriefCore`, the docket, Notion and any existing assertion that a step does not name.

## Git workflow

Branch `advisor/054-store-weekend-picks`. One commit for each step, for example `refactor(convex): move Weekly Turn field validators out of the schema` and `feat(convex): store one Weekend Pick per Weekly Turn`. Keep hooks on. No co-author or assistance lines. Do not push, open a pull request or deploy.

## Steps

### 1. Make room in the schema

Move `studioPromptVariantsValidator`, `recommendedActionValidator` and `loopReportValidator` unchanged from `convex/schema.ts` into a new `convex/shared/weeklyTurnFields.ts`. Start that file with the three-line comment of `convex/shared/recipeFields.ts`. In `convex/schema.ts`, import the three and re-export them, as it does for `recipeStarterKitValidator`. Other files keep their imports.

**Verify**: `vp run typecheck:scripts` exits 0, and `git diff` shows only moved lines and imports.

### 2. Make room in the tool manifest and its page

1. Move the type `AgentToolManifestEntry` and the function `entry` into a new `convex/shared/agentToolManifestEntry.ts` and export both. `agentToolManifest.ts` imports them and re-exports the type.
2. Move the eleven entries from `beginTournamentRun` to `requestTournamentRun`, in the same order, into a new `convex/shared/tournamentTools.ts` as `export const TOURNAMENT_TOOLS: readonly AgentToolManifestEntry[]`. The manifest ends with `...TOURNAMENT_TOOLS`.
3. In `docs/agent-tool-surface.md`, move the body of "Dataset Quality Criteria" to the end of `data/eval/README.md` under `## Quality criteria`. Leave the heading with one line: ``See [`data/eval/README.md`](../data/eval/README.md#quality-criteria).`` Two curation records name that heading. In `data/eval/README.md`, "Flow" step 1 names the old place: change it to "the quality criteria below".

**Verify**: `APP_ENV=test vp test convex/agentToolRegistry.test.ts convex/shared/agentToolManifest.test.ts` passes with no test change. `vpx tsx scripts/generate-agent-tool-docs.ts --check` says the page is up to date.

### 3. Add the contract and the table

Create `convex/shared/weekendPicks.ts`. It may import only `convex/values`, `convex-helpers`, zod and other shared modules.

```ts
/** The worker graph that chooses a Weekend Pick. */
export const WEEKEND_PICK_GRAPH = "weekly-brief";
export const WEEKEND_PICK_MAX_REASONS = 5;
export const WEEKEND_PICK_MAX_OTHERS = 2;
export const WEEKEND_PICK_NOTE_MAX_CHARS = 1_000;

const textZ = z.string().trim().min(1).max(600);
export const weekendPickMinutesZ = z.union([z.literal(10), z.literal(30), z.literal(90)]);
export const weekendPickPayloadZ = z.object({
  recipeId: zid("recipes"),
  minutes: weekendPickMinutesZ,
  /** The one thing that differs between version A and version B. */
  changeMd: textZ,
  listenForMd: textZ,
  reasons: z.array(z.object({ claimId: zid("claims"), textMd: textZ, stance: evidenceStanceZ }))
    .min(1).max(WEEKEND_PICK_MAX_REASONS),
  others: z.array(z.object({ recipeId: zid("recipes"), whyNotMd: textZ }))
    .max(WEEKEND_PICK_MAX_OTHERS),
});
export const weekendPickStateZ = z.enum(["offered", "taken", "made", "heard", "passed"]);
export const weekendPickContextZ = z.object({
  brief: z.object({
    briefId: zid("weeklyBriefs"),
    weekOf: z.string(),
    campaignQuestion: z.string().optional(),
    hasPick: z.boolean(),
  }).nullable(),
  history: z.array(z.object({
    title: z.string(), minutes: weekendPickMinutesZ,
    state: weekendPickStateZ, noteMd: z.string().optional(),
  })),
  candidates: z.array(z.object({
    recipeId: zid("recipes"), title: z.string(), whyThisMatters: z.string().optional(),
    question: z.string(), hypothesis: z.string(), protocol: recipeProtocolZ.optional(),
    /** The recipe text, cut at 2,000 characters. */
    detailMd: z.string(), status: z.enum(["draft", "in_use"]), starterKitReady: z.boolean(),
  })),
});
export type WeekendPickPayload = z.infer<typeof weekendPickPayloadZ>;
export type WeekendPickContext = z.infer<typeof weekendPickContextZ>;
export type WeekendPickState = z.infer<typeof weekendPickStateZ>;
```

Also export `weekendPickFields`, the table fields: `weeklyBriefId`, `agentRunId`, the fields of `weekendPickPayloadZ` through `zodToConvexFields`, `answer` (optional, `"take"` or `"pass"`), `noteMd` (optional string), `recipeStatusBeforeTake` (optional, `literals(...RECIPE_STATUSES)`) and `createdAt`. `evidenceStanceZ` is in `./correspondences`, `recipeProtocolZ` in `./draftPayloads`, `zid` and `zodToConvexFields` in `convex-helpers/server/zod4`.

In `convex/schema.ts`, after `weeklyBriefs`:

```ts
  weekendPicks: defineTable(weekendPickFields)
    .index("by_weeklyBriefId", ["weeklyBriefId"])
    .index("by_recipeId", ["recipeId"]),
```

**Verify**: `vp run typecheck:scripts` exits 0.

### 4. Add the rules

Create `convex/weekendPicks.ts` with the functions below, and `convex/weekendPicks.test.ts` first, with the tests of the test plan. Register the module by hand in `convex/_generated/api.d.ts` (one import and one entry, in alphabetical order before `weeklyBriefs`) and in `harness/modules.ts`.

**A recipe is open** when its status is `draft` or `in_use`, its hypothesis exists, is not `retired` and has no `contradicted` resolution, no composition of it exists, and no `weekendPicks` row names it. Write this once as a helper. Both the list and the save use it.

**`pickOutcome(db, pick)`** returns `{ state, compositionId?, verdict? }`: `passed` when the answer is `pass`; else `heard` when a composition of the recipe has a listening session (use the newest session and its `expandVerdict`); else `made` when a composition exists; else `taken` when the answer is `take`; else `offered`. Read at most 20 compositions.

**`loadForAgent`**, `internalQuery({ agentRunId })`, returns `zodToConvex(weekendPickContextZ)`. Throw when the run does not exist or its graph is not `WEEKEND_PICK_GRAPH`. Read the Turn's id only from the run's stored `input.briefId`, with `ctx.db.normalizeId`. With no valid Turn, return `{ brief: null, history: [], candidates: [] }`. Else return the last 8 picks, newest first, with their outcome, and the open recipes: read the 100 newest of each status, keep the open ones, sort by `updatedAt` descending and return at most 40.

**`savePick`**, `internalMutation({ agentRunId, pick })`, returns `{ pickId, created }`. Refuse with an error unless the run is of `WEEKEND_PICK_GRAPH` and `running`, and its Turn exists. When the Turn already has a pick, return it with `created: false` and write nothing. Then check: the payload passes `weekendPickPayloadZ.parse`, because Convex validators do not know the length limits; the recipe is open; every claim exists and is `active`, with no claim twice; the other recipes exist, are not the pick and are not twice in the list. Insert the row. This function writes no other table.

**`forBrief`**, `readerQuery({ briefId })`, returns `{ pick, last }`, or `null` when the Turn does not exist. Write a `returns` validator.

- `pick`: `null`, or the row of this Turn with `_id`, `recipeId`, `title`, `minutes`, `starterKitReady`, `changeMd`, `listenForMd`, `noteMd?`, the outcome, `reasons` with `claimText` and `sourceTitle` added (both optional, and `sourceUrl?` from `canonicalUrl`), and `others` with `title` added.
- `last`: `null`, or the newest pick that is older than this Turn: `withIndex("by_creation_time", (q) => q.lt("_creationTime", brief._creationTime)).order("desc").first()`, with `recipeId`, `title`, `noteMd?` and the outcome.
- When a recipe was deleted, leave its pick, or that other recipe, out.

**`answer`**, `mutation({ pickId, answer, noteMd?, devBypassSecret? })`, returns `v.null()`. Start with `await requireAuth(ctx, args)`.

- A pick with a composition or with answer `pass` accepts no new answer. Repeating the same answer does nothing. Any other case is a `ConvexError` with code `CONFLICT`. A missing pick or recipe is `NOT_FOUND`.
- `take`: refuse an `archived` recipe with `CONFLICT`. Store the answer and `recipeStatusBeforeTake`, and set the recipe to `in_use` with a new `updatedAt`, but only when it is not `in_use` already.
- `pass`: store the answer and the trimmed note, if any. Refuse a note above `WEEKEND_PICK_NOTE_MAX_CHARS` with `INVALID_ARGUMENT`. If the pick was taken, the recipe is still `in_use` and `recipeStatusBeforeTake` is `draft`, set the recipe back to `draft`.

**Verify**: the focused tests pass. `convex/publicQueryAuth.test.ts` passes with no allowlist change.

### 5. Add the two tools

At the end of the manifest, after `...TOURNAMENT_TOOLS`, both with `{ langchain: false }`:

| Name | Kind | Backing | Description | Context |
|---|---|---|---|---|
| `getWeekendPickContext` | `read` | `internal.weekendPicks:loadForAgent` | Read this run's Weekly Turn, earlier picks and the recipes open for a pick. | Weekend Pick graph only. Never offers a picked or composed recipe. |
| `saveWeekendPick` | `audit_write` | `internal.weekendPicks:savePick` | Save the one Weekend Pick of this run's Weekly Turn. | Weekend Pick graph only. Changes no research data. |

Arguments: `{ agentRunId: zid("agentRuns") }`, and the same with `pick: weekendPickPayloadZ`. In the registry, `saveWeekendPick` parses with `agentToolArgs.saveWeekendPick.parse(args)`, as `recordDocketDelivery` does. Add the export lines and regenerate the docs page.

Existing tests change only so: the count `63` becomes `65` (title, two assertions) and the two names go to the end of the hidden list with the comment `// Weekend Pick: graph-only.` in `convex/shared/agentToolManifest.test.ts`; `FROZEN_ARGS` in `convex/agentToolRegistry.test.ts` gets the two tools.

**Verify**: the focused tests pass, also "generated agent-tool documentation is fresh".

### 6. Start a run after the Friday Turn

```ts
  handler: async (ctx, args) => {
    const result = await generateBriefCore(ctx, args);
    // Not in generateBriefCore: a pick uses up its recipe, so a Turn made by
    // hand must not start one.
    if (process.env.WEEKEND_PICK_ENABLED === "true") {
      await ctx.runMutation(internal.agentRuns.enqueue, {
        graphName: WEEKEND_PICK_GRAPH,
        input: { briefId: result.briefId },
      });
    }
    return result;
  },
```

Document the setting at the end of `.env.schema`, in the style of `HYPOTHESIS_TOURNAMENT_ENABLED`: the Friday job queues a Weekend Pick run only when this is literally `true` on the Convex deployment, and the worker image with plan 055 must run first. Default `false`. Add `WEEKEND_PICK_ENABLED=false` to `.env.test`.

**Verify**: the new tests in `convex/weeklyBriefs.test.ts` pass, and the existing ones are unchanged.

### 7. Record it

- `docs/adr/0004-weekly-brief-agent-picks-one-experiment.md`, in the style of `0002`: a title and two or three short paragraphs. The old agent wrote a second Turn that nothing stored. It could write research data, and only its prompt forbade that. We kept the Friday job for the text and gave the agent the one task that needs judgment. State decisions 2, 3 and 5 with their reasons, and the rejected options: write the whole Turn, a critical second read, offer an unmade pick again.
- `GLOSSARY.md`: a term **Weekend Pick** after **Starter Kit**. _Avoid_: recommendation, recommended action.
- `docs/feature-map/apis.md`: a row for `weekendPicks` with `forBrief` (q) and `answer` (m), S08.

**Verify**: run the full local gate and the staged checks.

## Test plan

`convex/weekendPicks.test.ts` uses `convexTest(schema, modules)` and fake dates as `convex/weeklyBriefWindow.test.ts` does. Sign in with `asWriter` from `convex/testHelpers.ts`. Set the clock forward between a Turn, its pick and the next Turn.

1. The context offers an open `draft` and an open `in_use` recipe, newest first. It leaves out an archived one, one with a composition, one picked before, one with a retired and one with a contradicted hypothesis.
2. A run without `briefId`, and one with an id that does not exist, get no Turn and no candidates. A run of another graph is refused.
3. A saved pick is stored. Saving again returns the first pick with `created: false`, and one row exists.
4. The save refuses, and stores nothing, for each of: a finished run, a recipe that is not open, a superseded claim, the same claim twice, the pick among the others, three others, and a text of 601 characters.
5. "I will make this" sets a draft recipe to `in_use`. "Not this one" afterwards sets it back to `draft` and keeps the note. A recipe that was `in_use` before stays `in_use`.
6. After a composition exists, `answer` is refused. A passed pick cannot be taken.
7. `forBrief` gives `offered`, `taken`, `made`, `heard` with its verdict, and `passed` with its note. The next Turn shows that pick as `last`, and the first Turn has no `last`.
8. `forBrief` and `answer` refuse a caller who is not signed in. `answer` refuses a `follower`.

In `convex/weeklyBriefs.test.ts`, call `generateInternal` and `generate` through `_handler`, as `convex/extract.test.ts` does, with the fake context of the existing tests:

9. With the setting on, the Friday job queues one `weekly-brief` run with the id of the new Turn. With the setting absent or `"false"`, it queues none.
10. `generate` queues none with the setting on. Restore the environment after each test.

Check that test 9 fails without step 6, and test 1 without the "picked before" rule.

## Done criteria

- [ ] `APP_ENV=test vp run verify` exits 0.
- [ ] `node scripts/check-file-tokens.mjs --all` exits 0 and `scripts/file-token-baseline.json` is unchanged.
- [ ] `git diff eea1feb7 --stat -- agent web convex/agentRuns.ts convex/recipes.ts` prints nothing.
- [ ] `grep -rn "weekendPicks" convex --include='*.ts' -l` names no writer except `convex/weekendPicks.ts` and tests.
- [ ] No existing assertion changed except those that step 5 names.

## STOP conditions

- An excerpt does not match the code.
- Step 1 or 2 changes a test result.
- A file does not fit its limit after the named moves.
- A step needs a change to `convex/agentRuns.ts`, to an existing assertion that step 5 does not name, or a command that contacts the live backend.

## Maintenance notes

- **Release order**: deploy the backend, roll out the worker image with 055, merge 056, and then set `WEEKEND_PICK_ENABLED=true` on the deployment. With the setting on and the old image, the run would start the old agent. Each needs Keith's approval.
- **End of the trial**: after three Fridays, open the three Turns. If no pick has the state `made` or `heard`, set the setting to `false` and plan the removal.
- If a Friday run fails, that Turn stays without a pick. An operator can queue a new run for it with `agentRuns:enqueue`, which contacts production.
- A new reason why a recipe should not be made belongs in the "open" helper.
