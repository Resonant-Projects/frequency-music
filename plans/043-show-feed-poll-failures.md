# Plan 043: Show why a feed brings nothing

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- docs/wave2-backend-integration.md convex/ingest.ts convex/feeds.ts web/src/routes/ingest.tsx` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

When a feed moves, blocks the poller or returns an error page, the poll catches the error, returns it to a cron job that ignores it, and ends as a success. Nothing appears in the logs or on `/ingest`. The feed looks healthy and simply stops bringing Sources, sometimes for months. A poll that finds nothing also erases the date of the last item, which was the only other clue.

## Current state

`pollFeed` collects errors and returns them:

`convex/ingest.ts:383-393`

```ts
        id: args.feedId,
        lastPolledAt: Date.now(),
        lastItemAt: latestItemDate,
      });
    } catch (fetchError) {
      errors.push(`Fetch error: ${String(fetchError)}`);
    }

    return { processed, errors };
  },
});
```

The cron entry `pollAllFeedsInternal` (`:434-446`) catches only thrown errors and ignores the returned ones.

`updateLastPolled` writes `undefined` over the last item date:

`convex/feeds.ts:158-165`

```ts
    if (!feed) throw new ConvexError("Feed not found");
    await ctx.db.patch("feeds", args.id, {
      revision: nextRevision(feed),
      lastPolledAt: args.lastPolledAt,
      lastItemAt: args.lastItemAt,
      updatedAt: Date.now(),
    });
  },
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/feedPollFailures.test.ts convex/ingest.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Typecheck | `vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/ingest.ts`, `convex/feeds.ts`: existing.
- `convex/feedPollFailures.test.ts`: create.
- `web/src/components/feed-poll-failure.tsx`: create.
- `docs/wave2-backend-integration.md`: add the new writer to the revision table.
- `web/src/routes/ingest.tsx` (baselined at 23,274 bytes; about 220 bytes are free).

### Out of scope and constraints

Do not disable a failing feed, change the schedule, add retries or change how items become Sources. Do not change the schema: `feeds.metadata` already accepts any value and `convex/schema.ts` has no room. Do not poll a real feed.

## Git workflow

Use the assigned implementation branch or `advisor/043-show-feed-poll-failures`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix: show why a feed brings nothing`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the failing tests

`convex/feedPollFailures.test.ts` (new file)

```ts
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import schema from "./schema";

const EMPTY_FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>f</title></channel></rss>`;

const start = Date.UTC(2026, 11, 25);

beforeEach(() => {
  vi.useFakeTimers({ now: start, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const t = convexTest(schema, modules);
  const id = await t.run((ctx) =>
    ctx.db.insert("feeds", {
      name: "Journal",
      url: "https://example.org/feed",
      type: "rss",
      enabled: true,
      lastItemAt: 5,
      metadata: { note: "keep" },
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  return {
    row: () => t.run((ctx) => ctx.db.get(id)),
    poll: async (response: () => Response) => {
      vi.stubGlobal("fetch", async () => response());
      await t.action(internal.ingest.pollAllFeedsInternal, {});
    },
  };
}

test("a failing feed says since when, how often and why", async () => {
  const { row, poll } = await setup();
  await poll(() => new Response("", { status: 503 }));
  const first = (await row())!.metadata.pollFailure;
  expect(first).toMatchObject({ count: 1, since: start });
  expect(first.error).toContain("503");
  vi.setSystemTime(start + 1000);
  await poll(() => new Response("", { status: 503 }));
  expect(await row()).toMatchObject({
    revision: 2,
    metadata: { note: "keep", pollFailure: { count: 2, since: start } },
  });
  expect(vi.mocked(console.error)).toHaveBeenCalledTimes(2);
});

test("a successful poll clears the failure and keeps the last item date", async () => {
  const { row, poll } = await setup();
  await poll(() => new Response("", { status: 503 }));
  await poll(() => new Response(EMPTY_FEED));
  const after = (await row())!;
  expect(after.metadata).toEqual({ note: "keep" });
  expect(after.lastItemAt).toBe(5);
  expect(after.lastPolledAt).toBe(start);
});
```

**Verify.** `APP_ENV=test vp test convex/feedPollFailures.test.ts`. Both fail.

### 2. Record the failure

`convex/feeds.ts`

```diff
@@ line 160 @@
       revision: nextRevision(feed),
       lastPolledAt: args.lastPolledAt,
-      lastItemAt: args.lastItemAt,
+      // A poll that found nothing new carries no date.
+      ...(args.lastItemAt === undefined ? {} : { lastItemAt: args.lastItemAt }),
+      ...(feed.metadata?.pollFailure
+        ? { metadata: { ...feed.metadata, pollFailure: undefined } }
+        : {}),
       updatedAt: Date.now(),
     });
@@ line 166 @@
 });

+/** Keep the last poll failure on the feed until a poll succeeds. */
+export const recordPollFailure = internalMutation({
+  args: { id: v.id("feeds"), error: v.string() },
+  returns: v.null(),
+  handler: async (ctx, args) => {
+    const feed = await ctx.db.get("feeds", args.id);
+    if (!feed) return null;
+    const now = Date.now();
+    const previous = feed.metadata?.pollFailure;
+    await ctx.db.patch("feeds", args.id, {
+      metadata: {
+        ...feed.metadata,
+        pollFailure: {
+          error: args.error.slice(0, 500),
+          since: previous?.since ?? now,
+          count: (previous?.count ?? 0) + 1,
+        },
+      },
+      revision: nextRevision(feed),
+      updatedAt: now,
+    });
+    return null;
+  },
+});
+
 export const setEnabled = mutation({
```

`convex/ingest.ts`

```diff
@@ line 1 @@
 import { v } from "convex/values";
+import { redactError } from "./shared/redactError";
 import { api, internal } from "./_generated/api";
 import type { Doc, Id } from "./_generated/dataModel";
@@ line 386 @@
       });
     } catch (fetchError) {
-      errors.push(`Fetch error: ${String(fetchError)}`);
+      const error = `Fetch error: ${redactError(fetchError)}`;
+      errors.push(error);
+      await ctx.runMutation(internal.feeds.recordPollFailure, {
+        id: args.feedId,
+        error,
+      });
     }
+    if (errors.length > 0)
+      console.error(`Feed ${feed.name} poll errors:`, errors);

     return { processed, errors };
```

In the table of revision writers in `docs/wave2-backend-integration.md`, add `recordPollFailure` after `updateLastPolled`: every feed write increments the revision.

**Verify.** The focused suites pass.

### 3. Show it

`web/src/components/feed-poll-failure.tsx` (new file)

```tsx
import { Show } from "solid-js";
import type { Doc } from "../../../convex/_generated/dataModel";
import { css } from "../../styled-system/css";
import { DateTime } from "./ui/time";

type PollFailure = { error: string; since: number; count: number };

const failureClass = css({
  color: "zodiac.cream/66",
  fontSize: "sm",
  overflowWrap: "anywhere",
});

/** Why a feed brings nothing: its polls have failed since the last success. */
export function FeedPollFailure(props: { feed: Doc<"feeds"> }) {
  const failure = () =>
    props.feed.metadata?.pollFailure as PollFailure | undefined;
  return (
    <Show when={failure()}>
      {(current) => (
        <p class={failureClass}>
          Failing since <DateTime value={current().since} />, {current().count}{" "}
          in a row: {current().error}
        </p>
      )}
    </Show>
  );
}
```

`web/src/routes/ingest.tsx`

```diff
@@ line 23 @@
   UITextarea,
 } from "../components/ui";
+import { FeedPollFailure } from "../components/feed-poll-failure";
 import {
   createAction,
@@ line 489 @@
                         {feed().type} · {feed().url}
                       </p>
+                      <FeedPollFailure feed={feed()} />
                     </div>
                     <UIButton
```

**Verify.** `vp run typecheck:web` exits 0. If it cannot find `styled-system`, run `(cd web && vpx panda codegen && vpx panda cssgen)` once.

## Test plan

The tests run the real cron action against a fake HTTP reply. They check the first failure, the count and start time of a second one, that each failure raises the feed's revision, the log line, and that a success clears the failure, keeps other metadata and keeps the last item date.

## Done criteria

- [ ] `/ingest` shows since when, how often and why a feed fails, and stops showing it after a successful poll.
- [ ] Each failed poll writes one `console.error` line.
- [ ] Removing the `revision` write from `recordPollFailure` makes a test fail.
- [ ] A poll with no new items keeps `lastItemAt`.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 043 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if `feeds.metadata` has become a strict validator.

## Maintenance notes

`feeds.list` is on the list of ungated queries, so the error text can be read without signing in. It is redacted by `redactError` and cut to 500 characters. Feed URLs are already returned by the same query. A failure on one item goes to the log only, because the feed itself still works. A server that returns an HTML page with status 200 still counts as an empty feed; add a check for that if one turns up.
