import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export function leanConcept(
  concept: Doc<"concepts">,
): Omit<Doc<"concepts">, "embedding" | "embeddingModel" | "lastProbedAt"> {
  const {
    embedding: _embedding,
    embeddingModel: _model,
    lastProbedAt: _lastProbedAt,
    ...lean
  } = concept;
  return lean;
}

// Deliberate collaborator-circle decision: authenticated means authorized for
// the private workbench; unauthenticated callers degrade to the public scope
// (the zodiac graph is browsable logged-out). Revisit if the circle grows.
export async function resolveWorkbenchScope(
  ctx: Pick<QueryCtx, "auth">,
): Promise<"workbench" | "public"> {
  const identity = await ctx.auth.getUserIdentity();
  return identity ? "workbench" : "public";
}
