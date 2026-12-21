import { describe, expect, test, vi } from "vite-plus/test";
import { generateDedupeKey } from "../../convex/sourceUtils";
import { createIngestSourcesNode } from "../src/graphs/source-scout/nodes";
import {
  MAX_INGESTS_PER_RUN,
  MAX_PREFLIGHT_URLS,
} from "../src/graphs/source-scout/config";
import type { ScoutJudgment } from "../src/state/sourceScoutState";

const NATURE = "https://www.nature.com/articles/nature18635";
const NATURE_DOI = "https://doi.org/10.1038/nature18635";
const DISTINCT = Array.from(
  { length: MAX_INGESTS_PER_RUN - 1 },
  (_, index) => `https://example.org/work-${index + 1}`,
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
  test("a Nature page and its doi.org alias spend one ingest slot", async () => {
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
      ["gap-0", ...DISTINCT.map((_, index) => `gap-${index + 2}`)].map(
        (targetGap) => ({ targetGap }),
      ),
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
  test("ingests under another alias's provider spelling when a Source keys on it", async () => {
    const tracked = `${NATURE}?utm_source=rss`;
    const { callTool, crawl, calls } = harness([
      { url: tracked, needsText: false },
    ]);
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [
        judged(NATURE, "a"),
        judged(NATURE_DOI, "a", { providerUrl: tracked }),
      ],
    });

    expect(calls("findExistingSourceUrls")).toEqual([
      { urls: [NATURE, tracked] },
    ]);
    expect(crawl).not.toHaveBeenCalled();
    expect(calls("ingestScoutedSource")).toEqual([
      expect.objectContaining({ url: tracked }),
    ]);
  });

  test("prefers the article page over a PDF alias judged first", async () => {
    const { callTool, crawl, calls } = harness();
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [
        judged(`${NATURE}.pdf`, "a"),
        judged(NATURE_DOI, "a"),
        judged(NATURE, "b"),
      ],
    });

    expect(calls("ingestScoutedSource").map(({ url }) => url)).toEqual([
      NATURE,
    ]);
  });

  test("bounds the preflight to the tool's URL limit and checks each work's own spellings first", async () => {
    const { callTool, crawl, calls } = harness();
    const aliases = Array.from(
      { length: MAX_PREFLIGHT_URLS + 10 },
      (_, index) =>
        judged(`${NATURE}?page=${index}`, "a", {
          providerUrl: `${NATURE}?page=${index}&utm_source=x`,
        }),
    );
    for (const alias of aliases) alias.searchHit.result.url = NATURE;
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [...aliases, ...DISTINCT.map((url) => judged(url, "b"))],
    });

    const [preflight] = calls("findExistingSourceUrls");
    const urls = preflight?.urls as string[];
    expect(urls).toHaveLength(MAX_PREFLIGHT_URLS);
    expect(urls.slice(0, 2 + DISTINCT.length)).toEqual([
      NATURE,
      `${NATURE}?page=0&utm_source=x`,
      ...DISTINCT,
    ]);
  });
  test.each([
    "https://www.tandfonline.com/doi/pdf/10.1080/17459737.2025.2465976",
    "https://www.tandfonline.com/doi/epdf/10.1080/17459737.2025.2465976",
  ])(
    "prefers the article page over the publisher PDF route %s",
    async (pdf) => {
      const article =
        "https://www.tandfonline.com/doi/full/10.1080/17459737.2025.2465976";
      const { callTool, crawl, calls } = harness();
      await createIngestSourcesNode(
        callTool,
        crawl,
      )({
        agentRunId: "run-scout",
        judgments: [judged(pdf, "a"), judged(article, "a")],
      });

      expect(calls("ingestScoutedSource").map(({ url }) => url)).toEqual([
        article,
      ]);
    },
  );

  test("uses a DOI resolver when its only other alias is a direct PDF", async () => {
    const { callTool, crawl, calls } = harness();
    await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [judged(`${NATURE}.pdf`, "a"), judged(NATURE_DOI, "a")],
    });
    expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE_DOI]);
    expect(calls("ingestScoutedSource")).toMatchObject([{ url: NATURE_DOI }]);
  });

  test("uses an equally readable alias to cover a gap that no other work covers", async () => {
    const { callTool, crawl, calls } = harness();
    const other = "https://nature.com/articles/nature18635";
    const result = await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-scout",
      judgments: [
        judged(NATURE, "acoustics"),
        judged(other, "biology"),
        ...DISTINCT.map((url) => judged(url, "acoustics")),
      ],
    });
    expect(crawl.mock.calls.map(([url]) => url)).toEqual([other, ...DISTINCT]);
    expect(calls("ingestScoutedSource")[0]).toMatchObject({
      url: other,
      query: `query for ${other}`,
      title: `Title of ${other}`,
    });
    expect(result.sourceWrites?.map((write) => write.targetGap)).toEqual([
      "biology",
      ...DISTINCT.map(() => "acoustics"),
    ]);
  });
});

test("www.doi.org is a resolver even when judged before the publisher", async () => {
  const { callTool, crawl } = harness();
  await createIngestSourcesNode(
    callTool,
    crawl,
  )({
    agentRunId: "run-scout",
    judgments: [
      judged("https://www.doi.org/10.1038/nature18635", "a"),
      judged(NATURE, "a"),
    ],
  });
  expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE]);
});

test("redundant DOI spellings leave room for another work's tracked URL", async () => {
  const article = "https://example.org/known";
  const tracked = article + "?utm_source=rss";
  const { callTool, crawl, calls } = harness();
  callTool.mockImplementation(async (name, args) => {
    if (name === "findExistingSourceUrls") {
      const { urls } = args as { urls: string[] };
      return urls.includes(tracked) ? [{ url: tracked, needsText: false }] : [];
    }
    return name === "ingestScoutedSource"
      ? { id: "source", created: false }
      : { ok: true };
  });
  const aliases = Array.from({ length: MAX_PREFLIGHT_URLS }, (_, index) =>
    judged(NATURE, "a", {
      providerUrl: NATURE + "?utm_source=" + index,
    }),
  );
  await createIngestSourcesNode(
    callTool,
    crawl,
  )({
    agentRunId: "run-scout",
    judgments: [
      ...aliases,
      judged(article, "b", { providerUrl: article + "?utm_source=web" }),
      judged(article, "b", { providerUrl: tracked }),
    ],
  });
  const preflight = calls("findExistingSourceUrls");
  expect(preflight).toHaveLength(1);
  expect(preflight[0]?.urls).toHaveLength(MAX_PREFLIGHT_URLS);
  expect(crawl.mock.calls.map(([url]) => url)).toEqual([NATURE]);
  expect(calls("ingestScoutedSource").map(({ url }) => url)).toEqual([
    NATURE,
    tracked,
  ]);
});
