import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  drainSettlements,
  insertCaptureFailure,
  rowOf,
  sourceWithFailedExtraction,
} from "../harness/dispositionFixtures";
import { modules } from "../harness/modules";
import { seed } from "../harness/sourceRecoveryFixtures";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { openFailureStatusZ } from "./shared/operationRecovery";
import { asWriter } from "./testHelpers";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const reader = await asWriter(t, "reader");
  /** Reads every page, as scripts/settle-stranded-failures.ts does. */
  const run = async (apply: boolean) => {
    const stranded: Id<"operationFailures">[] = [];
    const leftAlone: (string | null)[] = [];
    for (const status of openFailureStatusZ.options) {
      let cursor: string | null = null;
      for (let isDone = false; !isDone; ) {
        const page: {
          failure: null | {
            id: Id<"operationFailures">;
            sourceStatus: string | null;
            stranded: boolean;
          };
          isDone: boolean;
          continueCursor: string;
        } = await reader.mutation(api.strandedFailures.settle, {
          status,
          cursor,
          apply,
        });
        if (page.failure?.stranded) stranded.push(page.failure.id);
        else if (page.failure) leftAlone.push(page.failure.sourceStatus);
        ({ isDone, continueCursor: cursor } = page);
      }
    }
    await drainSettlements(t);
    return { stranded, leftAlone };
  };
  return { t, run };
}
type Backend = Awaited<ReturnType<typeof setup>>["t"];

/** What a decision wrote before it settled failures: the status and nothing else. */
const decideOnly = (
  t: Backend,
  id: Id<"sources">,
  status: Doc<"sources">["status"],
) => t.run((ctx) => ctx.db.patch(id, { status }));

const releasedByRecovery = async (t: Backend) => {
  const row = await sourceWithFailedExtraction(t);
  await t.run(async (ctx) => {
    await ctx.db.patch(row.sourceId, { title: "Renamed after the attempt" });
    await ctx.db.patch(row.failureId, { nextAttemptAt: 0 });
  });
  await t.mutation(internal.operationFailures.claimRecovery, {
    failureId: row.failureId,
  });
  expect((await rowOf(t, row.failureId)).status).toBe("needsReview");
  const source = await rowOf(t, row.sourceId);
  expect(source.activeExtractionAttemptId).toBeUndefined();
  return row;
};
const heldInReview = async (t: Backend) => {
  const row = await sourceWithFailedExtraction(t);
  await t.run((ctx) => ctx.db.patch(row.failureId, { status: "needsReview" }));
  return row;
};
const withoutOwnershipHistory = async (t: Backend) => {
  const row = await heldInReview(t);
  await t.run((ctx) =>
    ctx.db.patch(row.sourceId, {
      activeExtractionAttemptId: undefined,
      lastExtractionAttemptId: undefined,
    }),
  );
  return row;
};

for (const [state, make] of [
  ["just recorded", sourceWithFailedExtraction],
  ["in review with the hold kept", heldInReview],
  ["in review after recovery released the hold", releasedByRecovery],
  ["older than the ownership chain", withoutOwnershipHistory],
] as const)
  test.each(["promoted_followers", "triaged", "archived"] as const)(
    `settles an Extraction failure ${state} on a %s Source`,
    async (status) => {
      const { t, run } = await setup();
      const { sourceId, failureId, attemptId } = await make(t);
      await decideOnly(t, sourceId, status);
      const before = await rowOf(t, sourceId);

      expect((await run(false)).stranded).toEqual([failureId]);
      expect(await rowOf(t, sourceId)).toEqual(before);

      expect((await run(true)).stranded).toEqual([failureId]);
      expect((await rowOf(t, failureId)).status).toBe("resolved");
      expect((await rowOf(t, attemptId)).recoverySettled).toBe(true);
      const after = await rowOf(t, sourceId);
      expect(after.status).toBe(status);
      expect(after.activeExtractionAttemptId).toBeUndefined();
      // An archived Source keeps its explanation; the others lose the old block.
      expect(after.blockedDetails).toBe(
        status === "archived" ? before.blockedDetails : undefined,
      );
      expect(await run(false)).toEqual({ stranded: [], leftAlone: [] });
    },
  );

test("settles every capture failure of an archived Source", async () => {
  const { t, run } = await setup();
  const id = await seed(t, { status: "archived" });
  const failures = [
    await insertCaptureFailure(t, "yt:AAAAAAAAAAA"),
    await insertCaptureFailure(t, "yt:AAAAAAAAAAA", {
      operationId: "capture:second",
      nextAttemptAt: 1,
    }),
  ];
  expect((await run(false)).stranded).toEqual(failures);
  await run(true);
  for (const failure of failures)
    expect((await rowOf(t, failure)).status).toBe("resolved");
  expect(await rowOf(t, id)).toMatchObject({
    status: "archived",
    blockedReason: "no_text",
    blockedDetails: "This video is unavailable",
  });
});

test("counts, and leaves alone, failures that still need work", async () => {
  const { t, run } = await setup();
  const inReview = await heldInReview(t);
  await seed(t, { dedupeKey: "promoted", status: "promoted_followers" });
  const capture = await insertCaptureFailure(t, "promoted");
  const noSource = await insertCaptureFailure(t, "nothing captured");

  const result = await run(true);
  expect(result.stranded).toEqual([]);
  expect(result.leftAlone).toHaveLength(3);
  expect(new Set(result.leftAlone)).toEqual(
    new Set([null, "promoted_followers", "review_needed"]),
  );
  for (const id of [inReview.failureId, capture, noSource])
    expect((await rowOf(t, id)).status).toBe("needsReview");
  expect((await rowOf(t, inReview.sourceId)).activeExtractionAttemptId).toBe(
    inReview.attemptId,
  );
});

test("needs a writer", async () => {
  const { t } = await setup();
  await expect(
    t.mutation(api.strandedFailures.settle, {
      status: "needsReview",
      cursor: null,
      apply: false,
    }),
  ).rejects.toThrow(/Authentication required/);
});
