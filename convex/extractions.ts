import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  type DatabaseReader,
  internalMutation,
  type MutationCtx,
  mutation,
  query,
} from "./_generated/server";
import { requireAuth } from "./auth";
import { syncClaimRows } from "./claimRows";
import { internal } from "./_generated/api";
import { recordEditCapture } from "./editCaptures";
import { compositionParameterValidator } from "./schema";
import { claimValidator } from "./shared/claims";
import { extractionReturnValidator } from "./validators";

/** A Source's current Extractions, newest first. Historical snapshots are never current evidence. */
export function currentExtractions(
  db: Pick<DatabaseReader, "query">,
  sourceId: Id<"sources">,
) {
  async function* readings() {
    const streams = [false, undefined].map((historical) =>
      db
        .query("extractions")
        .withIndex("by_sourceId_historical_createdAt", (q) =>
          q.eq("sourceId", sourceId).eq("historical", historical),
        )
        .order("desc")
        [Symbol.asyncIterator](),
    );
    try {
      const heads = await Promise.all(streams.map((stream) => stream.next()));
      while (!heads[0]!.done || !heads[1]!.done) {
        const index = heads[0]!.done
          ? 1
          : heads[1]!.done
            ? 0
            : newestFirst(heads[0]!.value, heads[1]!.value) <= 0
              ? 0
              : 1;
        yield heads[index]!.value;
        heads[index] = await streams[index]!.next();
      }
    } finally {
      await Promise.all(
        streams.flatMap((stream) => (stream.return ? [stream.return()] : [])),
      );
    }
  }
  return {
    [Symbol.asyncIterator]: readings,
    first: async (recordRead?: (row: Doc<"extractions">) => void) =>
      (await newestCurrentExtraction(db, sourceId, recordRead)) ?? null,
    take: async (limit: number) => {
      const rows: Doc<"extractions">[] = [];
      if (limit <= 0) return rows;
      if (limit === 1) {
        const row = await newestCurrentExtraction(db, sourceId);
        return row ? [row] : rows;
      }
      for await (const row of readings()) {
        rows.push(row);
        if (rows.length >= limit) break;
      }
      return rows;
    },
  };
}

/** Derive one current reading per Source, including deployments with unmarked legacy history. */
export async function listCurrentExtractions(
  db: Pick<DatabaseReader, "query">,
  limit: number,
) {
  const rows: Doc<"extractions">[] = [];
  if (!Number.isFinite(limit)) return rows;
  limit = Math.min(Math.max(Math.floor(limit), 0), 120);
  if (limit === 0) return rows;
  // Merge both indexed streams by recency. Legacy duplicates consume scan
  // budget, not the caller's result limit. Byte accounting includes latest-row
  // lookups so large Claim payloads cannot exhaust Convex's read allowance.
  const streams = [false, undefined].map((historical) =>
    db
      .query("extractions")
      .withIndex("by_historical_createdAt", (q) =>
        q.eq("historical", historical),
      )
      .order("desc")
      [Symbol.asyncIterator](),
  );
  let readBytes = 0;
  const recordRead = (row: Doc<"extractions">) => {
    readBytes += new TextEncoder().encode(JSON.stringify(row)).byteLength;
  };
  const next = async (index: number) => {
    const result = await streams[index]!.next();
    if (!result.done) recordRead(result.value);
    return result;
  };
  const latestIds = new Map<Id<"sources">, Id<"extractions"> | undefined>();
  try {
    const heads = await Promise.all(streams.map((_, index) => next(index)));
    let scanned = 0;
    while (rows.length < limit && scanned < 1024 && readBytes < 4_000_000) {
      const index = heads[0]!.done
        ? 1
        : heads[1]!.done
          ? 0
          : newestFirst(heads[0]!.value, heads[1]!.value) <= 0
            ? 0
            : 1;
      const head = heads[index]!;
      if (head.done) break;
      const row = head.value;
      scanned++;
      if (!latestIds.has(row.sourceId))
        latestIds.set(
          row.sourceId,
          (await newestCurrentExtraction(db, row.sourceId, recordRead))?._id,
        );
      if (latestIds.get(row.sourceId) === row._id) rows.push(row);
      if (rows.length >= limit || scanned >= 1024 || readBytes >= 4_000_000)
        break;
      heads[index] = await next(index);
    }
  } finally {
    await Promise.all(
      streams.flatMap((stream) => (stream.return ? [stream.return()] : [])),
    );
  }
  return rows;
}

function newestFirst(a: Doc<"extractions">, b: Doc<"extractions">) {
  return b.createdAt - a.createdAt || b._creationTime - a._creationTime;
}

async function newestCurrentExtraction(
  db: Pick<DatabaseReader, "query">,
  sourceId: Id<"sources">,
  recordRead?: (row: Doc<"extractions">) => void,
) {
  const candidates = await Promise.all(
    [false, undefined].map((historical) =>
      db
        .query("extractions")
        .withIndex("by_sourceId_historical_createdAt", (q) =>
          q.eq("sourceId", sourceId).eq("historical", historical),
        )
        .order("desc")
        .first(),
    ),
  );
  for (const row of candidates) if (row) recordRead?.(row);
  return candidates
    .filter((row): row is Doc<"extractions"> => row !== null)
    .sort(newestFirst)[0];
}

/** Normalize legacy history in bounded batches without requiring a live operator migration. */
export async function retireClaimsBatch(
  ctx: MutationCtx,
  extractionId: Id<"extractions">,
) {
  const claims = await ctx.db
    .query("claims")
    .withIndex("by_extractionId_status", (q) =>
      q.eq("extractionId", extractionId).eq("status", "active"),
    )
    .take(3);
  for (const claim of claims)
    await ctx.db.patch(claim._id, { status: "superseded" });
  return !(await ctx.db
    .query("claims")
    .withIndex("by_extractionId_status", (q) =>
      q.eq("extractionId", extractionId).eq("status", "active"),
    )
    .first());
}

export const normalizeLegacyHistory = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("extractions")
      .withIndex("by_historical_createdAt", (q) =>
        q.eq("historical", undefined),
      )
      .take(1);
    for (const row of rows) {
      const survivor = await newestCurrentExtraction(ctx.db, row.sourceId);
      const current = survivor?._id === row._id;
      if (!current) {
        // Keep this legacy row eligible until every obsolete Claim is retired.
        if (!(await retireClaimsBatch(ctx, row._id))) continue;
      }
      await ctx.db.patch(row._id, { historical: !current });
      if (survivor)
        await ctx.scheduler.runAfter(
          0,
          internal.graph.reconcileExtractionConcepts,
          {
            extractionId: survivor._id,
          },
        );
    }
    if (rows.length)
      await ctx.scheduler.runAfter(
        0,
        internal.extractions.normalizeLegacyHistory,
        {},
      );
    return null;
  },
});

// ============================================================================
// EDIT CAPTURE - pure helpers (unit-testable without a DB harness)
// ============================================================================
// Extractions have no `origin` field: every row is produced by the AI
// extraction pipeline (convex/extractInternal.ts is the only inserter), so
// unlike hypotheses there is no human-authored row to exclude. The only gate
// is "did the human-editable content actually change".

export interface ExtractionEditableContent {
  summary: string;
  claims: Doc<"extractions">["claims"];
  compositionParameters: Doc<"extractions">["compositionParameters"];
  topics: string[];
  openQuestions: string[];
  confidence: number;
}

export type ExtractionEditableUpdates = Partial<ExtractionEditableContent>;

export function selectExtractionContent(
  row: ExtractionEditableContent,
): ExtractionEditableContent {
  return {
    summary: row.summary,
    claims: row.claims,
    compositionParameters: row.compositionParameters,
    topics: row.topics,
    openQuestions: row.openQuestions,
    confidence: row.confidence,
  };
}

export function mergeExtractionContent(
  existing: ExtractionEditableContent,
  updates: ExtractionEditableUpdates,
): ExtractionEditableContent {
  return {
    summary: updates.summary ?? existing.summary,
    claims: updates.claims ?? existing.claims,
    compositionParameters:
      updates.compositionParameters ?? existing.compositionParameters,
    topics: updates.topics ?? existing.topics,
    openQuestions: updates.openQuestions ?? existing.openQuestions,
    confidence: updates.confidence ?? existing.confidence,
  };
}

export function extractionContentChanged(
  generated: ExtractionEditableContent,
  edited: ExtractionEditableContent,
): boolean {
  return JSON.stringify(generated) !== JSON.stringify(edited);
}

export interface ExtractionEditCapture {
  promptVersion: string;
  model: string;
  generated: ExtractionEditableContent;
  edited: ExtractionEditableContent;
}

/**
 * Decide whether an extraction edit is capture-worthy and build the
 * (generated, edited) payload. Returns null when nothing actually changed.
 */
export function computeExtractionEditCapture(
  extraction: ExtractionEditableContent & {
    promptVersion: string;
    model: string;
  },
  updates: ExtractionEditableUpdates,
): ExtractionEditCapture | null {
  const generated = selectExtractionContent(extraction);
  const edited = mergeExtractionContent(generated, updates);
  if (!extractionContentChanged(generated, edited)) return null;
  return {
    promptVersion: extraction.promptVersion,
    model: extraction.model,
    generated,
    edited,
  };
}

/**
 * Get a single extraction by ID
 */
export const get = query({
  args: { id: v.id("extractions") },
  returns: v.union(extractionReturnValidator, v.null()),
  handler: async (ctx, args) => {
    return await ctx.db.get("extractions", args.id);
  },
});

/**
 * Get extraction by input hash (for deduplication)
 */
export const getByInputHash = query({
  args: { inputHash: v.string() },
  returns: v.union(extractionReturnValidator, v.null()),
  handler: async (ctx, args) => {
    return await ctx.db
      .query("extractions")
      .withIndex("by_inputHash", (q) => q.eq("inputHash", args.inputHash))
      .first();
  },
});

/**
 * Get current extractions for a source, with an explicit history option.
 */
export const getBySourceId = query({
  args: {
    sourceId: v.id("sources"),
    includeHistorical: v.optional(v.boolean()),
  },
  returns: v.array(extractionReturnValidator),
  handler: async (ctx, args) => {
    return args.includeHistorical
      ? await ctx.db
          .query("extractions")
          .withIndex("by_sourceId_createdAt", (q) =>
            q.eq("sourceId", args.sourceId),
          )
          .order("desc")
          .collect()
      : await currentExtractions(ctx.db, args.sourceId).take(1);
  },
});

/**
 * List recent extractions
 */
export const listRecent = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(extractionReturnValidator),
  handler: async (ctx, args) => {
    const limit = args.limit ?? 20;
    return await listCurrentExtractions(ctx.db, limit);
  },
});

// ============================================================================
// MUTATIONS
// ============================================================================

/**
 * Edit the human-editable content of an extraction (summary, claims,
 * composition parameters, topics, open questions, confidence). Status
 * bookkeeping lives on the source row, not here.
 *
 * Every extraction is AI-generated (there is no human-authored path), so a
 * capture row is written whenever the edited content actually differs from
 * what was stored, preserving the (generated, edited) pair as eval data.
 */
export const editExtraction = mutation({
  args: {
    id: v.id("extractions"),
    summary: v.optional(v.string()),
    claims: v.optional(v.array(claimValidator)),
    compositionParameters: v.optional(v.array(compositionParameterValidator)),
    topics: v.optional(v.array(v.string())),
    openQuestions: v.optional(v.array(v.string())),
    confidence: v.optional(v.number()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const { id, devBypassSecret: _devBypassSecret, ...updates } = args;

    const extraction = await ctx.db.get("extractions", id);
    if (!extraction) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Extraction not found",
      });
    }

    const capture = computeExtractionEditCapture(extraction, updates);
    if (capture) {
      await recordEditCapture(ctx, {
        entityType: "extraction",
        entityId: id,
        promptVersion: capture.promptVersion,
        model: capture.model,
        generated: capture.generated,
        edited: capture.edited,
      });
    }

    await ctx.db.patch("extractions", id, updates);
    if (updates.claims !== undefined) {
      const current = await currentExtractions(
        ctx.db,
        extraction.sourceId,
      ).first();
      // Rows of an older Extraction stay superseded.
      if (current?._id === id) {
        const claimIds = await syncClaimRows(ctx, extraction, updates.claims);
        if (claimIds.length > 0)
          await ctx.scheduler.runAfter(0, internal.embeddings.embedClaims, {
            claimIds,
          });
      }
    }
    if (updates.topics !== undefined) {
      await ctx.scheduler.runAfter(
        0,
        internal.graph.reconcileExtractionConcepts,
        { extractionId: id },
      );
      await ctx.scheduler.runAfter(0, internal.graph.linkExtraction, {
        extractionId: id,
      });
    }
    return null;
  },
});

/**
 * Backfill first-class claim rows from the denormalized extraction payloads.
 * Dry-run by default at the driver layer; apply:false never writes.
 */
export const backfillClaims = mutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    batchSize: v.optional(v.number()),
    apply: v.boolean(),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.object({
    processed: v.number(),
    claimsInserted: v.number(),
    skippedExisting: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const batchSize = Math.min(Math.max(args.batchSize ?? 10, 1), 50);
    const page = await ctx.db
      .query("extractions")
      .paginate({ numItems: batchSize, cursor: args.cursor });
    let claimsInserted = 0;
    let skippedExisting = 0;

    for (const extraction of page.page) {
      const existingClaim = await ctx.db
        .query("claims")
        .withIndex("by_extractionId_ordinal", (q) =>
          q.eq("extractionId", extraction._id),
        )
        .first();
      if (existingClaim) {
        skippedExisting++;
        continue;
      }

      const newestExtraction = await currentExtractions(
        ctx.db,
        extraction.sourceId,
      ).first();
      const status =
        newestExtraction?._id === extraction._id ? "active" : "superseded";
      claimsInserted += extraction.claims.length;

      if (!args.apply) continue;
      for (const [ordinal, claim] of extraction.claims.entries()) {
        await ctx.db.insert("claims", {
          extractionId: extraction._id,
          sourceId: extraction.sourceId,
          ordinal,
          ...claim,
          status,
          createdBy: extraction.createdBy,
          createdAt: extraction.createdAt,
        });
      }
    }

    return {
      processed: page.page.length,
      claimsInserted,
      skippedExisting,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Starts the concept-link backfill (graph.buildGraphFromExtractions), which
 * pages through every Extraction on its own. Idempotent; operator service
 * identity only, run through `vp run graph:backfill`. Lives here, not in the
 * "use node" extract module, because Node-runtime modules hold only actions.
 */
export const startConceptBackfill = mutation({
  args: { devBypassSecret: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await requireAuth(ctx, args);
    if (!identity.isBypass) {
      throw new Error(
        "The concept backfill requires the operator bypass secret",
      );
    }
    await ctx.scheduler.runAfter(
      0,
      internal.graph.buildGraphFromExtractions,
      {},
    );
    return null;
  },
});
