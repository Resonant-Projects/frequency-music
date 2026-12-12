import { CONCEPT_DETAIL_LINK_LIMIT } from "../../../convex/shared/atlasMentions";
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
  return {
    nodes,
    edges,
    cappedConcept:
      node.kind === "concept" &&
      (detail?.edgeCount ?? 0) >= CONCEPT_DETAIL_LINK_LIMIT,
  };
}

export function refreshAtlasEdges(
  previous: AtlasEdge[],
  node: AtlasNode,
  current: AtlasEdge[],
  cappedConcept = false,
) {
  // A concept and a Source both report a mention in Source-to-concept direction.
  return [
    ...previous.filter(
      (edge) =>
        edge.from !== node.id &&
        !(
          edge.label === "mentions" &&
          edge.to === node.id &&
          (!cappedConcept ||
            current.some(
              (link) => link.from === edge.from && link.to === edge.to,
            ))
        ),
    ),
    ...current,
  ];
}
