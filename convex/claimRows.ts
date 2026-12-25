import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/**
 * Bring an Extraction's active claim rows in line with its edited claims. A
 * claim whose text is unchanged keeps its row, so evidence citing it stays
 * valid. Changed or removed text supersedes the old row and never rewrites it.
 * Returns the inserted rows, which still need embeddings.
 */
export async function syncClaimRows(
  ctx: Pick<MutationCtx, "db">,
  extraction: Doc<"extractions">,
  claims: Doc<"extractions">["claims"],
): Promise<Id<"claims">[]> {
  const active = await ctx.db
    .query("claims")
    .withIndex("by_extractionId_status", (q) =>
      q.eq("extractionId", extraction._id).eq("status", "active"),
    )
    .collect();
  const unmatched = [...active];
  const inserted: Id<"claims">[] = [];
  const replacementAt = new Map<number, Id<"claims">>();
  const added: number[] = [];
  for (const [ordinal, claim] of claims.entries()) {
    const index = unmatched.findIndex((row) => row.text === claim.text);
    if (index === -1) {
      added.push(ordinal);
      continue;
    }
    const [row] = unmatched.splice(index, 1);
    await ctx.db.patch(row!._id, {
      ordinal,
      evidenceLevel: claim.evidenceLevel,
      truthConfidence: claim.truthConfidence,
      interestLevel: claim.interestLevel,
      citations: claim.citations,
    });
  }
  for (const ordinal of added) {
    const id = await ctx.db.insert("claims", {
      extractionId: extraction._id,
      sourceId: extraction.sourceId,
      ordinal,
      ...claims[ordinal]!,
      status: "active",
      createdBy: extraction.createdBy,
      createdAt: Date.now(),
    });
    inserted.push(id);
    replacementAt.set(ordinal, id);
  }
  // One new row per superseded row pairs them in order, so a claim corrected
  // while it moved keeps its link. Otherwise only a shared position tells.
  const oneToOne = unmatched.length === inserted.length;
  unmatched.sort((a, b) => a.ordinal - b.ordinal);
  for (const [index, row] of unmatched.entries())
    await ctx.db.patch(row._id, {
      status: "superseded",
      supersededBy: oneToOne ? inserted[index] : replacementAt.get(row.ordinal),
    });
  return inserted;
}
