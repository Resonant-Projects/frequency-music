# Plan 040: Count only real video failures against a transcript

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- agent/src/tools/youtubeTranscript.ts agent/src/graphs/transcript-capture/nodes.ts agent/src/state/transcriptCaptureState.ts agent/tests/youtube-transcript.test.ts convex/transcriptCapture.ts convex/shared/agentToolManifest.ts docs/agent-tool-surface.md agent/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Decisions for the maintainer

1. **One existing assertion changes.** `agent/tests/youtube-transcript.test.ts:307-313` expects an upcoming stream to be `failed`. It becomes `not_yet`. Default: approved with this plan.

## Why this matters

A YouTube Source gets five counted attempts. After that it is parked for review and the cron leaves it alone. Two things that say nothing about the video use up those attempts:

- a Groq outage or a refused API key, which fails every video in the batch, up to 20 per run;
- a stream or premiere that has not started yet.

With a run every three hours and a backlog that fits one batch, an outage of about 12 hours parks every video in it. Someone must then rearm each Source by hand. During an outage each run also downloads the audio of up to 20 videos for nothing.

## Current state

The transcriber returns `failed` for a network error, any non-429 status and an upcoming stream:

`agent/src/tools/youtubeTranscript.ts:329-343`

```ts
            body: form,
            redirect: "error",
            signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
          });
        } catch (error) {
          return { kind: "failed", detail: `Groq: ${redactError(error)}` };
        }
        if (response.status === 429) {
          await response.body?.cancel().catch(() => undefined);
          return { kind: "rate_limited", detail: "Groq: HTTP 429" };
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          return { kind: "failed", detail: `Groq: HTTP ${response.status}` };
        }
```

The worker records everything that is not a rate limit as `attempted`, and stops the batch only at a rate limit:

`agent/src/graphs/transcript-capture/nodes.ts:156-164`

```ts
      } else {
        // A rate limit is not the video's fault and does not count against it.
        await record(row, {
          outcome:
            outcome.kind === "rate_limited" ? "rate_limited" : "attempted",
          detail: outcome.detail,
        });
        if (outcome.kind === "failed") tally.failed++;
      }
```

The Convex tool counts only `attempted`. Its other uncounted outcome, `rate_limited`, stores the detail and moves the Source behind untried ones. That is the right effect here, so the tool's arguments and behavior do not change, only its description:

`convex/transcriptCapture.ts:84-91`

```ts
 * - captured: the transcript enters text_ready with its provenance;
 * - unavailable: the video has no usable audio or speech (review_needed);
 * - attempted: a failure; the Source moves behind untried ones, and after
 *   MAX_TRANSCRIPT_ATTEMPTS of them it is parked for review;
 * - rate_limited: YouTube or Groq refused the request; the Source moves
 *   behind untried ones without counting against it.
 */
export const recordTranscriptCapture = internalMutation({
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `(cd agent && vp test tests/transcript-attempts.test.ts tests/youtube-transcript.test.ts)` | All named suites pass after the fix |
| Focused tests | `vp run test:agent` | All named suites pass after the fix |
| Focused tests | `APP_ENV=test vp test convex/transcriptCapture.test.ts convex/agentToolRegistry.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:agent` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `agent/src/tools/youtubeTranscript.ts`, `agent/src/graphs/transcript-capture/nodes.ts`, `agent/src/state/transcriptCaptureState.ts`.
- `agent/tests/transcript-attempts.test.ts`: create.
- `agent/tests/youtube-transcript.test.ts`: the one assertion.
- Text only: `agent/README.md`, `docs/agent-tool-surface.md`, `convex/shared/agentToolManifest.ts` and the comment on `recordTranscriptCapture` in `convex/transcriptCapture.ts`. The manifest and the tool doc are at their size limits (21,544 and 25,568 bytes), so their text may not get longer.

### Out of scope and constraints

Do not change any code in `convex/`, the arguments or behavior of the tool, `MAX_TRANSCRIPT_ATTEMPTS`, the pace, the batch size, the 429 handling or the length checks. Do not add retries inside a run. Do not call YouTube or Groq.

## Git workflow

Use the assigned implementation branch or `advisor/040-count-real-transcript-failures`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(agent): count only real video failures against a transcript`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`agent/tests/transcript-attempts.test.ts` (new file)

```ts
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import {
  createCaptureTranscriptsNode,
  createSummarizeNode,
} from "../src/graphs/transcript-capture/nodes";
import type { TranscriptCaptureState } from "../src/state/transcriptCaptureState";
import {
  createYouTubeTranscriber,
  type TranscriptOutcome,
} from "../src/tools/youtubeTranscript";

const ytDlp = async (args: string[]) => {
  const template = args[args.indexOf("-o") + 1]!;
  await writeFile(`${dirname(template)}/vid.webm`, Buffer.from("audio"));
  return { code: 0, output: "[download] done" };
};
const transcribe = (fetchImpl: () => Promise<Response>) =>
  createYouTubeTranscriber({
    apiKey: "k",
    ytDlp,
    fetchImpl: vi.fn(fetchImpl),
  }).transcribe("dQw4w9WgXcQ");

test.each([
  [400, "failed"],
  [401, "service_down"],
  [403, "service_down"],
  [413, "failed"],
  [429, "rate_limited"],
  [500, "service_down"],
  [503, "service_down"],
])("Groq HTTP %i means %s", async (status, kind) => {
  expect(
    await transcribe(async () => new Response("{}", { status })),
  ).toMatchObject({ kind });
});

test("an unreachable Groq is not the video's fault", async () => {
  expect(
    await transcribe(async () => {
      throw new Error("connect ECONNREFUSED");
    }),
  ).toMatchObject({ kind: "service_down" });
});

/** Runs one batch and returns the outcome recorded for each video. */
async function batch(outcomes: TranscriptOutcome[]) {
  const callTool = vi.fn(async (name: string, _args?: unknown) =>
    name === "listTranscriptBacklog"
      ? {
          rows: outcomes.map((_, i) => ({ id: `s${i}`, videoId: `v${i}` })),
          isDone: true,
        }
      : { updated: true },
  );
  const pending = [...outcomes];
  const update = await createCaptureTranscriptsNode(
    callTool,
    { configured: true, transcribe: async () => pending.shift()! },
    async () => undefined,
  )({ agentRunId: "run-t" });
  const { summary } = await createSummarizeNode(callTool)({
    agentRunId: "run-t",
    ...update,
  } as TranscriptCaptureState);
  return {
    summary,
    recorded: callTool.mock.calls
      .filter(([name]) => name === "recordTranscriptCapture")
      .map(([, args]) => (args as { outcome: string }).outcome),
  };
}
const gone = { kind: "unavailable", detail: "Private video" } as const;

test("a failing service stops the batch without counting an attempt", async () => {
  const { recorded, summary } = await batch([
    { kind: "service_down", detail: "Groq: HTTP 503" },
    gone,
  ]);
  expect(recorded).toEqual(["rate_limited"]);
  expect(summary).toContain("the transcription service failed");
});

test("an upcoming stream does not count and does not stop the batch", async () => {
  const { recorded, summary } = await batch([
    { kind: "not_yet", detail: "Not yet available" },
    { kind: "failed", detail: "Groq: HTTP 400" },
    gone,
  ]);
  expect(recorded).toEqual(["rate_limited", "attempted", "unavailable"]);
  expect(summary).toContain("1 unavailable, 1 failed, 1 not yet available");
});
```

**Verify.** `(cd agent && vp test tests/transcript-attempts.test.ts)`. Seven tests fail. The 400, 413 and 429 cases pass.

### 2. Name the two new outcomes

`agent/src/tools/youtubeTranscript.ts`

```diff
@@ line 54 @@
   | { kind: "unavailable"; detail: string }
   | { kind: "rate_limited"; detail: string }
+  /** Not downloadable yet. Says nothing about the video, so try it later. */
+  | { kind: "not_yet"; detail: string }
+  /** The transcriber itself is failing, so no video in this batch can work. */
+  | { kind: "service_down"; detail: string }
   | { kind: "failed"; detail: string };

@@ line 252 @@
       if (NOT_YET.test(output)) {
         return {
-          kind: "failed",
+          kind: "not_yet",
           detail: `Not yet available: ${errorLine(output)}`,
         };
@@ line 332 @@
           });
         } catch (error) {
-          return { kind: "failed", detail: `Groq: ${redactError(error)}` };
+          return {
+            kind: "service_down",
+            detail: `Groq: ${redactError(error)}`,
+          };
         }
         if (response.status === 429) {
@@ line 340 @@
         if (!response.ok) {
           await response.body?.cancel().catch(() => undefined);
-          return { kind: "failed", detail: `Groq: HTTP ${response.status}` };
+          // 4xx describes this audio, except for a refused key.
+          const down =
+            response.status >= 500 || [401, 403].includes(response.status);
+          return {
+            kind: down ? "service_down" : "failed",
+            detail: `Groq: HTTP ${response.status}`,
+          };
         }
         const body = (await response.json()) as {
```

### 3. Use them in the batch

`agent/src/state/transcriptCaptureState.ts`

```diff
@@ line 8 @@
   failed: number;
+  /** Upcoming streams, which a later run tries again. */
+  notYet: number;
   rateLimited: boolean;
+  /** The transcriber itself failed, so the batch stopped early. */
+  serviceDown: boolean;
   notConfigured: boolean;
 };
```

`agent/src/graphs/transcript-capture/nodes.ts`

```diff
@@ line 78 @@
       failed: 0,
+      notYet: 0,
       rateLimited: false,
+      serviceDown: false,
       notConfigured: !transcriber.configured,
     };
@@ line 155 @@
         tally.unavailable++;
       } else {
-        // A rate limit is not the video's fault and does not count against it.
+        // Only a failure of this video counts against it. The tool contract has
+        // one uncounted outcome, "rate_limited"; the detail names the cause.
         await record(row, {
-          outcome:
-            outcome.kind === "rate_limited" ? "rate_limited" : "attempted",
+          outcome: outcome.kind === "failed" ? "attempted" : "rate_limited",
           detail: outcome.detail,
         });
         if (outcome.kind === "failed") tally.failed++;
+        else if (outcome.kind === "not_yet") tally.notYet++;
       }
@@ line 178 @@
         )),
       );
-      if (outcome.kind === "rate_limited") {
-        // Stop at the first rate limit; the next cron run tries again.
-        tally.rateLimited = true;
+      if (outcome.kind === "rate_limited" || outcome.kind === "service_down") {
+        // Every later video would fail the same way; the next cron run retries.
+        if (outcome.kind === "rate_limited") tally.rateLimited = true;
+        else tally.serviceDown = true;
         break;
       }
@@ line 200 @@
       : tally.notConfigured
         ? "transcript-capture completed: skipped, GROQ_API_KEY is not configured"
-        : `transcript-capture completed: captured ${tally.captured.length} of ${tally.attempted} YouTube sources, ${tally.unavailable} unavailable, ${tally.failed} failed${tally.rateLimited ? ", stopped at a rate limit" : ""}${tally.captured.length ? `: ${tally.captured.join(" | ")}` : ""}`;
+        : `transcript-capture completed: captured ${tally.captured.length} of ${tally.attempted} YouTube sources, ${tally.unavailable} unavailable, ${tally.failed} failed${tally.notYet ? `, ${tally.notYet} not yet available` : ""}${tally.rateLimited ? ", stopped at a rate limit" : ""}${tally.serviceDown ? ", stopped because the transcription service failed" : ""}${tally.captured.length ? `: ${tally.captured.join(" | ")}` : ""}`;
     const auditEvents = await finalizeRunCompleted(
       callTool,
```

If a test builds a full `TranscriptCaptureTally`, add `notYet: 0` and `serviceDown: false`. Then change the one assertion named above.

### 4. Correct the descriptions

Text only. A test compares the manifest with the tool doc, so change both together.

- `convex/shared/agentToolManifest.ts` and `docs/agent-tool-surface.md`, tool `recordTranscriptCapture`: replace "five failed attempts (rate limits excluded) park a video for review" with "five failures of the video itself park it for review".
- `agent/README.md`: replace "stops at the first YouTube or Groq rate limit, and records every outcome through `recordTranscriptCapture`." with "stops at the first YouTube or Groq rate limit or Groq outage, and records every outcome through `recordTranscriptCapture`. Rate limits, outages and streams that have not started do not count against a video."
- `convex/transcriptCapture.ts`, in the comment on `recordTranscriptCapture`:

```diff
@@ line 88 @@
- * - rate_limited: YouTube or Groq refused the request; the Source moves
- *   behind untried ones without counting against it.
+ * - rate_limited: not the video's fault, so it does not count: a rate limit, a
+ *   Groq outage or a stream that has not started. The Source moves behind
+ *   untried ones.
  */
```

**Verify.** All focused commands pass, and `rg -n 'rate limits excluded' convex docs agent/README.md` finds nothing.

## Test plan

The new tests drive the real transcriber with a fake downloader and fake HTTP replies, then the real batch node and summary with fake outcomes. They check what is recorded for each video, that a service failure ends the batch, and that an upcoming stream does not.

## Done criteria

- [ ] A 5xx, 401 or 403 from Groq, or a network error or timeout while sending the request, records an uncounted outcome, stops the batch and appears in the run summary.
- [ ] An upcoming stream records an uncounted outcome, the batch goes on, and the run summary counts it as not yet available.
- [ ] The tool doc, the manifest, the README and the code comment say which outcomes do not count.
- [ ] Other 4xx replies, an unreadable reply and download failures still count.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 040 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if the Convex tool no longer treats `rate_limited` as uncounted.

## Maintenance notes

The stored outcome name `rate_limited` now also covers an outage and an upcoming stream; the detail text says which. A clearer name needs a contract change in `convex/shared/` and a deploy of both sides, which is not worth it for a label. If Groq returns 5xx or times out (after 3 minutes) for one specific audio file, that video never parks: it is retried behind the others and stops its batch each time. Watch run summaries for the same video repeating.
