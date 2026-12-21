import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { insertQueuedRun } from "./agentRuns";

// Ingested URL Sources read per call; nearly all are Scout URL-only rows, so
// a recapture run's page budget reaches its candidates.
export const SCOUT_BACKLOG_PAGE_SIZE = 200;
// Matches agent/src/graphs/source-scout/config.ts MAX_BACKLOG_PAGES so
// scheduled enqueue never scans beyond what one recapture run will read.
export const MAX_RECAPTURE_SCAN_PAGES = 25;
// Failed recapture attempts before a URL-only Scout Source stops re-triggering
// scheduled recapture (initial discovery failure does not count; 3 weekly
// retries cover ~3 weeks of transient crawler or OpenAlex outages).
export const MAX_SCOUT_RECAPTURE_ATTEMPTS = 3;
// 6-day cooldown prevents back-to-back triggers from re-crawling a recently
// failed URL while staying below the 7-day weekly cron cadence so a Tuesday
// run finishing after 16:00 UTC is eligible again the following Tuesday.
export const SCOUT_RECAPTURE_COOLDOWN_MS = 6 * 24 * 60 * 60 * 1000;

function readScoutedBy(
  source: Doc<"sources">,
): Record<string, unknown> | undefined {
  const metadata: unknown = source.metadata;
  if (!metadata || typeof metadata !== "object") return undefined;
  if (!("scoutedBy" in metadata)) return undefined;
  const { scoutedBy } = metadata;
  return scoutedBy && typeof scoutedBy === "object"
    ? (scoutedBy as Record<string, unknown>)
    : undefined;
}

// A scout-created Source whose page capture failed. Only these rows may gain
// text on a later Scout run; every other duplicate stays a true no-op.
export function awaitsScoutCapture(source: Doc<"sources">): boolean {
  return (
    source.type === "url" &&
    source.status === "ingested" &&
    !source.rawText &&
    Boolean(readScoutedBy(source))
  );
}

export function scoutCaptureAttempts(
  scoutedBy: Record<string, unknown> | undefined,
): number {
  if (!scoutedBy) return 0;
  if (
    typeof scoutedBy.captureAttempts === "number" &&
    Number.isFinite(scoutedBy.captureAttempts) &&
    scoutedBy.captureAttempts >= 0
  ) {
    return Math.floor(scoutedBy.captureAttempts);
  }
  return typeof scoutedBy.lastCaptureAttemptAt === "number" ? 1 : 0;
}

/**
 * Shared eligibility predicate for listScoutCaptureBacklog and scheduled
 * recapture enqueue so permanently uncapturable or recently failed URLs neither
 * re-trigger recapture crons nor spend recapture crawl slots.
 */
export function isEligibleForScoutRecapture(
  source: Doc<"sources">,
  now: number,
): boolean {
  if (!awaitsScoutCapture(source) || !source.canonicalUrl) return false;
  const scoutedBy = readScoutedBy(source);
  if (!scoutedBy) return false;
  if (scoutCaptureAttempts(scoutedBy) >= MAX_SCOUT_RECAPTURE_ATTEMPTS) {
    return false;
  }
  const lastAttemptAt = scoutedBy.lastCaptureAttemptAt;
  if (
    typeof lastAttemptAt === "number" &&
    Number.isFinite(lastAttemptAt) &&
    now - lastAttemptAt < SCOUT_RECAPTURE_COOLDOWN_MS
  ) {
    return false;
  }
  return true;
}

/**
 * Cron entry point: queue a source-scout recapture run when at least one
 * eligible URL-only Scout Source awaits capture and no source-scout run is
 * already queued or running.
 */
export const enqueueIfNeeded = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pagesScanned: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    for (const status of ["queued", "running"] as const) {
      const active = await ctx.db
        .query("agentRuns")
        .withIndex("by_status_graphName_updatedAt", (q) =>
          q.eq("status", status).eq("graphName", "source-scout"),
        )
        .first();
      if (active) return null;
    }
    const pagesScanned = args.pagesScanned ?? 0;
    if (pagesScanned >= MAX_RECAPTURE_SCAN_PAGES) return null;

    const now = Date.now();
    const page = await ctx.db
      .query("sources")
      .withIndex("by_status_type_updatedAt", (q) =>
        q.eq("status", "ingested").eq("type", "url"),
      )
      .order("asc")
      .paginate({
        cursor: args.cursor ?? null,
        numItems: SCOUT_BACKLOG_PAGE_SIZE,
        maximumBytesRead: 4_000_000,
      });
    if (page.page.some((source) => isEligibleForScoutRecapture(source, now))) {
      await insertQueuedRun(ctx, {
        graphName: "source-scout",
        input: { mode: "recapture" },
      });
    } else if (!page.isDone && pagesScanned + 1 < MAX_RECAPTURE_SCAN_PAGES) {
      await ctx.scheduler.runAfter(0, internal.scoutRecapture.enqueueIfNeeded, {
        cursor: page.continueCursor,
        pagesScanned: pagesScanned + 1,
      });
    }
    return null;
  },
});
