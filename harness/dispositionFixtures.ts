import type { TestConvex } from "convex-test";
import { internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type schema from "../convex/schema";
import { body, seed } from "./sourceRecoveryFixtures";

type TestBackend = TestConvex<typeof schema>;

/** A Source in review because its Extraction failed; the failed attempt holds it. */
export async function sourceWithFailedExtraction(
  t: TestBackend,
  extra: Partial<Doc<"sources">> = {},
) {
  const sourceId = await seed(t, {
    status: "text_ready",
    blockedReason: undefined,
    blockedDetails: undefined,
    rawText: body,
    ...extra,
  });
  const prepared = await t.mutation(internal.extractInternal.beginExtraction, {
    sourceId,
    model: "test",
  });
  if ("skipped" in prepared) throw new Error(prepared.reason);
  const { attemptId } = prepared;
  await t.mutation(internal.extractInternal.failExtraction, {
    attemptId,
    error: "Timeout",
  });
  const failure = await t.run((ctx) =>
    ctx.db
      .query("operationFailures")
      .withIndex("by_operation", (q) =>
        q.eq("operationId", `extraction:${attemptId}`),
      )
      .unique(),
  );
  if (!failure) throw new Error("The failed Extraction recorded no failure");
  return { sourceId, attemptId, failureId: failure._id };
}

/** An open capture failure for the page that `dedupeKey` names. */
export const insertCaptureFailure = (
  t: TestBackend,
  dedupeKey: string,
  extra: Partial<Doc<"operationFailures">> = {},
) =>
  t.run((ctx) =>
    ctx.db.insert("operationFailures", {
      operationId: `capture:${dedupeKey}`,
      causeKey: "capture",
      captureDedupeKey: dedupeKey,
      target: {
        kind: "capture",
        input: { url: "https://example.org/a", query: "q", rationale: "r" },
      },
      message: "failed",
      status: "needsReview",
      attempts: 0,
      createdAt: 1,
      updatedAt: 1,
      nextAttemptAt: 0,
      ...extra,
    }),
  );

export async function rowOf<
  T extends "sources" | "operationFailures" | "extractionAttempts",
>(t: TestBackend, id: Id<T>): Promise<Doc<T>> {
  const row = await t.run((ctx) => ctx.db.get(id));
  if (!row) throw new Error(`No row ${id}`);
  return row;
}

const SETTLEMENT_JOBS = {
  "operationFailures:settleExtractionChain":
    internal.operationFailures.settleExtractionChain,
  "operationFailures:settleCaptured": internal.operationFailures.settleCaptured,
  "operationFailures:settleArchivedSource":
    internal.operationFailures.settleArchivedSource,
};

/** Runs queued settlement jobs, and the jobs they queue, but no other work. */
export async function drainSettlements(t: TestBackend) {
  const drained = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const job = jobs.find(
      ({ _id, name }) => name in SETTLEMENT_JOBS && !drained.has(_id),
    );
    if (!job) return;
    drained.add(job._id);
    const run = SETTLEMENT_JOBS[job.name as keyof typeof SETTLEMENT_JOBS];
    await t.mutation(run, job.args[0]);
  }
  throw new Error("Settlement did not drain");
}
