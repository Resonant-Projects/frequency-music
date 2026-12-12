import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { resolveWorkbenchScope } from "./atlasConceptDetail";

export async function sourceMentionNames(ctx: QueryCtx, id: Id<"sources">) {
  const edges = await ctx.db
    .query("edges")
    .withIndex("by_source_concept_projection", (q) =>
      q
        .eq("fromType", "source")
        .eq("fromId", id)
        .eq("toType", "concept")
        .eq("relationship", "mentions"),
    )
    .take(32);
  return edges.map((edge) => edge.toId);
}

export async function sourceMentionRelations(ctx: QueryCtx, itemId: string) {
  const id = ctx.db.normalizeId("sources", itemId);
  const source = id && (await ctx.db.get("sources", id));
  if (
    !source ||
    (source.visibility !== "public" &&
      (await resolveWorkbenchScope(ctx)) !== "workbench")
  )
    return [];
  const names = await sourceMentionNames(ctx, source._id);
  const concepts = await Promise.all(
    [...new Set(names)].map((name) =>
      ctx.db
        .query("concepts")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first(),
    ),
  );
  return concepts.flatMap((concept) =>
    concept
      ? [
          {
            id: concept._id,
            type: "concept",
            title: concept.displayName,
            conceptName: concept.name,
            relationship: "mentions",
          },
        ]
      : [],
  );
}
