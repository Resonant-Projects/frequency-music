# Plan 029: Run web unit tests in the local gate

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- package.json web/package.json web/vite.config.ts .github/workflows/ci.yml scripts/workflow-hardening.test.ts .agents/skills/verify-frequency/SKILL.md docs/feature-map/surfaces.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `1aeaac7a`, 2026-12-25. Rewritten: commit `61d275f5` added the CI half of the 2026-12-12 version
- **Initial status**: TODO. The index tracks execution.

## Why this matters

`vp run verify` is the gate that every contributor and agent runs before handoff. It runs the root, harness, agent and media suites but not the web unit tests. A change that breaks query subscriptions, ratings, atlas links or draft search therefore passes the full local gate and fails only in CI.

## Current state

CI already runs the web suites in its web job, after the typecheck: `.github/workflows/ci.yml:111-114` runs `vp test` with `APP_ENV: test`. The root scripts have no web test entry:

`package.json:18-20`

```json
    "test:harness": "vp test harness",
    "test:agent": "cd agent && vp test",
    "test:media": "cd media && ./node_modules/.bin/vp test",
```

`package.json:27-27`

```json
    "verify": "vp run format:check && vp run lint:check && vp run typecheck && vp test convex scripts && vp run test:harness && vp run test:agent && vp run test:media",
```

`web/vite.config.ts:68-69` selects `{src,tests}/**/*.test.{ts,tsx}`. At this commit that is 8 files and 49 tests. They need neither a browser, a backend nor generated styles.

**Do not add `--environment node`.** The 2026-12-12 version of this plan used that option. It makes the Solid suites fail on unmodified code, because it selects the server build of Solid.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `vp run test:web` | All named suites pass after the fix |
| Focused tests | `APP_ENV=test vp test scripts/workflow-hardening.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `package.json`: two lines.
- `scripts/workflow-hardening.test.ts`: one test.
- `.agents/skills/verify-frequency/SKILL.md`, `docs/feature-map/surfaces.md`: the two sentences that say what `verify` omits.

### Out of scope and constraints

Do not change CI, `web/package.json`, the web test configuration, any suite or a lockfile. Do not install `jsdom`. Do not run Playwright here.

## Git workflow

Use the assigned implementation branch or `advisor/029-run-web-unit-tests`. Keep one logical change with its tests. If asked to commit, use a subject such as `test(web): run web unit tests in the local gate`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Check the baseline

**Verify.** `(cd web && vp test)` exits 0 and lists every file from `git ls-files 'web/src/*.test.ts'`.

### 2. Add the failing test

In the `describe("CI workflow", …)` block of `scripts/workflow-hardening.test.ts`, add:

```ts
  test("runs the web unit tests in CI and in the local gate", () => {
    const web = workflow.split("\n  web:")[1]?.split("\n  agent:")[0] ?? "";
    expect(web).toMatch(/^ {8}run: vp test$/m);
    const { scripts } = JSON.parse(read("package.json"));
    expect(scripts["test:web"]).toBe("cd web && vp test");
    expect(scripts.verify).toContain("vp run test:web");
  });
```

**Verify.** `APP_ENV=test vp test scripts/workflow-hardening.test.ts`. Only the new test fails.

### 3. Add the script

`package.json`

```diff
@@ line 17 @@
     "test:recovery": "bash scripts/recovery/tests/test-isolated-restore-guest.sh && bash scripts/recovery/tests/smoke-guest-module-identities.sh && bash scripts/recovery/tests/test-rehearsal-block.sh && bash scripts/recovery/tests/test-host-receipt-reads.sh && python3 scripts/recovery/tests/test-guest-receipt-reads.py",
     "test:harness": "vp test harness",
+    "test:web": "cd web && vp test",
     "test:agent": "cd agent && vp test",
     "test:media": "cd media && ./node_modules/.bin/vp test",
@@ line 25 @@
     "build:web": "cd web && vp run build",
     "typecheck:web": "cd web && vpx tsc --noEmit",
-    "verify": "vp run format:check && vp run lint:check && vp run typecheck && vp test convex scripts && vp run test:harness && vp run test:agent && vp run test:media",
+    "verify": "vp run format:check && vp run lint:check && vp run typecheck && vp test convex scripts && vp run test:harness && vp run test:web && vp run test:agent && vp run test:media",
     "essays:metadata": "vpx tsx scripts/generate-essay-metadata.ts",
     "essays:export": "vpx tsx scripts/export-essays.ts",
```

**Verify.** `vp run test:web` passes with the same file count as step 1. The focused test passes. `APP_ENV=test vp run verify` shows the web suites once.

### 4. Correct the two descriptions of the gate

In `.agents/skills/verify-frequency/SKILL.md`, replace

```md
`verify` covers formatting, linting, all four typechecks, root tests, the
backend harness, agent tests and media tests. Its pass does not include the web
build, web unit tests or browser fixtures. CI runs those in its web jobs. Preserve exact failures and distinguish pre-existing
```

with

```md
`verify` covers formatting, linting, all four typechecks, root tests, the
backend harness, web unit tests, agent tests and media tests. Its pass does not
include the web build or browser fixtures. CI runs those in its web jobs. Preserve exact failures and distinguish pre-existing
```

In `docs/feature-map/surfaces.md:207`, replace "Root `verify` omits browser fixtures, web unit tests and the web build. CI runs all three" with "Root `verify` omits browser fixtures and the web build. CI runs both". Leave the dated `docs/feature-map/verification-*.md` records alone.

**Verify.** `rg -n --hidden 'web unit tests or browser fixtures|omits browser fixtures, web unit' .agents docs` finds nothing.

## Test plan

The new test keeps the CI step and the local gate together. Zero collected files counts as a failure.

## Done criteria

- [ ] `vp run verify` runs the web unit tests, and CI is unchanged. The verification skill and the feature map say so.
- [ ] `git diff --name-only -- '*bun.lock'` prints nothing.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 029 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a web suite fails on unmodified code. Report the suite and the error; do not narrow the selection.

## Maintenance notes

Put unit tests that need no browser under `web/src`. Browser journeys stay in the Playwright suites.
