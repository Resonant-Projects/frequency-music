import type { Doc } from "./_generated/dataModel";
import type { DatabaseReader } from "./_generated/server";

const RECENT_ROW_LIMIT = 20;

type BriefRows = {
  hypotheses: Doc<"hypotheses">[];
  recipes: Doc<"recipes">[];
};

function mergeById<Row extends { _id: string }>(first: Row[], more: Row[]) {
  const ids = new Set(first.map((row) => row._id));
  return [...first, ...more.filter((row) => !ids.has(row._id))];
}

/**
 * Recommendations stay on active work, but a Weekly Turn also reports what was
 * written in its window, whatever its status or Campaign.
 */
export async function withRecentRows<Context extends BriefRows>(
  db: Pick<DatabaseReader, "query">,
  context: Context,
  createdAfter?: number,
): Promise<Context> {
  if (createdAfter === undefined) return context;
  const [hypotheses, recipes] = await Promise.all([
    db
      .query("hypotheses")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", createdAfter))
      .order("desc")
      .take(RECENT_ROW_LIMIT),
    db
      .query("recipes")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", createdAfter))
      .order("desc")
      .take(RECENT_ROW_LIMIT),
  ]);
  return {
    ...context,
    hypotheses: mergeById(context.hypotheses, hypotheses),
    recipes: mergeById(context.recipes, recipes),
  };
}
