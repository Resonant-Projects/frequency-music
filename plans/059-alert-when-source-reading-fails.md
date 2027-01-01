# Plan 059: Send an alert when a batch of sources cannot be read

> **Executor instructions.** Read this plan before editing. Run each check in order. Stop on unexpected results as specified below. Fix lint, format and type errors in your own code without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat c4952c38..HEAD -- convex/dashboard.ts convex/workflows.ts convex/extractInternal.ts .env.schema .env.test harness/modules.ts` and `git status --short`. If a file in scope changed, compare it with the excerpts below. Stop if they conflict.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW. Without one new setting the code does nothing. A failed alert cannot fail a batch.
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `c4952c38`, 2027-01-01. On the [review page](https://44o9mnsw3vok.postplan.dev/v/1) Keith chose an alert "only when source reading fails" instead of an hourly test call. The operator steps at the end need a separate yes.

## Why this matters

From 28 December 2026 to 1 January 2027 every Anthropic call was refused because the credit was used up. Nobody knew until a planned check on 1 January. By then 26 sources needed a retry, and there was no Weekly Turn and no Weekend Pick.

The batch job that reads sources runs every 8 hours and already counts its failures. It only writes them to a log and a statistics table. This plan sends that result to the lab's Uptime Kuma, which notifies Keith.

## Current state

`convex/workflows.ts:73`, `batchExtractionWorkflow`, reads up to 3 sources with the status `text_ready`. It skips a source that changed in the meantime, and then reports the counts in one step:

```ts
    const counts = countBatchExtractionOutcomes(outcomes);
    await ctx.runMutation(internal.dashboard.recordBatchExtractionOutcome, {
      ...counts,
    });
```

`allFailed` is `attempted > 0 && failed === attempted`. Do not change this workflow: a different step would break a run that is in progress at the deploy.

`convex/dashboard.ts:181`, `recordBatchExtractionOutcome`, is an internal mutation with `{ attempted, succeeded, failed, allFailed }`. It writes the counts to `stats` and returns `null`. Nothing else calls it. The file is 31,006 bytes and its limit is 31,248.

When one source fails, `failExtraction` (`convex/extractInternal.ts:724`) stores the redacted provider message, up to 1,000 characters, in `extractionAttempts.error`, with `status: "failed"` and `updatedAt`. The index `by_status_updated` is on `["status", "updatedAt"]`. If the model answered and only the storing failed, the status is `generated` and not `failed`.

`convex/ingest.ts:15` exports `fetchWithTimeout(url, options, timeoutMs)`, the repository's `fetch` with a time limit for the default Convex runtime. `agent/src/worker/liveness.ts` is the pattern for a Kuma push: accept only an `https:` URL because its path holds a token, never log the URL, and stop after 8 seconds.

Kuma's push address takes `status=up` or `status=down` and a `msg`. An explicit `down` goes to DOWN at once. Kuma notifies when the status changes, so a second `down` sends nothing new. A push monitor also goes to DOWN when it gets no push within its interval, which is at most 2,073,600 seconds (24 days) in the installed major version, 1. A new push monitor has no push yet, so it goes to DOWN at once. An `up` must come before the first `down`, or that `down` sends no alert.

## Commands you will need

Run from the repository root on Node 26. For a new worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. Without that script, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| New tests | `vp test convex/readingAlert.test.ts` | All pass |
| Nearby tests | `vp test convex/workflows.test.ts && vp test harness/dashboard.harness.test.ts` | All pass, no edit |
| Types | `vp run typecheck:scripts` | Exit 0 |
| Settings tests | `vp test scripts` | All pass |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 |

Never run `convex codegen`, `dev`, `deploy`, `run` or `env`: they contact production. Never call a real model or a real monitor.

## Scope

In scope:

- `convex/readingAlert.ts` and `convex/readingAlert.test.ts` (create)
- `convex/dashboard.ts` (one statement in `recordBatchExtractionOutcome`)
- `convex/_generated/api.d.ts`, `harness/modules.ts` (one entry each)
- `.env.schema`, `.env.test` (one setting)
- `plans/059-alert-when-source-reading-fails.md` and its row in `plans/README.md`

Out of scope: `convex/workflows.ts`, `convex/crons.ts`, `convex/extract*.ts`, `convex/llmNode.ts`, `agent/`, `web/`, existing tests, retries, and the keys that `recordBatchExtractionOutcome` writes.

## Git workflow

Branch `advisor/059-alert-when-source-reading-fails`. One commit: `feat(convex): alert when no source in a batch could be read`. Keep hooks on. No co-author or assistance lines. Do not push or open a pull request.

## Steps

### 1. Add the report

Create `convex/readingAlert.ts` in the default runtime (no `"use node"`).

`latestFailure` is an `internalQuery` with `{ since: v.number() }`. It returns the `error` of the newest `extractionAttempts` row with `status: "failed"` and `updatedAt >= since`, or `null`. Use the index for both fields.

`report` is an `internalAction` with `{ failed: v.number() }` and returns `null`. `failed` is the number of sources when all of them failed, and `0` when at least one was read.

1. Read `process.env.SOURCE_READING_PUSH_URL`. If it is empty, return. If it is not an `https:` URL, log "SOURCE_READING_PUSH_URL is not an https URL" without the value and return.
2. With `failed === 0`, push `status=up` and `msg=Sources can be read`.
3. Else call `latestFailure` with the time one hour ago and push `status=down`. The message is `No source could be read (N tried)`, then `: ` and the reason if there is one. Cut the whole message to 250 characters.
4. Push with `fetchWithTimeout`, a limit of 8,000 ms and `redirect: "error"` (a sign-in page that answers 200 must not count as sent). Use `URL.searchParams.set` for `status` and `msg`. `set` also replaces values from Kuma's sample address, which would otherwise hide a `down`.
5. A failed push must not throw. Log only the HTTP status or the error's `name`. Never log the URL or the error's message, because the message can contain the URL.

**Verify**: `vp run typecheck:scripts` exits 0 after step 2.

### 2. Connect it

In `recordBatchExtractionOutcome`, before `return null`:

```ts
    if (args.attempted > 0 && process.env.SOURCE_READING_PUSH_URL)
      await ctx.scheduler.runAfter(0, internal.readingAlert.report, {
        failed: args.allFailed ? args.failed : 0,
      });
```

A batch with nothing to read sends nothing. It must not report `up`, because that would end an alert while the fault is still there. The check of the setting keeps existing tests and an installation without the setting free of a scheduled job.

Add the module by hand to `convex/_generated/api.d.ts` (the import and the map entry) and to `harness/modules.ts`, in the form of the entries beside it.

Add `SOURCE_READING_PUSH_URL=` to `.env.schema` with `# @sensitive @optional` and a comment: the Kuma push address for failed source reading; empty turns the alert off. Add the same name with an empty value to `.env.test`.

**Verify**: `vp run typecheck:scripts && vp test scripts && vp test convex/workflows.test.ts && vp test harness/dashboard.harness.test.ts` exits 0. `convex/dashboard.ts` stays at or below 31,248 bytes.

### 3. Test it

See the test plan.

**Verify**: `vp test convex/readingAlert.test.ts` passes.

## Test plan

Create `convex/readingAlert.test.ts` with `convexTest`, fake timers and `vi.stubEnv`, as `convex/docketBlurbs.test.ts` does. Replace `globalThis.fetch` with `vi.stubGlobal`. Use a made-up address such as `https://kuma.test/api/push/private-token`. Start from `internal.dashboard.recordBatchExtractionOutcome` and let the scheduled functions finish, so that the connection is tested too.

| Case | Expected |
|---|---|
| No setting, all failed | No `fetch`; no row in `_scheduled_functions` |
| An `http:` setting, all failed | No `fetch`; the log does not contain the value |
| 3 of 3 failed; a failed attempt from now with "Your credit balance is too low…" | One push, `status=down`; `msg` has "3 tried" and that text |
| All failed; the newest failed attempt is 2 hours old | `status=down`; `msg` has no reason |
| All failed; the reason has 1,000 characters | `msg` has at most 250 characters |
| 2 of 3 failed | One push, `status=up` |
| Each push | `redirect` is `error` |
| Nothing attempted | No `fetch`; no row in `_scheduled_functions` |
| The address ends with `?status=up&msg=OK&ping=`, all failed | Exactly one `status`, and it is `down` |
| The push answers 500, or throws an error whose message has the address | No throw; the `stats` rows exist; the log does not contain `private-token` |

Then change the "nothing attempted" condition in your worktree to send always, make sure that its test fails, and restore it.

## Done criteria

- [ ] `APP_ENV=test vp run verify` exits 0, with the one exception named above.
- [ ] `git grep -ln "readingAlert" -- convex harness` names exactly `convex/_generated/api.d.ts`, `convex/dashboard.ts`, `convex/readingAlert.ts` and `harness/modules.ts`.
- [ ] `git diff --stat origin/main -- convex/workflows.ts convex/crons.ts` is empty, and no existing test changed.
- [ ] `git status --short` shows no file outside the scope.
- [ ] The `plans/README.md` row is updated.

## STOP conditions

- An existing test needs a change.
- `convex/dashboard.ts` goes over its size limit.
- The change needs a new step or a new argument in `batchExtractionWorkflow`.

## Operator steps after the merge

Each step changes production or something outside this repository. They need Keith's yes.

1. Deploy the backend. Nothing is sent yet.
2. In the infrastructure repository, add one push monitor, `frequency-source-reading`, with an interval of 2,073,600 seconds (24 days, the maximum). Use the maintenance monitor script there, because it attaches the active notification channel and makes sure of it. The script writes the push address to a private file. Push `status=up` immediately. The new monitor can send one "No heartbeat in the time window" alert before that.
3. Set `SOURCE_READING_PUSH_URL` in the Convex environment from that file through stdin. Never put the value on a command line. Then delete the file.
4. Make sure that the monitor is UP. Then run the internal action `readingAlert:report` once with `{"failed": 1}`. This tests the real path: the setting, the Convex runtime and the network. It sends "No source could be read (1 tried)". **Keith confirms that the alert arrived.** Then run it with `{"failed": 0}`, and make sure that the monitor is UP. The work is done only after that confirmation.

To turn the alert off, clear the setting and pause the monitor.

## Maintenance notes

- The alert covers any reason why no source in a batch could be read, not only a refusal by Anthropic. The message names the reason.
- **What it does not see**: a refusal while no source waits. A failed hypothesis, recipe, Weekly Turn or Weekend Pick sends nothing. Plan 058 makes the failed worker runs visible on the runs page.
- An alert arrives after the first batch that fails completely: at most 8 hours after the refusal when sources wait.
- The alert ends after the next batch that reads a source. If the queue is empty, it stays until then.
- Kuma needs an interval. With 24 days it also alerts when no source was tried for that time.
- An hourly test call was considered. Keith decided against it on 2027-01-01.
