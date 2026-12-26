import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  insertSourceWithText,
  patchSourceText,
  suppliesText,
} from "./sourceTextStore";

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

/** What an RSS delivery says its text is. A transport hint, never stored. */
export const RSS_TEXT_KINDS = ["summary", "full"] as const;
export type RssTextKind = (typeof RSS_TEXT_KINDS)[number];

export const isRssTextKind = (value: unknown): value is RssTextKind =>
  RSS_TEXT_KINDS.some((kind) => kind === value);

export type ExternalUpsertResult = {
  id: Id<"sources">;
  created: boolean;
  contentChanged: boolean;
};

/**
 * RSS sends an abstract or a readability body in the same field, so a delivery
 * that does not say its text is full never replaces an arXiv Source's text.
 * The stored type is no guide: a Source upgraded by URL keeps its first type.
 */
const keepsStoredText = (
  existing: Doc<"sources">,
  args: ExternalUpsertArgs,
  rssTextKind: RssTextKind | undefined,
): boolean =>
  args.type === "rss" &&
  args.dedupeKey.startsWith("arxiv:") &&
  rssTextKind !== "full" &&
  suppliesText(existing);

/**
 * Unversioned intake shared by HTTP, RSS, manual and Source Scout deliveries.
 * Blank text means the caller supplied no body, so it never erases one.
 */
export async function upsertExternalSource(
  ctx: MutationCtx,
  args: ExternalUpsertArgs,
  rssTextKind?: RssTextKind,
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
  } = keepsStoredText(existing, args, rssTextKind)
    ? { ...args, rawText: undefined, transcript: undefined }
    : args;
  const defined = Object.fromEntries(
    Object.entries(supplied).filter(([, value]) => value !== undefined),
  ) as Partial<typeof supplied>;
  let contentChanged = false;
  await patchSourceText(
    ctx,
    existing,
    { rawText, transcript },
    (plan) => {
      contentChanged =
        plan.suppliesBody && (plan.changed || existing.status === "ingested");
      return {
        ...defined,
        status: contentChanged ? "text_ready" : existing.status,
        blockedReason: contentChanged ? undefined : existing.blockedReason,
      };
    },
    now,
  );
  return { id: existing._id, created: false, contentChanged };
}
