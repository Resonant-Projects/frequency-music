import type { FunctionReturnType } from "convex/server";
import type { Accessor } from "solid-js";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  createQueryWithStatus,
  type QueryStatus,
} from "../integrations/convex";
import {
  type ConceptSectors,
  itemSector,
  sourceTopicNames,
} from "./item-sectors";
import { atlasId, type AtlasNode, buildAtlas } from "./knowledge-atlas";
import type { ConstellationConcept } from "./zodiac-types";

export type ResearchTitles = FunctionReturnType<
  typeof api.searchTitles.research
>;
type CompositionTitle = FunctionReturnType<
  typeof api.searchTitles.compositions
>[number];

export interface SearchLists {
  research: Pick<QueryStatus<unknown>, "isLoading" | "isError">;
  compositions: QueryStatus<CompositionTitle[]>;
  nodes: (concepts: ConstellationConcept[]) => AtlasNode[];
  /** Set only when opening a Source must first look up its concept names. */
  titles: Accessor<ResearchTitles | undefined>;
}

// Search loads no concept classifications, so topic keywords place each item.
const NO_SECTORS: ConceptSectors = new Map();

const titleMatcher = (term: string) => {
  const query = term.trim().toLowerCase();
  return (title: string) => title.toLowerCase().includes(query);
};

/** The nodes `buildAtlas` gives the same records, from their titles alone. */
export function researchNodes(
  concepts: ConstellationConcept[],
  titles?: ResearchTitles,
): AtlasNode[] {
  const { nodes } = buildAtlas(concepts, []);
  if (!titles) return nodes;
  const sourceTopics = sourceTopicNames(titles.extractions);
  const sourceTitles = new Map(
    titles.sources.map((source) => [
      source._id,
      source.title || "Untitled source",
    ]),
  );
  for (const source of titles.sources)
    nodes.push({
      id: atlasId("source", source._id),
      recordId: source._id,
      title: sourceTitles.get(source._id)!,
      kind: "source",
      domain: itemSector(sourceTopics(source), NO_SECTORS),
      status: source.status,
    });
  for (const extraction of titles.extractions)
    nodes.push({
      id: atlasId("extraction", extraction._id),
      recordId: extraction._id,
      title: `Extraction: ${sourceTitles.get(extraction.sourceId) ?? (extraction.topics.slice(0, 2).join(", ") || "research claims")}`,
      kind: "extraction",
      domain: itemSector(extraction.topics, NO_SECTORS),
    });
  for (const hypothesis of titles.hypotheses)
    nodes.push({
      id: atlasId("hypothesis", hypothesis._id),
      recordId: hypothesis._id,
      title: hypothesis.title,
      kind: "hypothesis",
      domain: itemSector(hypothesis.concepts, NO_SECTORS),
      status: hypothesis.status,
    });
  for (const recipe of titles.recipes)
    nodes.push({
      id: atlasId("recipe", recipe._id),
      recordId: recipe._id,
      title: recipe.title,
      kind: "recipe",
      status: recipe.status,
    });
  return nodes;
}

/** Every returned concept, and title matches of other kinds. Matches lead. */
export function matchNodes(nodes: AtlasNode[], term: string): AtlasNode[] {
  const matches = titleMatcher(term);
  return nodes
    .filter((node) => node.kind === "concept" || matches(node.title))
    .sort((a, b) => Number(matches(b.title)) - Number(matches(a.title)))
    .slice(0, 40);
}

export function matchCompositions(
  compositions: CompositionTitle[],
  term: string,
): CompositionTitle[] {
  const matches = titleMatcher(term);
  return compositions.filter((item) => matches(item.title)).slice(0, 12);
}

/**
 * The palette's list subscriptions. A bypass build has no signed-in user, so
 * the title queries would refuse it; it reads the open lists instead. A
 * refused title query is an error, never a reason to read those lists.
 */
export function createSearchLists(
  bypass: boolean,
  active: Accessor<boolean>,
): SearchLists {
  if (bypass) {
    const pipeline = createQueryWithStatus(api.dashboard.pipelineItems, () =>
      active() ? {} : "skip",
    );
    return {
      research: pipeline,
      compositions: createQueryWithStatus(api.compositions.list, () =>
        active() ? { limit: 100 } : "skip",
      ),
      nodes: (concepts) => buildAtlas(concepts, [], pipeline.data()).nodes,
      titles: () => undefined,
    };
  }
  const research = createQueryWithStatus(api.searchTitles.research, () =>
    active() ? {} : "skip",
  );
  return {
    research,
    compositions: createQueryWithStatus(api.searchTitles.compositions, () =>
      active() ? {} : "skip",
    ),
    nodes: (concepts) => researchNodes(concepts, research.data()),
    titles: research.data,
  };
}

/**
 * Opens a Source from its search row. The lists leave out linked concept
 * names, so this reads them first: they can be a Source's only placement clue.
 */
export async function activateSource(
  node: AtlasNode,
  titles: ResearchTitles,
  palette: {
    readPlacement: (id: Id<"sources">) => Promise<string[] | null>;
    /** False once the reader dismisses the palette or selects something else. */
    isCurrent: () => boolean;
    select: (node: AtlasNode) => void;
    close: () => void;
    navigate: () => void;
  },
): Promise<"opened" | "stale" | "unavailable" | "failed"> {
  const id = node.recordId as Id<"sources">;
  let conceptNames: string[] | null;
  try {
    conceptNames = await palette.readPlacement(id);
  } catch (error) {
    if (!palette.isCurrent()) return "stale";
    console.error("Source placement lookup failed:", error);
    return "failed";
  }
  if (!palette.isCurrent()) return "stale";
  if (!conceptNames) return "unavailable";
  const topics = titles.sources.find((source) => source._id === id)?.topics;
  const names = sourceTopicNames(titles.extractions)({
    _id: id,
    topics,
    conceptNames,
  });
  palette.select({ ...node, domain: itemSector(names, NO_SECTORS) });
  palette.close();
  palette.navigate();
  return "opened";
}
