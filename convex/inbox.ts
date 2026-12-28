import { v } from "convex/values";
import { mergedStream, stream } from "convex-helpers/server/stream";
import { currentExtractions } from "./extractions";
import type { Doc } from "./_generated/dataModel";
import type { DatabaseReader } from "./_generated/server";
import { readStat } from "./dashboard";
import { readerQuery } from "./readerQuery";
import { readsPdfText } from "./shared/pdfCapture";
import schema from "./schema";
import { isMissingTextBlock, SOURCE_BLOCKED_REASONS } from "./shared/statuses";
import { publicSource, sourceReturnValidator } from "./validators";

// Statuses in one group have the same priority.
const STATUS_PRIORITY = [
  ["ingested"],
  ["text_ready"],
  ["extracted", "review_needed"],
] as const;

/** Private Sources in the order of docs/inbox-logic.md, at most `limit`. */
async function selectInboxSources(db: DatabaseReader, limit: number) {
  const selected: Doc<"sources">[] = [];
  for (const reasons of [SOURCE_BLOCKED_REASONS, [undefined]]) {
    for (const statuses of STATUS_PRIORITY) {
      if (selected.length >= limit) return selected;
      const oldestFirst = mergedStream(
        statuses.flatMap((status) =>
          reasons.map((blockedReason) =>
            stream(db, schema)
              .query("sources")
              .withIndex("by_visibility_status_blockedReason_updatedAt", (q) =>
                q
                  .eq("visibility", "private")
                  .eq("status", status)
                  .eq("blockedReason", blockedReason),
              ),
          ),
        ),
        ["updatedAt"],
      );
      selected.push(...(await oldestFirst.take(limit - selected.length)));
    }
  }
  return selected;
}

function nextActionForSource(source: {
  status: string;
  type: string;
  blockedReason?: string;
  pdfStorageId?: string;
  canonicalUrl?: string;
  metadata?: { pdfCapture?: unknown };
}) {
  if (isMissingTextBlock(source.blockedReason)) {
    return "Paste excerpt or mark as blocked";
  }
  if (source.blockedReason === "ai_error") {
    return "Retry extraction";
  }

  if (source.status === "ingested") {
    if (readsPdfText(source) && (source.pdfStorageId || source.canonicalUrl))
      return "Extracting PDF text";
    if (source.type === "url" || source.type === "rss") return "Fetch text";
    if (source.type === "youtube") return "Fetch transcript";
    return "Add missing content";
  }

  if (source.status === "text_ready") return "Run extraction";
  return "Review extraction";
}

export const list = readerQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      ...sourceReturnValidator.fields,
      nextAction: v.string(),
      extractionPreview: v.union(
        v.object({
          id: v.id("extractions"),
          summary: v.string(),
          claims: v.number(),
          parameters: v.number(),
          confidence: v.number(),
          claimPreviews: v.array(
            v.object({
              text: v.string(),
              truthConfidence: v.optional(
                v.union(
                  v.literal("low"),
                  v.literal("medium"),
                  v.literal("high"),
                ),
              ),
              interestLevel: v.optional(
                v.union(
                  v.literal("low"),
                  v.literal("medium"),
                  v.literal("high"),
                ),
              ),
            }),
          ),
        }),
        v.null(),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    // A stream's `take` stops only at a whole number.
    const limit = Math.floor(ctx.readLimit(args.limit ?? 30)) || 0;
    const selected = await selectInboxSources(ctx.db, limit);

    return await Promise.all(
      selected.map(async (source) => {
        const latestExtraction = await currentExtractions(
          ctx.db,
          source._id,
        ).first();

        return {
          ...publicSource(source),
          nextAction: nextActionForSource(source),
          extractionPreview: latestExtraction
            ? {
                id: latestExtraction._id,
                summary: latestExtraction.summary,
                claims: latestExtraction.claims.length,
                parameters: latestExtraction.compositionParameters.length,
                confidence: latestExtraction.confidence,
                claimPreviews: latestExtraction.claims
                  .slice(0, 3)
                  .map((claim) => ({
                    text: claim.text,
                    truthConfidence: claim.truthConfidence,
                    interestLevel: claim.interestLevel,
                  })),
              }
            : null,
        };
      }),
    );
  },
});

export const counts = readerQuery({
  args: {},
  returns: v.object({
    ingested: v.number(),
    textReady: v.number(),
    reviewNeeded: v.number(),
    blocked: v.number(),
  }),
  handler: async (ctx) => {
    const [ingested, textReady, reviewNeeded, blocked] = await Promise.all([
      readStat(ctx.db, "inbox.ingested"),
      readStat(ctx.db, "inbox.textReady"),
      readStat(ctx.db, "inbox.reviewNeeded"),
      readStat(ctx.db, "inbox.blocked"),
    ]);

    return {
      ingested,
      textReady,
      reviewNeeded,
      blocked,
    };
  },
});
