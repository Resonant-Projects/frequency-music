import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation } from "./_generated/server";
import { insertQueuedRun } from "./agentRuns";
import { requireAuth } from "./auth";
import { readSetting, writeSetting } from "./settings";
import { advanceSourceVersion } from "./shared/sourceRecovery";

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
// Persisted settings key storing the resume cursor across weekly scans so a
// large prefix of exhausted or non-Scout ingested URLs cannot starve rows
// behind the 25-page per-tick scan cap.
export const SCOUT_RECAPTURE_CURSOR_KEY = "scoutRecaptureBacklogCursor";
const REARM_REASON_MAX_CHARS = 500;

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

export function isScoutRecaptureRun(run: {
  graphName: string;
  input?: unknown;
}): boolean {
  if (run.graphName !== "source-scout") return false;
  const input: unknown = run.input;
  return Boolean(
    input &&
      typeof input === "object" &&
      "mode" in input &&
      input.mode === "recapture",
  );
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

export function latestScoutResetAt(
  scoutedBy: Record<string, unknown> | undefined,
): number | undefined {
  if (!scoutedBy) return undefined;
  const timestamps = [scoutedBy.resetAt, scoutedBy.rearmedAt].filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value),
  );
  return timestamps.length > 0 ? Math.max(...timestamps) : undefined;
}

/**
 * Determine whether a recapture write targets a stale snapshot of the Source.
 * When expectedUpdatedAt is supplied, its match is authoritative so a worker
 * that read the Source after an operator re-arm/reset is not rejected just
 * because the run started earlier. Legacy submissions without expectedUpdatedAt
 * fall back to comparing resetAt/rearmedAt against the run start time.
 */
export function isStaleScoutRecaptureSnapshot(
  source: Doc<"sources">,
  agentRun: { startedAt?: number; createdAt: number },
  expectedUpdatedAt: number | undefined,
): boolean {
  if (expectedUpdatedAt !== undefined) {
    return expectedUpdatedAt !== source.updatedAt;
  }
  const resetAt = latestScoutResetAt(readScoutedBy(source));
  const runStartedAt = agentRun.startedAt ?? agentRun.createdAt;
  return resetAt !== undefined && resetAt > runStartedAt;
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
 * Operator repair for a never-captured URL-only Scout Source whose recapture
 * attempts were exhausted or are on cooldown (for example after a temporary
 * crawler or OpenAlex outage). Clears recapture attempt bounds without
 * weakening resetScoutCapture's guards on already-captured or extracted rows.
 */
export const rearmScoutRecapture = mutation({
  args: {
    id: v.id("sources"),
    reason: v.string(),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.object({ rearmed: v.boolean() }),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const source = await ctx.db.get("sources", args.id);
    if (!source) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Source not found" });
    }
    const scoutedBy = readScoutedBy(source);
    if (!awaitsScoutCapture(source) || !source.canonicalUrl || !scoutedBy) {
      throw new ConvexError({
        code: "INVALID_STATE",
        message:
          "Only a URL-only Source Scout Source awaiting recapture can be re-armed",
      });
    }
    const hasAttemptHistory =
      scoutCaptureAttempts(scoutedBy) > 0 ||
      scoutedBy.lastCaptureAttemptAt !== undefined ||
      scoutedBy.lastCaptureAttemptRunId !== undefined;
    if (!hasAttemptHistory) {
      return { rearmed: false };
    }
    const now = Date.now();
    const reason = args.reason.trim().slice(0, REARM_REASON_MAX_CHARS);
    const {
      lastCaptureAttemptAt: _lastAttemptAt,
      lastCaptureAttemptRunId: _lastAttemptRunId,
      captureAttempts: _captureAttempts,
      ...scoutProvenance
    } = scoutedBy;
    const metadata: Record<string, unknown> =
      source.metadata && typeof source.metadata === "object"
        ? (source.metadata as Record<string, unknown>)
        : {};
    await ctx.db.patch("sources", source._id, {
      metadata: {
        ...metadata,
        scoutedBy: {
          ...scoutProvenance,
          rearmedAt: now,
          ...(reason ? { rearmReason: reason } : {}),
        },
      },
      updatedAt: advanceSourceVersion(source.updatedAt, now),
    });
    return { rearmed: true };
  },
});

/**
 * Cron entry point: queue a source-scout recapture run when at least one
 * eligible URL-only Scout Source awaits capture and no source-scout run is
 * already queued or running. Persists scan progress in settings when the
 * 25-page per-tick cap is reached and hands the matching page cursor to the
 * worker so ineligible prefixes cannot starve later Sources.
 */
export const enqueueIfNeeded = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pagesScanned: v.optional(v.number()),
    wrapped: v.optional(v.boolean()),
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

    let cursor: string | null;
    if (args.cursor !== undefined) {
      cursor = args.cursor;
    } else {
      const saved = await readSetting(ctx, SCOUT_RECAPTURE_CURSOR_KEY);
      cursor = saved ? saved : null;
    }

    const now = Date.now();
    const page = await ctx.db
      .query("sources")
      .withIndex("by_status_type_updatedAt", (q) =>
        q.eq("status", "ingested").eq("type", "url"),
      )
      .order("asc")
      .paginate({
        cursor,
        numItems: SCOUT_BACKLOG_PAGE_SIZE,
        maximumBytesRead: 4_000_000,
      });
    if (page.page.some((source) => isEligibleForScoutRecapture(source, now))) {
      await writeSetting(ctx, SCOUT_RECAPTURE_CURSOR_KEY, cursor ?? "", now);
      await insertQueuedRun(ctx, {
        graphName: "source-scout",
        input: {
          mode: "recapture",
          ...(cursor ? { backlogCursor: cursor } : {}),
        },
      });
      return null;
    }

    const nextPagesScanned = pagesScanned + 1;
    if (!page.isDone) {
      if (nextPagesScanned < MAX_RECAPTURE_SCAN_PAGES) {
        await ctx.scheduler.runAfter(
          0,
          internal.scoutRecapture.enqueueIfNeeded,
          {
            cursor: page.continueCursor,
            pagesScanned: nextPagesScanned,
            ...(args.wrapped ? { wrapped: true } : {}),
          },
        );
      } else {
        await writeSetting(
          ctx,
          SCOUT_RECAPTURE_CURSOR_KEY,
          page.continueCursor,
          now,
        );
      }
      return null;
    }

    // Reached the end of the index with no eligible rows on this page.
    await writeSetting(ctx, SCOUT_RECAPTURE_CURSOR_KEY, "", now);
    if (
      cursor !== null &&
      !args.wrapped &&
      nextPagesScanned < MAX_RECAPTURE_SCAN_PAGES
    ) {
      await ctx.scheduler.runAfter(0, internal.scoutRecapture.enqueueIfNeeded, {
        cursor: null,
        pagesScanned: nextPagesScanned,
        wrapped: true,
      });
    }
    return null;
  },
});
