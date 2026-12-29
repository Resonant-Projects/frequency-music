import type { convexTest } from "convex-test";

/** A rendered composition with the hypothesis and recipe it came from. */
export async function seedComposition(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const hypothesisId = await ctx.db.insert("hypotheses", {
      title: "Hypothesis",
      question: "Question",
      hypothesis: "Statement",
      rationaleMd: "Rationale",
      concepts: [],
      sourceIds: [],
      extractionIds: [],
      status: "draft",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    });
    const recipeId = await ctx.db.insert("recipes", {
      hypothesisId,
      title: "Recipe",
      whyThisMatters: "Makes it testable",
      bodyMd: "Protocol",
      parameters: [],
      dawChecklist: [],
      status: "draft",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    });
    return await ctx.db.insert("compositions", {
      recipeId,
      title: "Composition",
      artifactType: "microStudy",
      version: "v1",
      status: "rendered",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    });
  });
}
