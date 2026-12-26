# Plan 048: Show the transcript that a signed listening session will store

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/decisionSignerRuntime.ts convex/decisionSignerDelivery.ts convex/decisionSignerDelivery.test.ts convex/decisionSignerRuntime.test.ts` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Decisions made

Keith decided both on 2026-12-25.

1. **Raise the summary limit from 700 to 1,500 characters.** With the old limit, a transcript above roughly 450 characters would lose its card and need web review. Discord's own limit of 2,000 characters for the whole card stays enforced. One existing assertion in `convex/decisionSignerDelivery.test.ts` changes from 701 to 1,501 characters. The limit is shared, so a card for any other action with a summary of 701 to 1,500 characters is now sent too, where it went to web review before.
2. **Listening sessions only.** There the transcript becomes the session's feedback, which is research data. Approve, reject and supersede also save it, as the draft's `decisionTranscript` (`convex/agentDrafts.ts:991`, `:1043`, `:1095`), but only as a record of the command that asked for the decision. Their cards do not show it. To show it there too would send more long cards to web review. Defer, enable feed and rate audio do not save it.

## Why this matters

A signer card on Discord or Telegram must show everything that a confirmation will save. For a listening session, the confirmation also stores the spoken transcript as the session's feedback, but the card does not show it. The signer confirms text that they have not seen. The feature is off by default (`DECISION_SIGNERS_ENABLED=false`), so this should be fixed before it is turned on.

## Current state

The card is built from the payload only:

`convex/decisionSignerRuntime.ts:305-326`

```ts
    const lines = Object.entries(intent.payload)
      .filter(([key]) => key !== "note")
      .map(
        ([key, value]) =>
          `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
      );
    if (intent.action === "createListeningSession") {
      const ratings =
        "ratings" in intent.payload ? intent.payload.ratings : undefined;
      for (const name of [
        "bodilyPleasantness",
        "goosebumps",
        "perceivedConsonance",
        "musicality",
        "easeOfComposability",
        "expandability",
      ] as const) {
        if (ratings?.[name] === undefined) lines.push(`${name}: Not given`);
      }
    }
    if (intent.action === "rateAudio" && "scores" in intent.payload) {
      const kind =
```

The transcript is in `intent.proposal.transcript`. The renderer refuses a card whose text does not fit, and the decision then goes to web review:

`convex/decisionSignerDelivery.ts:63-68`

```ts
    !safeText(card.note, 400) ||
    !card.payloadSummary.trim() ||
    !safeText(card.payloadSummary, 700)
  ) {
    throw new Error("Invalid signer card display");
  }
```

`convex/decisionSignerRuntime.ts` is at its size limit, so the summary code must move out first.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/agentToolDocket.test.ts convex/decisionSignerDisplay.test.ts convex/decisionSignerDelivery.test.ts convex/decisionSignerRuntime.test.ts convex/decisionSignerTransport.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/decisionSignerDisplay.ts`: create.
- `convex/decisionSignerDisplay.test.ts`: create.
- `convex/agentToolDocket.test.ts`: one more assertion.
- `convex/decisionSignerRuntime.ts` (baselined; gets smaller).
- `convex/decisionSignerDelivery.ts`, `convex/decisionSignerDelivery.test.ts`: the limit.
- `docs/wave2-signer-integration.md`: one sentence.

### Out of scope and constraints

Do not enable signers, change who may sign, the digest, the confirmation flow, the note or target limits, or what is stored. Never cut a transcript to make it fit.

## Git workflow

Use the assigned implementation branch or `advisor/048-show-transcript-on-signer-card`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): show the transcript on listening signer cards`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Move the summary and add the transcript line

`convex/decisionSignerDisplay.ts` (new file)

```ts
import type { Doc } from "./_generated/dataModel";
import { isAudioRatingKind, SCORE_KEYS_BY_KIND } from "./shared/audioFeedback";

export const SIGNER_ACTION_LABELS = {
  approve: "Approve",
  reject: "Reject",
  supersede: "Supersede",
  defer: "Defer",
  enableFeed: "Enable feed",
  createListeningSession: "Save listening session",
  rateAudio: "Rate audio",
};

const LISTENING_RATINGS = [
  "bodilyPleasantness",
  "goosebumps",
  "perceivedConsonance",
  "musicality",
  "easeOfComposability",
  "expandability",
] as const;

/**
 * Everything the signer approves, one line per value. A listening session
 * stores the proposal's transcript as its feedback, so it is shown too.
 */
export function signerPayloadSummary(
  intent: Pick<Doc<"decisionIntents">, "action" | "payload" | "proposal">,
  target: object,
): string {
  const lines = Object.entries(intent.payload)
    .filter(([key]) => key !== "note")
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
    );
  if (intent.action === "createListeningSession") {
    const ratings =
      "ratings" in intent.payload ? intent.payload.ratings : undefined;
    for (const name of LISTENING_RATINGS)
      if (ratings?.[name] === undefined) lines.push(`${name}: Not given`);
    lines.push(`Transcript: ${intent.proposal.transcript}`);
  }
  if (intent.action === "rateAudio" && "scores" in intent.payload) {
    const kind =
      "kind" in target &&
      typeof target.kind === "string" &&
      isAudioRatingKind(target.kind)
        ? target.kind
        : null;
    const scores = intent.payload.scores;
    for (const name of kind ? SCORE_KEYS_BY_KIND[kind] : [])
      if (scores[name] === undefined) lines.push(`${name}: Not given`);
  }
  return lines.join("\n") || "No additional payload.";
}
```

Then use it:

`convex/decisionSignerRuntime.ts`

```diff
@@ line 16 @@
   type SignerCardDisplay,
 } from "./decisionSignerDelivery";
+import {
+  SIGNER_ACTION_LABELS,
+  signerPayloadSummary,
+} from "./decisionSignerDisplay";
 import { discordId, object, telegramId } from "./decisionSignerParsing";
 import { withSignerDeadline } from "./decisionSignerTransport";
 import { createDiscordInteractionHandler } from "./discordInteractions";
-import { isAudioRatingKind, SCORE_KEYS_BY_KIND } from "./shared/audioFeedback";
 import { createTelegramWebhookHandler } from "./telegramWebhook";
 import {
@@ line 268 @@
 });

-const labels = {
-  approve: "Approve",
-  reject: "Reject",
-  supersede: "Supersede",
-  defer: "Defer",
-  enableFeed: "Enable feed",
-  createListeningSession: "Save listening session",
-  rateAudio: "Rate audio",
-};
 /** Full payload values are retained. Oversize displays fail closed to web review. */
 export const display = internalQuery({
@@ line 303 @@
           ? target.name
           : `${intent.target.kind} ${intent.target.id}`;
-    const lines = Object.entries(intent.payload)
-      .filter(([key]) => key !== "note")
-      .map(
-        ([key, value]) =>
-          `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
-      );
-    if (intent.action === "createListeningSession") {
-      const ratings =
-        "ratings" in intent.payload ? intent.payload.ratings : undefined;
-      for (const name of [
-        "bodilyPleasantness",
-        "goosebumps",
-        "perceivedConsonance",
-        "musicality",
-        "easeOfComposability",
-        "expandability",
-      ] as const) {
-        if (ratings?.[name] === undefined) lines.push(`${name}: Not given`);
-      }
-    }
-    if (intent.action === "rateAudio" && "scores" in intent.payload) {
-      const kind =
-        "kind" in target && isAudioRatingKind(target.kind) ? target.kind : null;
-      const scores = intent.payload.scores;
-      for (const name of kind ? SCORE_KEYS_BY_KIND[kind] : [])
-        if (scores[name] === undefined) lines.push(`${name}: Not given`);
-    }
     return {
       intentId,
       code: intent.code,
-      actionLabel: labels[intent.action],
+      actionLabel: SIGNER_ACTION_LABELS[intent.action],
       targetTitle: title,
       note: "note" in intent.payload ? (intent.payload.note ?? "") : "",
-      payloadSummary: lines.join("\n") || "No additional payload.",
+      payloadSummary: signerPayloadSummary(intent, target),
       payloadDigest: intent.payloadDigest,
     };
```

### 2. Raise the limit

Change 700 to 1500 in `renderSignerCard`, and 701 to 1501 in the existing test.

### 3. Correct the document

In `docs/wave2-signer-integration.md`, section "Provider transport and card state", add after the sentence that ends with "absent listening ratings.":

```text
A listening card also shows the transcript, which is saved as the session's
feedback.
```

### 4. Add the tests

`convex/decisionSignerDisplay.test.ts` (new file)

```ts
import { expect, test } from "vite-plus/test";
import { renderSignerCard } from "./decisionSignerDelivery";
import {
  SIGNER_ACTION_LABELS,
  signerPayloadSummary,
} from "./decisionSignerDisplay";

const proposal = (transcript: string) => ({
  channel: "discord",
  conversationId: "1",
  messageRef: "1",
  transcript,
});
const listening = (transcript: string) =>
  signerPayloadSummary(
    {
      action: "createListeningSession",
      payload: {
        conditions: { listeningMethod: "car", timeOfDay: "morning" },
        ratings: {},
      },
      proposal: proposal(transcript),
    },
    {},
  );
const render = (payloadSummary: string) =>
  renderSignerCard("discord", {
    intentId: "intent",
    code: "D-17",
    actionLabel: SIGNER_ACTION_LABELS.createListeningSession,
    targetTitle: "Composition",
    note: "",
    payloadSummary,
    payloadDigest: "0123abcd".repeat(8),
  });

test("a listening card shows the words that will be stored", () => {
  const summary = listening("The low fifth felt warm.");
  expect(summary).toContain("goosebumps: Not given");
  expect(summary).toContain("Transcript: The low fifth felt warm.");
  expect(JSON.stringify(render(summary))).toContain("The low fifth felt warm.");
});

test("a transcript that does not fit gets no card instead of a cut one", () => {
  expect(() => render(listening("word ".repeat(200)))).not.toThrow();
  expect(() => render(listening("word ".repeat(400)))).toThrow();
});

test("other actions do not repeat the proposal text", () => {
  expect(
    signerPayloadSummary(
      {
        action: "reject",
        payload: { note: "Unsupported premise" },
        proposal: proposal("Reject unsupported premise"),
      },
      {},
    ),
  ).toBe("No additional payload.");
});
```

The first file tests the text. This assertion checks that the card query uses it for a stored decision:

`convex/agentToolDocket.test.ts`

```diff
@@ line 4 @@
 import { modules } from "../harness/modules";
+import { internal } from "./_generated/api";
 import { agentToolByName } from "./agentToolRegistry";
@@ line 219 @@
     expect(listeningIntent?.payload).toEqual(listening.command.payload);
     expect(listeningIntent?.signature).toBeUndefined();
+    const card = await t.query(internal.decisionSignerRuntime.display, {
+      intentId: listeningIntent!._id,
+    });
+    expect(card?.payloadSummary).toContain(proposal.transcript);
     const runAction = vi.fn();
```

**Verify.** All focused suites pass. Remove the `Transcript:` line for a moment: the first new test and the test in `agentToolDocket.test.ts` must fail. Restore it.

## Test plan

The tests check that the card shows the words that will be stored, for the text alone and through the card query, that a transcript that does not fit gets no card, and that other actions stay as they were.

## Done criteria

- [ ] A listening card shows the full transcript or is refused.
- [ ] The text of cards for other actions is the same as before.
- [ ] `convex/decisionSignerRuntime.ts` is smaller than its recorded size.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 048 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a confirmed listening session no longer stores the proposal's transcript.

## Maintenance notes

If a new action stores proposal text as data, add it to `signerPayloadSummary` in the same change. A listening card shows everything that becomes research data. The transcript may contain line breaks, so a line in it can look like a rating; the real values always come before the `Transcript:` line.
