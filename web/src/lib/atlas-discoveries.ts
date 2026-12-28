import {
  ATLAS_LAYERS,
  atlasId,
  type AtlasEdge,
  type AtlasKind,
  type AtlasNode,
} from "./knowledge-atlas";
import type { ConceptDetailData, ItemRelation } from "./zodiac-types";

export function atlasDiscoveries(
  node: AtlasNode,
  detail?: ConceptDetailData | null,
  relations?: ItemRelation[],
) {
  const nodes: AtlasNode[] = [];
  const edges: AtlasEdge[] = [];
  if (node.kind === "concept") {
    if (
      detail === undefined ||
      (detail && detail.concept._id !== node.recordId)
    )
      return;
    if (detail) {
      for (const [kind, records] of [
        ["source", detail.linkedSources],
        ["hypothesis", detail.linkedHypotheses],
        ["recipe", detail.linkedRecipes],
      ] as const) {
        for (const record of records) {
          const id = atlasId(kind, record._id);
          nodes.push({
            id,
            recordId: record._id,
            kind,
            title: record.title ?? "Untitled source",
            status: record.status,
          });
          const labels =
            "relationships" in record
              ? record.relationships
              : ["linked research"];
          for (const label of labels) {
            edges.push(
              label === "mentions"
                ? { from: id, to: node.id, label }
                : { from: node.id, to: id, label },
            );
          }
        }
      }
    }
  } else {
    if (!relations || node.kind === "domain") return;
    for (const relation of relations) {
      if (!ATLAS_LAYERS.some((layer) => layer === relation.type)) continue;
      const id = atlasId(relation.type, relation.id);
      nodes.push({
        id,
        recordId: relation.id,
        kind: relation.type as AtlasKind,
        title: relation.title,
        ...(relation.conceptName && { conceptName: relation.conceptName }),
      });
      edges.push({ from: node.id, to: id, label: relation.relationship });
    }
  }
  return { nodes, edges };
}

export function refreshAtlasEdges(
  previous: AtlasEdge[],
  node: AtlasNode,
  current: AtlasEdge[],
) {
  // Bounded detail results discover pairs. The projection or exact-pair subscription
  // decides whether a discovered mention still exists and the reader can see it.
  const pairs = new Map<string, AtlasEdge>();
  for (const edge of previous) {
    if (edge.label === "mentions" || edge.from !== node.id)
      pairs.set(JSON.stringify(edge), edge);
  }
  for (const edge of current) pairs.set(JSON.stringify(edge), edge);
  return [...pairs.values()];
}
