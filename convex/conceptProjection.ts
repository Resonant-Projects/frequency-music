import type { Doc } from "./_generated/dataModel";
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
