// Operator clean-up for failures that a decision about their Source left open.
// Decisions made through sourceDisposition.ts settle their own.
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { type MutationCtx, mutation } from "./_generated/server";
import { requireAuth } from "./auth";
import { settleExtractionFailures } from "./operationFailures";
import { sourceStatusValidator } from "./schema";
import { openFailureStatusValidator } from "./shared/operationRecovery";
import { setDisposition } from "./sourceDisposition";

type Source = Doc<"sources">;
type Failure = Doc<"operationFailures">;

const ENDS_EXTRACTION = [
  "archived",
  "triaged",
  "promoted_followers",
  "promoted_public",
] as const satisfies readonly Source["status"][];
type EndsExtraction = (typeof ENDS_EXTRACTION)[number];

const endsExtraction = (status: Source["status"]): status is EndsExtraction =>
  (ENDS_EXTRACTION as readonly string[]).includes(status);

async function sourceOf(
  ctx: MutationCtx,
  { target, captureDedupeKey }: Failure,
) {
  if (target.kind === "extraction") {
    const attempt = await ctx.db.get("extractionAttempts", target.attemptId);
    return attempt && (await ctx.db.get("sources", attempt.sourceId));
  }
  if (target.kind !== "capture" || !captureDedupeKey) return null;
  // Recovery judges a capture complete by this same first row.
  return await ctx.db
    .query("sources")
    .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", captureDedupeKey))
    .first();
}

/**
 * Reads one open failure per call, because its attempt and its Source can each
 * be a large document. Settles it only with `apply`.
 */
export const settle = mutation({
  args: {
    status: openFailureStatusValidator,
    cursor: v.union(v.string(), v.null()),
    apply: v.boolean(),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.object({
    failure: v.union(
      v.null(),
      v.object({
        id: v.id("operationFailures"),
        kind: v.string(),
        sourceStatus: v.union(sourceStatusValidator, v.null()),
        stranded: v.boolean(),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const { page, isDone, continueCursor } = await ctx.db
      .query("operationFailures")
      .withIndex("by_status_due", (q) => q.eq("status", args.status))
      .paginate({ numItems: 1, cursor: args.cursor });
    const failure = page[0];
    if (!failure) return { failure: null, isDone, continueCursor };

    const { target } = failure;
    const source = await sourceOf(ctx, failure);
    const decided =
      source &&
      endsExtraction(source.status) &&
      (target.kind === "extraction" || source.status === "archived")
        ? source.status
        : null;
    if (args.apply && source && decided) {
      await setDisposition(ctx, source, {
        to: decided,
        block: decided === "archived" ? "keep" : undefined,
      });
      // Failures from before attempts recorded the one they displaced are not
      // reachable from the Source's hold.
      if (target.kind === "extraction")
        await settleExtractionFailures(ctx, target.attemptId);
    }
    return {
      failure: {
        id: failure._id,
        kind: target.kind,
        sourceStatus: source?.status ?? null,
        stranded: decided !== null,
      },
      isDone,
      continueCursor,
    };
  },
});
