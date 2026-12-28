# Plan 028: Let queued extraction run without a signed-in caller

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/workflows.ts convex/extract.ts convex/workflows.test.ts convex/publicQueryAllowlist.ts docs/service-identity-inventory.md docs/feature-map/apis.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25. Rewritten: the 2026-12-12 version covered pasted transcripts only
- **Initial status**: TODO. The index tracks execution.

## Decisions for the maintainer

1. **One existing test assertion changes.** The last test in `convex/workflows.test.ts` expects the step name `extract:extractSource`. It becomes `extract:extractQueuedSource`. The rest of that test stays. Default: approved with this plan.
2. **The workflow definitions change in place.** A run that is in flight during the deploy can fail, because its recorded step names a different function. The Source keeps its text and the 8-hour batch picks it up. The alternative is a second set of workflow definitions kept only for old journals. **Decided by Keith on 2026-12-25: change in place.**

## Why this matters

A signed-in person pastes an article or a transcript on `/ingest`. The page says it is queued, but the extraction step fails with `UNAUTHORIZED` and no claims appear. The "Queue Batch Extraction" button on `/admin` fails the same way for every Source. Only the 8-hour cron works, because it reads the service secret from the deployment. The operator sees "queued" and then waits up to 8 hours, or longer when more than three Sources are ready.

A pasted transcript has a second problem: the workflow stops before the step, because it looks only at `rawText`.

## Current state

Convex does not carry the caller's identity into scheduled functions, and every workflow step is one. The workflow calls the public action, which checks for an identity or a secret:

`convex/workflows.ts:57-67`

```ts
    if (!source.rawText || source.rawText.length < 100) {
      console.log(`Source ${args.sourceId} has no content`);
      return;
    }

    // Operational recovery owns generation retries for this snapshot
    await ctx.runAction(
      api.extract.extractSource,
      { sourceId: args.sourceId, model: args.model, devBypassSecret },
      { retry: false },
    );
```

`convex/extract.ts:98-108`

```ts
export const extractSource = action({
  args: {
    sourceId: v.id("sources"),
    model: v.optional(v.string()),
    force: v.optional(v.boolean()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: extractionOutcomeValidator,
  handler: async (ctx, args): Promise<ExtractionOutcome> => {
    await requireAuth(ctx, args);
    const prepared = await ctx.runMutation(
```

The batch workflow (`convex/workflows.ts:73-120`) and the full pipeline (`:201-267`) make the same call inside a `try`. They log each failure and report the run as finished.

The web app sends no secret: `web/src/routes/ingest.tsx:175,220` and `web/src/routes/admin.tsx:141`. The public starters check the writer role before they start a workflow, so the step needs no second check. `vp run convex:extract` in `package.json` also passes no secret.

A YouTube Source waiting for its transcript has status `ingested` and no text. `convex/transcriptCapture.ts:23-30` skips any Source whose status has changed, so the workflow must not touch such a row.

`getStatus` at the end of `convex/workflows.ts` is a public query with no gate and no caller. A running step's status includes the step's arguments.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/queuedExtraction.test.ts convex/workflows.test.ts convex/publicQueryAuth.test.ts convex/transcriptCapture.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/extract.ts`: add one internal action.
- `convex/workflows.ts`: existing.
- `convex/workflows.test.ts`: the one assertion named above.
- `convex/queuedExtraction.test.ts`: create.
- `convex/publicQueryAllowlist.ts`: remove the `workflows:getStatus` line.
- `docs/service-identity-inventory.md` line 28 and `docs/feature-map/apis.md` lines 7 and 57.

### Out of scope and constraints

Keep `extractSource`, its arguments and its `requireAuth` unchanged. Keep every check at the public starters, `{ retry: false }`, batch sizes, the crons and model choices. Hypothesis and recipe steps still need `devBypassSecret`: leave their workflows and starters alone. Do not read the secret from the environment to stand in for a user. Text quality stays the job of `beginExtraction`: do not add a length check to the workflow.

The rule for a transcript that ends in an ellipsis is plan [051](./051-accept-trailing-off-transcripts.md).

## Git workflow

Use the assigned implementation branch or `advisor/028-extract-pasted-transcripts`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): let queued extraction run without a signed-in caller`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

Create the file below. The provider is mocked, so nothing is paid for.

`convex/queuedExtraction.test.ts` (new file)

```ts
import { register as registerWorkflow } from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";

const provider = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("./llmNode", () => ({
  generateJson: async (input: { prompt: string }) => {
    provider.prompts.push(input.prompt);
    return {
      json: {
        summary: "ok",
        claims: [],
        compositionParameters: [],
        topics: [],
        openQuestions: [],
      },
    };
  },
}));

const text = `${Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ")}.`;
const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

beforeEach(() => {
  vi.useFakeTimers();
  provider.prompts.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup() {
  const t = convexTest(schema, modules);
  registerWorkflow(t);
  await t.run(async (ctx) => {
    for (const [clerkUserId, role] of [
      ["writer", "collaborator"],
      ["reader", "follower"],
    ] as const)
      await ctx.db.insert("users", {
        clerkUserId,
        role,
        createdAt: 1,
        updatedAt: 1,
      });
  });
  return {
    t,
    writer: t.withIdentity({ subject: "writer" }),
    drain: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    attempts: () =>
      t.run((ctx) => ctx.db.query("extractionAttempts").collect()),
  };
}

test("a pasted article is extracted once without a service secret", async () => {
  const { writer, drain, attempts } = await setup();
  const submit = () =>
    writer.action(api.sources.createFromUrlAndQueue, {
      url: "https://example.org/a",
      rawText: text,
    });
  expect(await submit()).toMatchObject({ queued: true });
  await drain();
  expect(await submit()).toMatchObject({ queued: false });
  await drain();
  expect(provider.prompts).toHaveLength(1);
  expect(await attempts()).toHaveLength(1);
});

test("a pasted transcript is extracted without raw text", async () => {
  const { t, writer, drain } = await setup();
  await writer.action(api.sources.createFromYouTubeAndQueue, {
    url: video,
    transcript: text,
  });
  await drain();
  expect(provider.prompts).toHaveLength(1);
  expect(provider.prompts[0]).toContain("word79");
  const source = await t.run((ctx) => ctx.db.query("sources").first());
  expect(source).toMatchObject({ status: "extracted" });
});

test("a manual batch extracts without a service secret", async () => {
  const { t, writer, drain } = await setup();
  await t.run((ctx) =>
    ctx.db.insert("sources", {
      type: "url",
      title: "ready",
      canonicalUrl: "https://example.org/b",
      rawText: text,
      status: "text_ready",
      dedupeKey: "url:b",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await writer.mutation(api.workflows.startBatchExtraction, { limit: 3 });
  await drain();
  expect(provider.prompts).toHaveLength(1);
});

test("a video that still waits for its transcript is left alone", async () => {
  const { t, writer, drain, attempts } = await setup();
  const sourceId = await t.run((ctx) =>
    ctx.db.insert("sources", {
      type: "youtube",
      title: "waiting",
      canonicalUrl: video,
      status: "ingested",
      dedupeKey: "youtube:waiting",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const before = await t.run((ctx) => ctx.db.get(sourceId));
  await writer.mutation(api.workflows.startSingleSourceExtraction, {
    sourceId,
  });
  await drain();
  expect(await t.run((ctx) => ctx.db.get(sourceId))).toEqual(before);
  expect(await attempts()).toEqual([]);
});

test("the public starters still refuse anonymous callers and followers", async () => {
  const { t, drain } = await setup();
  for (const caller of [t, t.withIdentity({ subject: "reader" })])
    await expect(
      caller.mutation(api.workflows.startBatchExtraction, { limit: 1 }),
    ).rejects.toThrow();
  await drain();
  expect(provider.prompts).toEqual([]);
});
```

**Verify.** `APP_ENV=test vp test convex/queuedExtraction.test.ts`. Three tests fail with zero provider calls: the pasted article, the pasted transcript and the manual batch. The other two pass.

### 2. Add the internal action

`convex/extract.ts`

```diff
@@ line 119 @@
 });

+export const extractQueuedSource = internalAction({
+  args: { sourceId: v.id("sources"), model: v.optional(v.string()) },
+  returns: extractionOutcomeValidator,
+  handler: async (ctx, args): Promise<ExtractionOutcome> => {
+    const prepared = await ctx.runMutation(
+      internal.extractInternal.beginExtraction,
+      { sourceId: args.sourceId, model: args.model || DEFAULT_MODEL },
+    );
+    if (prepared.skipped) return { skipped: true, reason: prepared.reason };
+    return executeAttempt(ctx, prepared.attemptId);
+  },
+});
+
 async function executeAttempt(
   ctx: ActionCtx,
```

**Verify.** `vp run typecheck:scripts` exits 0.

### 3. Call it from the three workflows

In `convex/workflows.ts`:

- In `extractSourceWorkflow`, replace the length check with a presence check: `if (!source.rawText?.trim() && !source.transcript?.trim()) {`. Keep the log line and the early return.
- In `extractSourceWorkflow`, `batchExtractionWorkflow` and the extraction loop of `fullPipelineWorkflow`, replace the call with this one. Use `source._id` in the two loops.

```ts
    await ctx.runAction(
      internal.extract.extractQueuedSource,
      { sourceId: args.sourceId, model: args.model },
      { retry: false },
    );
```

- Remove `devBypassSecret` from the arguments and bodies of `extractSourceWorkflow` and `batchExtractionWorkflow`. Keep it in `fullPipelineWorkflow`, whose later steps use it.
- In `startBatchExtraction`, `startSingleSourceExtraction` and `startBatchExtractionInternal`, stop passing the secret into the workflow. The two public starters keep it as an argument for `requireAuth`. The internal one no longer reads the environment.
- Reword the comment above the extraction section to say that hypothesis and recipe steps get the secret through workflow arguments, and extraction steps call an internal action because a scheduled step has no user identity.
- Change `getStatus` to `internalQuery` and fix the imports. Delete its line from `convex/publicQueryAllowlist.ts`.

Change the assertion in `convex/workflows.test.ts` to `"extract:extractQueuedSource"`.

**Verify.** `APP_ENV=test vp test convex/queuedExtraction.test.ts convex/workflows.test.ts convex/publicQueryAuth.test.ts convex/transcriptCapture.test.ts`. All pass. `rg -n 'api\.extract\.' convex/workflows.ts` finds nothing.

### 4. Update the two documents

In `docs/service-identity-inventory.md`, the cron row now covers batch hypotheses only. In `docs/feature-map/apis.md`, remove `` `getStatus` (q) `` from the `workflows` row, because that table lists only public functions, and lower the declaration count on line 7 by one (251 becomes 250 if nothing else has changed it).

**Verify.** `rg -n 'startBatchExtractionInternal' docs/service-identity-inventory.md` finds nothing.

## Test plan

The new file drives the real Source, workflow and extraction modules through the public entry points. It covers a new and a repeated article, a transcript without raw text, a manual batch, a video that still waits for its transcript, and refusal of anonymous callers and followers. This exact set was run on the planned change: 3 of 5 failed before and all passed after, with the full Convex suite green.

## Done criteria

- [ ] A signed-in collaborator's paste produces one completed attempt with no service secret. A repeat produces none.
- [ ] An `ingested` video without text is unchanged after `startSingleSourceExtraction`.
- [ ] `getStatus` is no longer callable from a client.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 028 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a test needs a real provider, or if a caller of `workflows:getStatus` has appeared since this plan was written.

## Maintenance notes

Any new workflow step that calls a public function has this same problem. Give it an internal function and check the caller at the starter. The hypothesis and recipe steps still depend on the secret in their arguments; the same change would remove it there and is a good follow-up. After the operator deploys this, one pasted article on `/ingest` is a sufficient live check.
