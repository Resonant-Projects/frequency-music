import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { advanceDisposition } from "./sourceDisposition";
import { insertSourceWithText } from "./sourceTextStore";

export type ExternalUpsertArgs = {
  dedupeKey: string;
  type: "notion" | "rss" | "url" | "youtube" | "pdf" | "podcast";
  title?: string;
  canonicalUrl?: string;
  publishedAt?: number;
  notionPageId?: string;
  rssGuid?: string;
  feedUrl?: string;
  youtubeVideoId?: string;
  rawText?: string;
  transcript?: string;
  tags?: string[];
  topics?: string[];
  metadata?: unknown;
  createdBy?: Id<"users"> | "system";
};

export type ExternalUpsertResult = {
  id: Id<"sources">;
  created: boolean;
  contentChanged: boolean;
};

/**
 * Unversioned intake shared by HTTP, RSS, manual and Source Scout deliveries.
 * Blank text means the caller supplied no body, so it never erases one.
 */
export async function upsertExternalSource(
  ctx: MutationCtx,
  args: ExternalUpsertArgs,
): Promise<ExternalUpsertResult> {
  const now = Date.now();

  const existing = await ctx.db
    .query("sources")
    .withIndex("by_dedupeKey", (q) => q.eq("dedupeKey", args.dedupeKey))
    .first();

  // Unversioned intake cannot undo a human recovery or an archive, including
  // by replacing metadata that carries the recovery's ownership/provenance.
  if (
    existing &&
    (existing.status === "archived" ||
      existing.metadata?.sourceRecovery?.providedAt !== undefined ||
      existing.metadata?.sourceRecovery?.accessChangedAt !== undefined)
  )
    return { id: existing._id, created: false, contentChanged: false };

  if (!existing) {
    const { id, plan } = await insertSourceWithText(ctx, {
      ...args,
      visibility: "private",
      createdBy: args.createdBy ?? "system",
      createdAt: now,
      updatedAt: now,
    });
    return { id, created: true, contentChanged: plan.hasText };
  }

  const {
    createdBy: _createdBy,
    type: _type,
    rawText,
    transcript,
    ...supplied
  } = args;
  const defined = Object.fromEntries(
    Object.entries(supplied).filter(([, value]) => value !== undefined),
  ) as Partial<typeof supplied>;
  const contentChanged = await advanceDisposition(ctx, existing, {
    to: "text_ready",
    text: { rawText, transcript },
    alongside: () => defined,
  });
  return { id: existing._id, created: false, contentChanged };
}
