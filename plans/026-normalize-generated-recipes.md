# Plan 026: Return the same recipe protocol that was saved

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/recipes.ts convex/recipes.test.ts harness/recipes.harness.test.ts harness/fixtures/recipesInternalPartial.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The recipe parser accepts a protocol containing only `studyType`. The action fills defaults before saving a private draft but returns the original partial object. Response validation can then fail after the insert. The full pipeline retries the paid action, so this deterministic error can cost another generation and create another draft.

## Current state

`convex/recipes.ts:152-200` treats protocol members as optional and casts the result to a complete protocol. The create mutation at lines 281-307 writes a private draft. Both direct and batch responses use `generatedRecipeValidator` in `convex/validators.ts:288-295`, whose protocol comes from the shared shape:

`convex/shared/draftPayloads.ts:37-46`

```ts
export const recipeProtocolZ = z.object({
  studyType: z.union([z.literal("litmus"), z.literal("comparison")]),
  durationSecs: z.number().positive(),
  panelPlanned: z.array(z.string()),
  listeningContext: z.string().optional(),
  listeningMethod: z.string().optional(),
  baselineArtifactId: zid("compositions").optional(),
  whatVaries: z.array(z.string()),
  whatStaysConstant: z.array(z.string()),
});
```

`convex/recipes.ts:511-521`

```ts
      parameters: parsed.parameters,
      dawChecklist: parsed.dawChecklist,
      protocol: sanitizedProtocol,
      devBypassSecret: args.devBypassSecret,
    });

    return {
      recipeId,
      model: modelId,
      generated: parsed,
    };
```

`convex/workflows.ts:266-274` sets `retry: true` on generation. Plan 021 deliberately excluded this call before the failure was known. Reuse the test-only generator substitution in `harness/recipes.harness.test.ts`, not a paid model:

`harness/recipes.harness.test.ts:66-72`

```ts
    const recipeModules = {
      ...modules,
      "./recipesInternal.ts": () =>
        import("./fixtures/recipesInternalWhyThisMatters"),
    };
    const t = convexTest(schema, recipeModules);
    const asSystem = t.withIdentity({ subject: "system" });
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/recipes.test.ts harness/recipes.harness.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/recipes.ts`: existing.
- `convex/recipes.test.ts`: existing.
- `harness/recipes.harness.test.ts`: existing.
- `harness/fixtures/recipesInternalPartial.ts`: create.

### Out of scope and constraints

Fix the payload mismatch, not the retry policy. Preserve automatic recovery from transient failures, independent manual drafts, prompts, model selection, authorization, public response shapes and human approval. Do not weaken validators, add a schema field or suppress workflow errors. This does not promise exactly-once execution after a lost response.

## Git workflow

Use the assigned implementation branch or `advisor/026-normalize-generated-recipes`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): return the same recipe protocol that was saved`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Exercise the registered action

Add `harness/fixtures/recipesInternalPartial.ts` using the registered argument and return contract in `harness/fixtures/recipesInternalWhyThisMatters.ts:8-28`. Return valid recipe JSON with `protocol: { studyType: "comparison" }` and a harmless extra model-only protocol key. Override only `./recipesInternal.ts` in a test-local copy of `modules`. Seed one hypothesis and invoke `api.recipes.generateFromHypothesis` as the existing system test identity. Assert the response protocol equals the stored one and the hypothesis owns exactly one draft.

**Verify.** `APP_ENV=test vp test convex/recipes.test.ts harness/recipes.harness.test.ts`. The new test fails at return validation or the saved-versus-returned assertion. The existing batch fixture stays green.

### 2. Produce one complete protocol

In `validateGeneratedRecipePayload`, replace the unchecked protocol cast with an explicit known-fields object after the existing validation. Move the defaults now in `generateFromHypothesis` to this point: `litmus`, 60 seconds, `["self"]`, and empty variation and constant arrays. Preserve supplied valid values and the existing default behavior for zero. Keep absent protocols absent. Validate optional context and method as strings when supplied. Reject bad types before insertion. Do not copy arbitrary model keys or invent a baseline artifact ID.

Remove the second normalization block. Pass `parsed.protocol` to `api.recipes.create` and return that same parsed payload. Preserve parameters, `whyThisMatters`, the model and recipe ID.

**Verify.** `APP_ENV=test vp test convex/recipes.test.ts harness/recipes.harness.test.ts`. Direct generation returns the exact normalized protocol and one private draft. `vp run typecheck:scripts` exits 0.

### 3. Prove batch and manual parity

Extend `convex/recipes.test.ts` with parser cases and `harness/recipes.harness.test.ts` with a queued hypothesis and `generateBatch({ limit: 1 })` using the partial fixture. Verify one success, its ID, and the protocol read back from storage. Keep the original fixture unmodified for the no-protocol path.

**Verify.** `APP_ENV=test vp test convex/recipes.test.ts harness/recipes.harness.test.ts`. Both files pass. `rg -n 'generated: parsed|protocol: parsed.protocol' convex/recipes.ts` finds both the return and the write.

## Test plan

Use the parser fixture at `convex/recipes.test.ts:10-23`. Cover absent protocol, empty object, partial comparison, a fully specified protocol, unknown properties and malformed arrays or optional strings. Compare complete objects, including default values and the absence of extra fields. For the rejection test, parameterize the test-only generator to return a malformed protocol for a specific seeded hypothesis title. Invoke the direct action and assert no row was created. Do not count a caught batch failure as a passing test.

## Done criteria

- [ ] The partial-protocol fixture returns one matching private draft through both generation paths. Invalid protocols fail before a write.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 026 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if any consumer intentionally depends on receiving unnormalized model fields, a valid protocol field would be lost, or the fixture can call a real generator. Broader retry guarantees need a separate decision about operation identity, not deduplication by hypothesis alone.

## Maintenance notes

Review the shared protocol validator, parser projection, create arguments and both action responses together when adding a protocol field. Keep one regression at the registered action boundary, where a parser-only test misses the failure.
