// @vitest-environment node
import type { ConvexClient } from "convex/browser";
import { type FunctionReference, getFunctionName } from "convex/server";
import {
  createComponent,
  createRenderEffect,
  createRoot,
  flatten,
  flush,
} from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Id } from "../../../convex/_generated/dataModel";
import { ConvexProvider } from "../integrations/convex";
import {
  type AtlasNode,
  type AtlasPipeline,
  buildAtlas,
  mergeAtlas,
  mergeDiscoveredNodes,
} from "./knowledge-atlas";
import {
  activateSource,
  createSearchLists,
  matchCompositions,
  matchNodes,
  type ResearchTitles,
  researchNodes,
} from "./search-titles";
import type { ConstellationConcept } from "./zodiac-types";

const concept = (id: string, name: string, displayName: string) =>
  ({
    _id: id,
    name,
    displayName,
    domain: "acoustics",
    mentionCount: 4,
  }) as ConstellationConcept;
const source = (id: string, title?: string, topics?: string[]) => ({
  _id: id as Id<"sources">,
  title,
  status: "extracted" as const,
  topics,
  canShowMentions: true,
  createdAt: 0,
});
const extraction = (id: string, sourceId: string, topics: string[]) => ({
  _id: id as Id<"extractions">,
  sourceId: sourceId as Id<"sources">,
  confidence: 0.8,
  topics,
});
const hypothesis = (id: string, title: string, concepts?: string[]) => ({
  _id: id as Id<"hypotheses">,
  title,
  status: "draft" as const,
  concepts,
});

const concepts = [
  concept("c1", "chladni figures", "Cymatics"),
  concept("c2", "wave physics", "Wave Physics"),
];
const pipeline: AtlasPipeline = {
  sources: [
    source("s1", "Tuning: A/B (part 1)", [" Resonance "]),
    source("s2"),
    source("s3", "", ["timbre"]),
  ],
  extractions: [
    extraction("e1", "s1", ["geometry", "ratio"]),
    extraction("e2", "s2", []),
    extraction("e3", "gone", ["ratio", "beating", "third topic"]),
    extraction("e4", "gone", []),
  ],
  hypotheses: [
    hypothesis("h1", "Do waves settle?", ["resonance"]),
    hypothesis("h2", "Twin title"),
    hypothesis("h3", "Twin title", []),
  ],
  recipes: [
    {
      _id: "r1" as Id<"recipes">,
      title: "Wave study",
      hypothesisId: "h1" as Id<"hypotheses">,
      status: "draft",
    },
  ],
};
/** Every palette row in input order: ID, title, status and domain. */
const expectedRows = [
  ["domain:math", "Mathematics", undefined, "math"],
  ["domain:wave", "Wave Physics", undefined, "wave"],
  ["domain:music", "Music Theory", undefined, "music"],
  ["domain:psycho", "Psychoacoustics", undefined, "psycho"],
  ["domain:geometry", "Geometry", undefined, "geometry"],
  ["domain:synthesis", "Synthesis", undefined, "synthesis"],
  ["concept:c1", "Cymatics", undefined, "wave"],
  ["concept:c2", "Wave Physics", undefined, "wave"],
  ["source:s1", "Tuning: A/B (part 1)", "extracted", "math"],
  ["source:s2", "Untitled source", "extracted", undefined],
  ["source:s3", "Untitled source", "extracted", "synthesis"],
  ["extraction:e1", "Extraction: Tuning: A/B (part 1)", undefined, "math"],
  ["extraction:e2", "Extraction: Untitled source", undefined, undefined],
  ["extraction:e3", "Extraction: ratio, beating", undefined, "math"],
  ["extraction:e4", "Extraction: research claims", undefined, undefined],
  ["hypothesis:h1", "Do waves settle?", "draft", "wave"],
  ["hypothesis:h2", "Twin title", "draft", undefined],
  ["hypothesis:h3", "Twin title", "draft", undefined],
  ["recipe:r1", "Wave study", "draft", undefined],
];

const rows = (nodes: AtlasNode[]) =>
  nodes.map((node) => [node.id, node.title, node.status, node.domain]);
const ids = (nodes: AtlasNode[]) => nodes.map((node) => node.id);

/** The rows `searchTitles.research` returns for the same records. */
const titlesOf = (data: AtlasPipeline): ResearchTitles => ({
  sources: data.sources.map(({ _id, title, status, topics }) => ({
    _id,
    title,
    status,
    topics,
  })),
  extractions: data.extractions.map(({ _id, sourceId, topics }) => ({
    _id,
    sourceId,
    topics,
  })),
  hypotheses: data.hypotheses,
  recipes: data.recipes.map(({ _id, title, status }) => ({
    _id,
    title,
    status,
  })),
});

describe.each([
  {
    name: "atlas graph",
    build: (rows: ConstellationConcept[], data?: AtlasPipeline) =>
      buildAtlas(rows, [], data).nodes,
  },
  {
    name: "title projection",
    build: (rows: ConstellationConcept[], data?: AtlasPipeline) =>
      researchNodes(rows, data && titlesOf(data)),
  },
])("palette rows from the $name", ({ build }) => {
  it("keeps IDs, titles, statuses, placement and order", () => {
    const nodes = build(concepts, pipeline);
    expect(rows(nodes)).toEqual(expectedRows);
    for (const node of nodes)
      expect(node.id).toBe(`${node.kind}:${node.recordId}`);
    expect(nodes.find((node) => node.id === "concept:c1")).toEqual({
      id: "concept:c1",
      recordId: "c1",
      kind: "concept",
      title: "Cymatics",
      conceptName: "chladni figures",
      domain: "wave",
      mentions: 4,
    });
    expect(nodes.find((node) => node.id === "domain:wave")).toEqual({
      id: "domain:wave",
      recordId: "wave",
      kind: "domain",
      title: "Wave Physics",
      domain: "wave",
    });
  });

  it("keeps every returned concept and only title matches for other kinds", () => {
    const nodes = build(concepts, pipeline);
    // "Wave Physics" names a domain and a concept. "Cymatics" matches no title.
    expect(ids(matchNodes(nodes, " WAVE "))).toEqual([
      "domain:wave",
      "concept:c2",
      "hypothesis:h1",
      "recipe:r1",
      "concept:c1",
    ]);
    expect(ids(matchNodes(nodes, "a/b (part"))).toEqual([
      "source:s1",
      "extraction:e1",
      "concept:c1",
      "concept:c2",
    ]);
    expect(ids(matchNodes(build([], pipeline), "untitled"))).toEqual([
      "source:s2",
      "source:s3",
      "extraction:e2",
    ]);
  });

  it("keeps records that share a title apart by ID", () => {
    expect(ids(matchNodes(build([], pipeline), "twin title"))).toEqual([
      "hypothesis:h2",
      "hypothesis:h3",
    ]);
  });

  it("shows a domain before its concept while research is unresolved", () => {
    expect(ids(matchNodes(build(concepts, undefined), "wave physics"))).toEqual(
      ["domain:wave", "concept:c2", "concept:c1"],
    );
    expect(ids(matchNodes(build([], undefined), "wave physics"))).toEqual([
      "domain:wave",
    ]);
  });

  it("puts title matches first, then caps the group at 40", () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      concept(`m${index}`, `other ${index}`, `Other ${index}`),
    );
    const hypotheses = Array.from({ length: 30 }, (_, index) =>
      hypothesis(`t${index}`, `Target ${index}`),
    );
    const found = matchNodes(
      build(many, { ...pipeline, hypotheses }),
      "target",
    );
    expect(ids(found)).toEqual([
      ...hypotheses.map((item) => `hypothesis:${item._id}`),
      ...many.slice(0, 10).map((item) => `concept:${item._id}`),
    ]);
  });
});

it("matches composition titles in any case, in list order, up to 12", () => {
  const works = Array.from({ length: 15 }, (_, index) => ({
    _id: `w${index}` as Id<"compositions">,
    title: index === 0 ? "Other" : `Twin Study ${index}`,
  }));
  expect(matchCompositions(works, " twin ")).toEqual(works.slice(1, 13));
  expect(matchCompositions(works, "absent")).toEqual([]);
});

describe("palette query pair", () => {
  type Request = { name: string; args: unknown };
  const requests: Request[] = [];
  const oneShots: Request[] = [];
  let answer: (name: string) => Promise<unknown>;
  const client = {
    setAuth: vi.fn(),
    onUpdate: (query: FunctionReference<"query">, args: unknown) => {
      requests.push({ name: getFunctionName(query), args });
      return Object.assign(() => {}, { getCurrentValue: () => undefined });
    },
    query: (query: FunctionReference<"query">, args: unknown) => {
      const name = getFunctionName(query);
      oneShots.push({ name, args });
      return answer(name);
    },
  } as unknown as ConvexClient;

  function mount(bypass: boolean, active = true) {
    let lists!: ReturnType<typeof createSearchLists>;
    const dispose = createRoot((dispose) => {
      const tree = createComponent(ConvexProvider, {
        client,
        get children() {
          lists = createSearchLists(bypass, () => active);
          return null;
        },
      });
      createRenderEffect(
        () => flatten(tree),
        () => {},
      );
      return dispose;
    });
    flush();
    return { lists, dispose };
  }
  const settle = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    flush();
  };
  const works = [{ _id: "w1", title: "A work" }];
  const answers: Record<string, unknown> = {
    "searchTitles:research": titlesOf(pipeline),
    "searchTitles:compositions": works,
    "dashboard:pipelineItems": pipeline,
    "compositions:list": works,
  };

  afterEach(() => {
    requests.length = 0;
    oneShots.length = 0;
    vi.restoreAllMocks();
  });

  it.each([
    {
      bypass: false,
      expected: [
        { name: "searchTitles:research", args: {} },
        { name: "searchTitles:compositions", args: {} },
      ],
    },
    {
      bypass: true,
      expected: [
        { name: "dashboard:pipelineItems", args: {} },
        { name: "compositions:list", args: { limit: 100 } },
      ],
    },
  ])(
    "subscribes once to one pair with bypass $bypass",
    async ({ bypass, expected }) => {
      answer = async (name) => answers[name];
      const { lists, dispose } = mount(bypass);
      await settle();
      expect(requests).toEqual(expected);
      expect(oneShots).toEqual(expected);
      expect(rows(lists.nodes(concepts))).toEqual(expectedRows);
      expect(lists.compositions.data()).toEqual(works);
      expect(lists.titles()).toEqual(bypass ? undefined : titlesOf(pipeline));
      dispose();
    },
  );

  it.each([false, true])(
    "reads nothing while inactive, bypass %s",
    (bypass) => {
      const { dispose } = mount(bypass, false);
      expect([...requests, ...oneShots]).toEqual([]);
      dispose();
    },
  );

  it("keeps compositions and domains when the signed-in read is rejected", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer = async (name) => {
      if (name === "searchTitles:research") throw new Error("UNAUTHORIZED");
      return answers[name];
    };
    const { lists, dispose } = mount(false);
    await settle();
    expect(lists.research.isError()).toBe(true);
    expect(lists.compositions.isError()).toBe(false);
    expect(lists.compositions.data()).toEqual(works);
    expect(lists.nodes([]).map((node) => node.kind)).toEqual(
      Array.from({ length: 6 }, () => "domain"),
    );
    for (const calls of [requests, oneShots])
      expect(calls.map(({ name }) => name)).toEqual([
        "searchTitles:research",
        "searchTitles:compositions",
      ]);
    dispose();
  });
});

describe("opening a Source", () => {
  const bare: AtlasPipeline = {
    sources: [source("s1", "Bare source")],
    extractions: [],
    hypotheses: [],
    recipes: [],
  };
  function open(
    readPlacement: () => Promise<string[] | null>,
    data = bare,
    isCurrent = () => true,
  ) {
    const titles = titlesOf(data);
    const node = researchNodes([], titles).find(
      (row) => row.kind === "source",
    )!;
    const calls: unknown[] = [];
    const outcome = activateSource(node, titles, {
      readPlacement: (id) => {
        calls.push(["read", id]);
        return readPlacement();
      },
      isCurrent,
      select: (selected) => calls.push(["select", selected]),
      close: () => calls.push("close"),
      navigate: () => calls.push("navigate"),
    });
    return { node, calls, outcome };
  }

  it("selects, closes and navigates once the Source is placed", async () => {
    const lookup = Promise.withResolvers<string[]>();
    const { node, calls, outcome } = open(() => lookup.promise);
    expect(node.domain).toBeUndefined();
    expect(calls).toEqual([["read", "s1"]]);
    lookup.resolve(["resonance"]);
    expect(await outcome).toBe("opened");
    const placed = { ...node, domain: "wave" };
    expect(calls).toEqual([
      ["read", "s1"],
      ["select", placed],
      "close",
      "navigate",
    ]);

    // The Source then leaves the atlas sample. Its only clue still places it.
    const graph = mergeAtlas(
      buildAtlas([], []),
      mergeDiscoveredNodes([], [placed]),
      [],
    );
    expect(
      graph.nodes.filter((row) => row.domain === "wave").map((row) => row.id),
    ).toEqual(["domain:wave", "source:s1"]);
  });

  it.each([
    { topics: ["timbre"], sampled: [], names: ["resonance"], domain: "wave" },
    { topics: ["timbre"], sampled: ["ratio"], names: ["wave"], domain: "math" },
    { topics: ["timbre"], sampled: [], names: [], domain: "synthesis" },
    { topics: undefined, sampled: [], names: [], domain: undefined },
  ])(
    "places topics $topics, extraction $sampled and names $names in $domain",
    async ({ topics, sampled, names, domain }) => {
      const data = {
        ...bare,
        sources: [source("s1", "Bare source", topics)],
        extractions: [extraction("e1", "s1", sampled)],
      };
      const { node, calls, outcome } = open(async () => names, data);
      expect(await outcome).toBe("opened");
      expect(calls[1]).toEqual(["select", { ...node, domain }]);
      const atlas = buildAtlas([], [], {
        ...data,
        sources: [{ ...data.sources[0]!, conceptNames: names }],
      });
      expect(atlas.nodes.find((row) => row.id === "source:s1")?.domain).toBe(
        domain,
      );
    },
  );

  it("does not navigate for an unavailable Source or a failed lookup", async () => {
    const missing = open(async () => null);
    expect(await missing.outcome).toBe("unavailable");
    expect(missing.calls).toEqual([["read", "s1"]]);

    let attempts = 0;
    const retried = async () => {
      if (++attempts === 1) throw new Error("offline");
      return [];
    };
    const failed = open(retried);
    expect(await failed.outcome).toBe("failed");
    expect(failed.calls).toEqual([["read", "s1"]]);
    expect(await open(retried).outcome).toBe("opened");
  });

  it.each([
    ["a result", async () => ["resonance"]],
    ["a refusal", async () => null],
    ["a failure", () => Promise.reject(new Error("offline"))],
  ])("ignores %s that arrives after a newer selection", async (_, read) => {
    const { calls, outcome } = open(read, bare, () => false);
    expect(await outcome).toBe("stale");
    expect(calls).toEqual([["read", "s1"]]);
  });
});

it("keeps a sampled mention visible after opening a concept outside the sample", () => {
  const sample = buildAtlas([], [], {
    ...pipeline,
    sources: [{ ...pipeline.sources[0]!, conceptNames: ["chladni figures"] }],
  });
  const opened = researchNodes(concepts).find(
    (row) => row.id === "concept:c1",
  )!;
  expect(opened).toMatchObject({
    title: "Cymatics",
    conceptName: "chladni figures",
  });
  const mention = { from: "source:s1", to: opened.id, label: "mentions" };
  const graph = mergeAtlas(sample, mergeDiscoveredNodes([], [opened]), [
    mention,
  ]);
  expect(graph.edges).toContainEqual(mention);
});
