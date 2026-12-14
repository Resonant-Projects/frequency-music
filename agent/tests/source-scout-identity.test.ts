import { describe, expect, test, vi } from "vite-plus/test";
import { generateDedupeKey } from "../../convex/sourceUtils";
import { createIngestSourcesNode } from "../src/graphs/source-scout/nodes";
import { MAX_INGESTS_PER_RUN } from "../src/graphs/source-scout/config";
import type { ScoutJudgment } from "../src/state/sourceScoutState";

const NATURE = "https://www.nature.com/articles/nature18635";
const NATURE_DOI = "https://doi.org/10.1038/nature18635";
const DISTINCT = ["b", "c", "d", "e"].map(
  (label) => `https://example.org/${label}`,
);

function judged(url: string, gap: string, extra = {}): ScoutJudgment {
  return {
    searchHit: {
      query: { query: `query for ${url}`, targetGap: gap, rationale: "test" },
      result: { title: `Title of ${url}`, url, snippet: "snippet", ...extra },
    },
    verdict: {
      kind: "source",
      targetGap: gap,
      relevanceNote: `Relevant: ${url}.`,
    },
  };
}

const keyOf = (url: string) => generateDedupeKey("url", { canonicalUrl: url });
const page = {
  text: "# Resonance\n" + "Measured harmonics across a range. ".repeat(5),
  provider: "crawl4ai" as const,
};

function harness(known: Array<{ url: string; needsText: boolean }> = []) {
  const callTool = vi.fn(async (name: string, _args?: unknown) => {
    if (name === "findExistingSourceUrls") return known;
    if (name === "ingestScoutedSource")
      return { id: "source", created: known.length === 0 };
    return { ok: true };
  });
  const crawl = vi.fn(async (_url: string) => page);
  const calls = (name: string) =>
    callTool.mock.calls
      .filter(([called]) => called === name)
      .map(([, args]) => args as Record<string, unknown>);
  return { callTool, crawl, calls };
}

describe("source scout selects one candidate per Dedupe Key", () => {
  test("a Nature page and its doi.org alias spend one of the five ingest slots", async () => {
    const { callTool, crawl, calls } = harness();
    const urls = [NATURE, NATURE_DOI, ...DISTINCT];
    const result = await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: urls.map((url, index) => judged(url, `gap-${index}`)),
    });

    const ingested = calls("ingestScoutedSource").map(({ url }) => url);
    expect(ingested).toEqual([NATURE, ...DISTINCT]);
    expect(new Set(ingested.map((url) => keyOf(url as string))).size).toBe(
      MAX_INGESTS_PER_RUN,
    );
    expect(crawl.mock.calls.map(([url]) => url)).toEqual(ingested);
    expect(result.sourceWrites).toMatchObject(
      ["gap-0", "gap-2", "gap-3", "gap-4", "gap-5"].map((targetGap) => ({
        targetGap,
      })),
    );
    expect(callTool).toHaveBeenCalledWith(
      "appendAgentRunEvent",
      expect.objectContaining({
        kind: "decision",
        message: "Source scout merged judged aliases of one source",
        payload: { url: NATURE, aliases: [NATURE_DOI] },
      }),
    );
  });

  test("prefers the publisher page over a doi.org alias judged first, with its own provenance", async () => {
    const { callTool, crawl, calls } = harness();
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [
        judged(NATURE_DOI, "thin-domain:acoustics"),
        judged(DISTINCT[0]!, "thin-domain:acoustics"),
        judged(NATURE, "thin-domain:biology"),
      ],
    });

    const ingest = calls("ingestScoutedSource");
    expect(ingest.map(({ url }) => url)).toEqual([NATURE, DISTINCT[0]]);
    expect(ingest[0]).toMatchObject({
      title: `Title of ${NATURE}`,
      query: `query for ${NATURE}`,
      rationale: `Relevant: ${NATURE}. Gap: thin-domain:biology`,
    });
    expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE, DISTINCT[0]]);
  });

  test("checks one spelling per work and skips the crawl for a Source with text", async () => {
    const { callTool, crawl, calls } = harness([
      { url: NATURE, needsText: false },
    ]);
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [judged(NATURE_DOI, "a"), judged(NATURE, "a")],
    });

    expect(calls("findExistingSourceUrls")).toEqual([{ urls: [NATURE] }]);
    expect(crawl).not.toHaveBeenCalled();
    expect(calls("ingestScoutedSource")).toHaveLength(1);
  });

  test("recaptures a known URL-only Source once through its representative", async () => {
    const { callTool, crawl, calls } = harness([
      { url: NATURE, needsText: true },
    ]);
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [judged(NATURE, "a"), judged(NATURE_DOI, "b")],
    });

    expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE]);
    expect(calls("ingestScoutedSource")).toEqual([
      expect.objectContaining({ url: NATURE, contentProvider: "crawl4ai" }),
    ]);
  });

  test("keeps the provider spelling fallback for the chosen representative", async () => {
    const spelled = `${NATURE}?utm_source=feed`;
    const { callTool, crawl, calls } = harness([
      { url: spelled, needsText: false },
    ]);
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [
        judged(NATURE_DOI, "a"),
        judged(NATURE, "a", { providerUrl: spelled }),
      ],
    });

    expect(calls("findExistingSourceUrls")).toEqual([
      { urls: [NATURE, spelled] },
    ]);
    expect(crawl).not.toHaveBeenCalled();
    expect(calls("ingestScoutedSource")).toEqual([
      expect.objectContaining({ url: spelled }),
    ]);
  });

  test("crawls each work once when the existing-source preflight fails", async () => {
    const { callTool, crawl } = harness();
    callTool.mockImplementation(async (name: string) => {
      if (name === "findExistingSourceUrls") throw new Error("offline");
      return name === "ingestScoutedSource"
        ? { id: "source", created: true }
        : { ok: true };
    });
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [judged(NATURE, "a"), judged(NATURE_DOI, "a")],
    });

    expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE]);
  });

  test("keeps works whose URLs only share a host or a DOI-like path", async () => {
    const { callTool, crawl, calls } = harness();
    const unrelated = [
      "https://www.nature.com/articles/d41586-019-00001-0",
      "https://example.org/doi/10.1038/nature18635",
      NATURE,
    ];
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: unrelated.map((url) => judged(url, "a")),
    });

    expect(calls("ingestScoutedSource").map(({ url }) => url)).toEqual(
      unrelated,
    );
  });
});
