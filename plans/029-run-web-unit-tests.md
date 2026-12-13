# Plan 029: Run web unit tests locally and in CI

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat d673fafa..HEAD -- package.json web/package.json .github/workflows/ci.yml scripts/workflow-hardening.test.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `d673fafa`, 2026-12-13. Excerpts use this revision.
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The repository already has seven web unit suites. A pull request can break query subscriptions, ratings, atlas links or draft search and still pass the root tests and the web build. Run those suites in the web package in both local verification and CI, without starting a browser or a backend.

## Current state

Root `package.json:16-27` chains the root, harness, agent and media suites but has no web unit task. The root test discovery list in `vite.config.ts` is intentionally package-specific:

`vite.config.ts:5-11`

```ts
  test: {
    include: [
      "convex/*.test.ts",
      "convex/shared/*.test.ts",
      "harness/**/*.test.ts",
      "scripts/**/*.test.ts",
    ],
```

The web job runs in `web/` and goes straight from typechecking to bundling:

`.github/workflows/ci.yml:91-98`

```yaml
      - run: bun audit
      - run: bun audit --prod
      - run: vpx panda codegen && vpx panda cssgen
      - run: vpx tsc --noEmit
      # Renovate/verification branches do not create Vercel previews. Keep
      # bundling covered here without credentials or a shared backend.
      - name: Build web with inert verification settings
        run: vp run build -- --mode verification
```

`web/package.json` defines Playwright tasks separately. `docs/feature-map/verification-20261110.md:130-140` records that running from root found no tests and implicit browser emulation failed for missing `jsdom`. Match the explicit Node command and expand discovery to `src` only. For a workflow contract test follow the scoped string check in `scripts/deployment-policy.test.ts`:

`scripts/deployment-policy.test.ts:41-45`

```ts
    const ci = read(".github/workflows/ci.yml");
    const web = ci.split("  web:")[1]?.split("  agent:")[0] ?? "";
    expect(web).toContain("run: vpx tsc --noEmit");
    expect(web).toContain("run: vp run build -- --mode verification");
    expect(web).toContain('VITE_AUTH_BYPASS: "1"');
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test scripts/workflow-hardening.test.ts scripts/deployment-policy.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts && vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `package.json`: existing.
- `web/package.json`: existing.
- `.github/workflows/ci.yml`: existing.
- `scripts/workflow-hardening.test.ts`: existing.

### Out of scope and constraints

Do not merge package configs, install jsdom, add lockfile churn, run Playwright, replace the root test job or alter CI runners, credentials, audits, typechecks or build flags. Do not edit tests to make the new gate green. Keep all test invocations noninteractive.

## Git workflow

Use the assigned implementation branch or `advisor/029-run-web-unit-tests`. Keep one logical change with its tests. If asked to commit, use a subject such as `test(web): run web unit tests locally and in CI`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Establish the discovery baseline

Run `git ls-files 'web/src/*.test.ts'` from root. At the audited commit expect `integrations/convex/query` and `lib/{draft-review-search,item-sectors,knowledge-atlas,query-args,rating,zodiac-orbits}` under `web/src`, each ending in `.test.ts`. Include any legitimate additions by discovery rather than freezing a count.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src)` exits 0 with every listed suite and no `web/tests` files. If the directory filter picks unrelated paths, use an anchored `src/` filter and verify the exact file set before continuing.

### 2. Give local verification and CI one command

Add `test:unit` to `web/package.json` using `APP_ENV=test vp test --environment node src` once step 1 passes. In root `package.json` add `test:web` running `cd web && vp run test:unit`. Chain `vp run test:web` into `verify` after the harness step without removing any task. In `.github/workflows/ci.yml`, add `- run: vp run test:unit` after the web typecheck and before the verification build. The job already changes directory. Do not invoke the root wrapper there.

**Verify.** `vp run test:web` and `(cd web && vp run test:unit)` exit 0 and report the same suites. Both `git diff --name-only -- '*bun.lock'` and `git diff --cached --name-only -- '*bun.lock'` produce no paths. Check `git status --short` for untracked lockfiles too.

### 3. Guard the integration

In `scripts/workflow-hardening.test.ts`, isolate the web job between its job key and the agent key. Assert that it runs the web task as a required step. Parse both manifests and assert that root verification calls the wrapper, the wrapper invokes the web task in `web/`, and the web task runs Node discovery under `src`. Avoid pinning the entire verification string or suite count.

**Verify.** `APP_ENV=test vp test scripts/workflow-hardening.test.ts scripts/deployment-policy.test.ts`. Both workflow contract files pass. `APP_ENV=test vp run verify` exits 0 with the web unit suites visible once.

## Test plan

Check discovery against the tracked files, including the Solid query suite with real reactive effects. The root workflow tests cover wiring and preserve the inert verification build. Treat zero collected suites, environment errors, a watch prompt or skipped jobs as failures even if individual assertions passed.

## Done criteria

- [ ] The web job and local verification execute the same Node suite. All seven original files are discovered and the build remains required.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 029 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the Node command fails to exercise Solid effects, requires a real identity, or uncovers an existing failed suite. Report the command, suite and error separately. Do not add an allow-failure step or narrow discovery to avoid the failure.

## Maintenance notes

Put future Node-compatible unit tests under `web/src`. Browser journeys remain separate. Review the root wrapper and CI web job whenever the web runner changes.
