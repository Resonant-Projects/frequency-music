// The one place that changes a Source Disposition: the status, the block that
// explains it and the Extraction hold that a decision ends. Callers keep their
// own auth and freshness checks. sourceTextStore owns the text and never
// imports this module.
import { literals } from "convex-helpers/validators";
import { ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { currentExtractions } from "./extractions";
import {
  settleCaptureFailures,
  settleExtractionFailures,
} from "./operationFailures";
import { advanceSourceVersion } from "./shared/sourceRecovery";
import { SETTABLE_SOURCE_STATUSES } from "./shared/statuses";
import { computeCanonicalDedupeKey } from "./sourceUtils";

type Source = Doc<"sources">;

export const settableSourceStatusValidator = literals(
  ...SETTABLE_SOURCE_STATUSES,
);

export type SourceBlock = {
  reason?: Source["blockedReason"];
  details?: string;
};

type OwnedField =
  | "status"
  | "blockedReason"
  | "blockedDetails"
  | "activeExtractionAttemptId"
  | "lastExtractionAttemptId"
  | "rawText"
  | "transcript"
  | "rawTextSha256"
  | "updatedAt"
  | "_id"
  | "_creationTime";

type Decision = {
  to: Exclude<Source["status"], "extracting">;
  /** The reason and details change together. Without one, the old block goes. */
  block?: SourceBlock | "keep";
  /** Other fields to write in the same version, which it receives. */
  alongside?: (version: number) => Partial<Omit<Source, OwnedField>>;
  /** Only the Admin status form may take a Source out of the archive. */
  asAdmin?: true;
  /** The live Source that keeps the Dedupe Key when a migration archives this one. */
  survivor?: { winnerId: Id<"sources">; winnerUpdatedAt: number };
};

/**
 * Records where a person or a rule decided a Source stands, and ends its
 * unfinished work: the Extraction hold is released and open failures settle.
 * One Source settles in this transaction. Several settle in scheduled jobs,
 * because their attempts and failures together can exceed its read limit.
 */
export async function setDisposition(
  ctx: MutationCtx,
  source: Source | Source[],
  decision: Decision,
): Promise<void> {
  const sources = Array.isArray(source) ? source : [source];
  for (const one of sources) {
    await assertAllowed(ctx, one, decision);
    const version = advanceSourceVersion(one.updatedAt);
    const attemptId =
      one.activeExtractionAttemptId ?? one.lastExtractionAttemptId;
    await ctx.db.patch("sources", one._id, {
      ...decision.alongside?.(version),
      status: decision.to,
      ...(decision.block === "keep"
        ? {}
        : {
            blockedReason: decision.block?.reason,
            blockedDetails: decision.block?.details,
          }),
      activeExtractionAttemptId: undefined,
      lastExtractionAttemptId: attemptId,
      updatedAt: version,
    });
    await settleEndedWork(ctx, one, decision, {
      attemptId,
      capturedAt: version,
      later: sources.length > 1,
    });
  }
}

async function assertAllowed(
  ctx: MutationCtx,
  source: Source,
  { to, asAdmin }: Decision,
) {
  if (source.status === "archived" && to !== "archived" && !asAdmin)
    throw new ConvexError({
      code: "CONFLICT",
      message: "Source is archived; discard this change.",
    });
  if (
    to === "extracted" &&
    !(await currentExtractions(ctx.db, source._id).first())
  )
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "This Source has no current Extraction.",
    });
}

async function settleEndedWork(
  ctx: MutationCtx,
  source: Source,
  { to, survivor }: Decision,
  ended: {
    attemptId?: Id<"extractionAttempts">;
    capturedAt: number;
    later: boolean;
  },
) {
  const { attemptId, capturedAt } = ended;
  const { dedupeKey } = source;
  const jobs = internal.operationFailures;
  if (survivor) {
    await ctx.scheduler.runAfter(0, jobs.settleArchivedSource, {
      ...survivor,
      sourceId: source._id,
      attemptId,
      dedupeKeys: [
        ...new Set([dedupeKey, computeCanonicalDedupeKey(source) ?? dedupeKey]),
      ],
      capturedAt,
    });
  } else if (ended.later) {
    if (attemptId)
      await ctx.scheduler.runAfter(0, jobs.settleExtractionChain, {
        attemptId,
      });
    if (to === "archived")
      await ctx.scheduler.runAfter(0, jobs.settleCaptured, {
        dedupeKey,
        capturedAt,
      });
  } else {
    await settleExtractionFailures(ctx, attemptId);
    if (to === "archived")
      await settleCaptureFailures(ctx, { dedupeKey, capturedAt });
  }
}
