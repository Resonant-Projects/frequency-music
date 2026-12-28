import { type Infer, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { DatabaseReader, QueryCtx } from "./_generated/server";
import { sourceMentionNames } from "./atlasMentionRelations";
import { canReadAtlasRecord, resolveWorkbenchScope } from "./atlasVisibility";
import { listCurrentExtractions } from "./extractions";
import { readerQuery } from "./readerQuery";

const researchTitlesValidator = v.object({
  sources: v.array(
    v.object({
      _id: v.id("sources"),
      title: v.optional(v.string()),
      status: v.string(),
      topics: v.optional(v.array(v.string())),
    }),
  ),
  extractions: v.array(
    v.object({
      _id: v.id("extractions"),
      sourceId: v.id("sources"),
      topics: v.array(v.string()),
    }),
  ),
  hypotheses: v.array(
    v.object({
      _id: v.id("hypotheses"),
      title: v.string(),
      status: v.string(),
      concepts: v.optional(v.array(v.string())),
    }),
  ),
  recipes: v.array(
    v.object({
      _id: v.id("recipes"),
      title: v.string(),
      status: v.string(),
    }),
  ),
});
const compositionTitlesValidator = v.array(
  v.object({ _id: v.id("compositions"), title: v.string() }),
);

/** The same recent records as the atlas, without their linked concept names. */
export async function readResearchTitles(
  db: Pick<DatabaseReader, "query">,
): Promise<Infer<typeof researchTitlesValidator>> {
  const [sources, extractions, hypotheses, recipes] = await Promise.all([
    db.query("sources").order("desc").take(200),
    listCurrentExtractions(db, 100),
    db.query("hypotheses").order("desc").take(100),
    db.query("recipes").order("desc").take(100),
  ]);
  return {
    sources: sources.map(({ _id, title, status, topics }) => ({
      _id,
      title,
      status,
      topics,
    })),
    extractions: extractions.map(({ _id, sourceId, topics }) => ({
      _id,
      sourceId,
      topics,
    })),
    hypotheses: hypotheses.map(({ _id, title, status, concepts }) => ({
      _id,
      title,
      status,
      concepts,
    })),
    recipes: recipes.map(({ _id, title, status }) => ({ _id, title, status })),
  };
}

export async function readCompositionTitles(
  db: Pick<DatabaseReader, "query">,
): Promise<Infer<typeof compositionTitlesValidator>> {
  const compositions = await db.query("compositions").order("desc").take(100);
  return compositions.map(({ _id, title }) => ({ _id, title }));
}

/** Null for a Source that is missing or outside the caller's atlas scope. */
export async function readSourcePlacement(
  ctx: QueryCtx,
  id: Id<"sources">,
): Promise<string[] | null> {
  const source = await ctx.db.get("sources", id);
  if (!source || !canReadAtlasRecord(await resolveWorkbenchScope(ctx), source))
    return null;
  return await sourceMentionNames(ctx, source._id);
}

export const research = readerQuery({
  args: {},
  returns: researchTitlesValidator,
  handler: async (ctx) => await readResearchTitles(ctx.db),
});

export const compositions = readerQuery({
  args: {},
  returns: compositionTitlesValidator,
  handler: async (ctx) => await readCompositionTitles(ctx.db),
});

/**
 * One Source's linked concept names, for placing it in a domain once a reader
 * opens it. The names never decide whether its mentions may be shown.
 */
export const sourcePlacement = readerQuery({
  args: { id: v.id("sources") },
  returns: v.union(v.null(), v.array(v.string())),
  handler: async (ctx, args) => await readSourcePlacement(ctx, args.id),
});
