# Plan 057: Remove the unused `deepagents` package from the agent

> **Executor instructions.** Read this plan before editing. Run each check in order. Stop on unexpected results as specified below. Fix lint, format and type errors in your own code without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 8c26cffd..HEAD -- agent renovate.json docs/dependency-upgrades.md docs/dependency-upgrades-agent.md` and `git status --short`. If a file in scope changed, compare it with the facts below. Stop if they conflict.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW. No source file imports the package. The two images are built and scanned again in CI.
- **Depends on**: [055](./055-choose-weekend-pick.md), DONE
- **Category**: dependencies
- **Planned at**: commit `8c26cffd`, 2026-12-26. Keith asked for the removal on 2026-12-26.

## Why this matters

Plan 055 replaced the only graph that used `deepagents`. The package still brings 18 more packages into the worker image. One of them is `braces@3.0.3`, which has a high-severity advisory without an upstream fix (GHSA-vfj7-8cjw-p6xm). The repository carries its own patch for it, a test file for the patch, and extra steps in both image builds. All of that goes away with the package.

## Current state

- `agent/package.json`: `"deepagents": "1.14.2"` in `dependencies`; `patchedDependencies` holds only `braces@3.0.3`.
- `agent/bun.lock`: `braces` is needed only by `micromatch`; `micromatch` only by `deepagents` and `fast-glob`; `fast-glob` only by `deepagents`. These 19 packages leave the lockfile: `deepagents`, `fast-glob`, `micromatch`, `braces`, `fill-range`, `to-regex-range`, `is-number`, `picomatch`, `glob-parent`, `is-glob`, `is-extglob`, `merge2`, `fastq`, `reusify`, `run-parallel`, `queue-microtask`, `@nodelib/fs.scandir`, `@nodelib/fs.stat`, `@nodelib/fs.walk`. `cssesc@3.0.0` leaves too: nothing has needed it since `postcss-selector-parser` 7.1.8, and any install that writes the lockfile drops it. That makes 20. `yaml` stays: `@langchain/langgraph-cli` needs it.
- `agent/patches/braces@3.0.3.patch` is the only file in `agent/patches`. `agent/Dockerfile:36` copies the directory.
- `agent/scripts/build-image.ts`, lines 64 to 88 and the `apt-get … patch` line of `config.dockerfile_lines`: npm does not apply Bun patches, so the script writes `patches/braces-code.patch`, adds a `postinstall` to the copied manifest and installs `patch` in the image. All of it is only for `braces`.
- `agent/scripts/smoke-langgraph-image.mjs` runs inside the LangGraph image. It imports `createDeepAgent` and `braces` and asserts both.
- `agent/tests/braces-security.test.ts` tests only the patch.
- `agent/tests/langsmith-interop.test.ts`, first test: resolves `deepagents` and expects it to use the same LangSmith SDK as Core.
- `agent/src/models/index.ts:13`: a comment says "Tool-using deepagents need a LangChain model with working bindTools."
- `agent/README.md`, "Patched braces dependency": three paragraphs. The first two are about `braces`, the last one is about the bgutil sidecar.
- `renovate.json`: five rules hold `langsmith`, `@langchain/core`, `langchain`, `@langchain/langgraph-cli` and `@langchain/langgraph-sdk` at versions that fit together. Their descriptions name DeepAgents as the reason.
- `docs/dependency-upgrades.md` and `docs/dependency-upgrades-agent.md` are research notes of 2026-10-11 and describe DeepAgents as in use.

## Commands you will need

Run from the repository root on Node 26. For a new worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. Without that script, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Update the lockfile | `cd agent && bun remove deepagents` | exit 0 |
| Frozen install | `cd agent && bun install --frozen-lockfile` | exit 0 |
| Audit | `cd agent && bun audit && bun audit --prod` | exit 0, no `braces` |
| Agent tests | `APP_ENV=test vp run test:agent` | exit 0 |
| Full gate | `APP_ENV=test vp run verify` | exit 0 |
| File sizes | `node scripts/check-file-tokens.mjs --all` | exit 0 |

## Scope

**In scope**: the files listed under "Current state".

**Out of scope**: every version number of a package that stays; the `langchain` package, although only `deepagents` needed it; `convexTools` and its tests; the version limits in `renovate.json`; `docs/archive`; `plans`; any other source file.

## Steps

### 1. Remove the package and the patch

1. Run `bun remove deepagents` in `agent/`. Remove `patchedDependencies` from `agent/package.json` and delete `agent/patches/`. Run the install again, so that the lockfile has no patch entry.
2. Remove the `COPY agent/patches ./patches` line from `agent/Dockerfile`.

**Verify**: compare the package lists of the old and new lockfile with a short script. Exactly the 20 packages above are gone, none is new, and no version changed. The frozen install and both audits exit 0.

### 2. Remove the image steps for the patch

1. `agent/scripts/build-image.ts`: remove the patch file, the manifest rewrite with `postinstall`, and the `apt-get` line that installs `patch`. Keep the copy of `convex/shared`, the two other `dockerfile_lines` and the check of the built image. Remove imports that are not used any more.
2. `agent/scripts/smoke-langgraph-image.mjs`: remove the `createDeepAgent` and `braces` imports and their assertions. Keep all other checks.

**Verify**: `vp run typecheck` and `vp run lint:check` exit 0, and `grep -rn "braces\|deepagents" agent --include=*.ts --include=*.mjs --include=Dockerfile --exclude-dir=node_modules -i` prints only lines from the tests of step 3 and the comment in `agent/src/models/index.ts` that step 4 changes.

### 3. Tests

The owner approves these exact test changes before the push. Make no other change to an existing test.

1. Delete `agent/tests/braces-security.test.ts` (8 cases). The package it tests is not installed any more.
2. `agent/tests/langsmith-interop.test.ts`, first test: remove the `deepagents` constant and its assertion, and name the test "Core uses one LangSmith SDK and retains trace provenance".

**Verify**: `vp run test:agent` exits 0 with exactly 8 tests fewer than before.

### 4. Texts

1. `agent/src/models/index.ts:13`: "Tool-using graphs need a LangChain model with working bindTools."
2. `agent/README.md`: remove the two `braces` paragraphs, but keep the statement that image scans reject High and Critical findings without exceptions. Keep the paragraph about the bgutil sidecar and give the section a heading that fits it.
3. `renovate.json`: change only the five descriptions. The new reason: these packages must move together, because CLI 1.5.1 needs LangSmith `^0.9`. Keep the facts about newer versions. Do not change `allowedVersions`.
4. Both dependency notes: add one dated line below the title that says that the agent has not used Deep Agents or `braces` since 2026-12-26 and that the text records the state of October. Do not rewrite the rest.

**Verify**: the full gate, the file sizes and `python3 -m json.tool renovate.json` exit 0.

## Done criteria

- [ ] `git grep -il "deepagents\|deep agents" -- . ':!docs/archive' ':!plans' ':!.superpowers'` lists only the two dependency notes.
- [ ] `git grep -n "braces@" -- agent` prints nothing.
- [ ] The lockfile comparison of step 1 holds.
- [ ] `APP_ENV=test vp run verify` exits 0.

## STOP conditions

- A source file outside this list imports `deepagents` or `braces`.
- The lockfile changes the version of a package that stays, or another package than the 20 leaves.
- An audit reports a new finding.
- A test other than the two in step 3 fails.

## Maintenance notes

- The change needs a new worker image. CI builds, checks and scans both images on the pull request. The rollout is a separate pull request in the infrastructure repository.
- Nothing needs `langchain` after this. Remove it together with the next upgrade of the LangChain packages, which can then also lift the five limits in `renovate.json`.
