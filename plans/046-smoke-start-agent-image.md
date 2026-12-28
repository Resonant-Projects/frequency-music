# Plan 046: Start the agent worker before publishing its image

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- agent/Dockerfile agent/src/worker/runner.ts scripts/deployment-policy.test.ts docs/agent-image-release.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The publish workflow checks that `node`, `bun`, `codex` and `tsx` exist in the image, then scans and publishes it. It never starts the worker. The image runs the worker under Bun, while CI tests run under Node, and the image links `convex/shared` in its own way. A missing file or an import that Bun cannot resolve would pass every check and fail only on the production host.

## Current state

The runtime stage of the image ends with the worker as its command:

`agent/Dockerfile:126-132`

```dockerfile
USER agent
EXPOSE 2024

# Default to the always-on worker, run under Bun. Environment comes only from
# the container, as it did under tsx: no .env file is auto-loaded. The
# LangGraph Studio dev server is opt-in via the `dev` compose profile.
CMD ["bun", "--no-env-file", "src/worker/runner.ts"]
```

Without Convex settings the worker loads every graph, prints one line and exits 0:

`agent/src/worker/runner.ts:326-331`

```ts
  if (!hasLiveConfig()) {
    log(
      "CONVEX_SITE_URL (the HTTP actions origin) and AGENT_TOOL_SECRET are required to run the worker. CONVEX_URL and CONVEX_SELF_HOSTED_URL are not used for HTTP actions. Exiting.",
    );
    return;
  }
```

This makes a safe start test: nothing is contacted. Without any model key the graphs fail while loading, so the step passes a placeholder.

The Dockerfile already checks its tools while it builds, for example `codex --version` and `ffmpeg -encoders | grep libopus`. A start test belongs beside them. Two other places do not work: `.github/workflows/publish-agent-image.yml` has 34 bytes left under the size limit, and a script beside it would be missing when someone builds an older commit by hand, because that job checks out the commit it builds.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test scripts/deployment-policy.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `agent/Dockerfile`: one build step.
- `scripts/deployment-policy.test.ts`: one test.
- `docs/agent-image-release.md`: one sentence.

### Out of scope and constraints

Do not change the workflow, the worker, the image's command or user, the scan, signing or publishing. Do not pass a real key or a Convex URL. Do not run the publish workflow.

## Git workflow

Use the assigned implementation branch or `advisor/046-smoke-start-agent-image`. Keep one logical change with its tests. If asked to commit, use a subject such as `ci: start the agent worker before publishing its image`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing test

`scripts/deployment-policy.test.ts`

```diff
@@ line 89 @@
   });

+  it("starts the agent worker while its image is built", () => {
+    const runtime = read("agent/Dockerfile").split("\nUSER agent\n")[1];
+    const line = "are required to run the worker";
+    expect(runtime).toContain("bun --no-env-file src/worker/runner.ts 2>&1");
+    expect(runtime).toContain(`grep -F '${line}'`);
+    expect(runtime).toContain(
+      'CMD ["bun", "--no-env-file", "src/worker/runner.ts"]',
+    );
+    expect(read("agent/src/worker/runner.ts")).toContain(line);
+  });
+
   it("documents the pinned LangGraph CLI's Node 24 exception", () => {
     expect(JSON.parse(read("agent/langgraph.json")).node_version).toBe("24");
```

**Verify.** `APP_ENV=test vp test scripts/deployment-policy.test.ts`. The new test fails, the others pass.

### 2. Start the worker in the build

`agent/Dockerfile`

```diff
@@ line 125 @@
 RUN ln -s /app/agent/node_modules /app/node_modules
 USER agent
+
+# Start the worker once. It loads every graph under Bun, names the missing
+# Convex settings and exits 0; a missing module fails the build. The graphs
+# need a model key to load: this one is a placeholder, and there is no network.
+RUN --network=none log="$(ANTHROPIC_API_KEY=smoke-placeholder BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
+    bun --no-env-file src/worker/runner.ts 2>&1)" \
+    && echo "$log" | grep -F 'are required to run the worker' \
+    || { echo "$log"; exit 1; }
 EXPOSE 2024

```

With `--network=none` the start cannot contact anything. The cache variable stops Bun from leaving about 9 MB of transpiled files in the image. The whole log is printed when the check fails, so the reason is visible in the build output.

`docs/agent-image-release.md`

```diff
@@ line 11 @@
 requests and releases. GitHub-hosted runners build once, with BuildKit provenance
 `mode=max` and SBOM enabled, and export an OCI archive without pushing anywhere.
+The image build starts the worker once, without network or Convex settings, and
+fails if the worker cannot load its modules.
 The build records the index digest from the archive's single root descriptor.
 Skopeo loads its linux/amd64 image into Docker for the hardened runtime smoke
```

**Verify.** The suite passes.

### 3. Build the image, if Docker is available

Run `docker build -f agent/Dockerfile -t frequency-agent:smoke .` from the repository root. It must exit 0, and `docker history frequency-agent:smoke` must show a few kilobytes for the new step. Then prove that it can fail: build a temporary copy of the Dockerfile, outside the repository, with `RUN rm /app/convex/shared/agentContract.ts` before the new step. That build must fail with "Cannot find module". Remove only the images you made. If Docker is not available, say so in the report.

## Test plan

The build itself is the test, and pull requests run it. The unit test ties three things together, so a mistake shows without a build: the step starts the same command as the image, it runs as the image's user, and the text that it searches for is the text that the worker prints.

## Done criteria

- [ ] An image whose worker cannot load its modules cannot be built, scanned or published.
- [ ] The step contains no secret, has no network, and leaves no files in the image.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 046 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the worker contacts a service before `hasLiveConfig()`, or if the start needs a real key.

## Maintenance notes

If the image's command changes, change the start step with it; the unit test fails until both match. If the worker prints another line when its settings are missing, the build and the test fail together. Leaving Bun unpinned is a recorded decision; this step is what makes that safer. The build job also runs on the pull request, because `agent/**` changed. Wait for that job before merging.
