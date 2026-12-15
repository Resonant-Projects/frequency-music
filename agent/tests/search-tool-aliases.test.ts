import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { createWebSearch } from "../src/tools/searchTool";

beforeEach(() => {
  vi.stubEnv("FIRECRAWL_API_URL", "");
  vi.stubEnv("OPENALEX_API_KEY", "");
  vi.stubEnv("ALEXANDRIA_RESEARCH_ENABLED", "false");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

// The ingest node picks one representative per Dedupe Key across the run, so
// a single search must not drop the publisher page in favor of its DOI link.
test("one search keeps a publisher page and its doi.org alias for selection", async () => {
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { status: 200 });
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes("firecrawl.dev"))
      return json({
        data: {
          web: [
            {
              title: "Nature article",
              url: "https://www.nature.com/articles/nature18635",
              description: "Publisher page",
            },
          ],
        },
      });
    if (url.includes("openalex.org"))
      return json({
        results: [
          {
            title: "Nature article",
            doi: "https://doi.org/10.1038/nature18635",
            abstract_inverted_index: { Measured: [0], modes: [1] },
          },
        ],
      });
    return json({ resultList: { result: [] } });
  });
  const results = await createWebSearch({ apiKey: "fixture-key", fetchImpl })({
    query: "nature",
    maxResults: 5,
  });
  expect(results.map((result) => result.url)).toEqual([
    "https://www.nature.com/articles/nature18635",
    "https://doi.org/10.1038/nature18635",
  ]);
});

test("an arXiv HTML page replaces an earlier PDF in the same search slot", async () => {
  const html = "https://arxiv.org/html/1706.04338v2";
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("firecrawl.dev"))
      return Response.json({
        data: {
          web: [
            {
              title: "PDF",
              url: "https://arxiv.org/pdf/1706.04338.pdf",
              description: "Download",
            },
            { title: "HTML", url: html, description: "Readable" },
          ],
        },
      });
    if (url.includes("openalex.org"))
      return Response.json({
        results: [{ title: "Other", doi: "10.1234/study" }],
      });
    return Response.json({ resultList: { result: [] } });
  });
  const results = await createWebSearch({ apiKey: "fixture-key", fetchImpl })({
    query: "music",
    maxResults: 2,
  });
  expect(results).toMatchObject([
    { url: html, title: "HTML" },
    { url: "https://doi.org/10.1234/study" },
  ]);
});

test("a publisher page can replace its DOI link after the provider mix fills the cap", async () => {
  const publisher = "https://www.nature.com/articles/nature18635";
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("firecrawl.dev"))
      return Response.json({
        data: {
          web: [
            {
              title: "Other",
              url: "https://example.org/other",
              description: "Another work",
            },
            { title: "Article", url: publisher, description: "Readable" },
          ],
        },
      });
    if (url.includes("openalex.org"))
      return Response.json({
        results: [{ title: "DOI", doi: "10.1038/nature18635" }],
      });
    return Response.json({ resultList: { result: [] } });
  });
  const callTool = vi.fn(async () => ({}));
  const results = await createWebSearch({
    apiKey: "fixture-key",
    fetchImpl,
    callTool,
  })({ query: "nature", maxResults: 2 }, { agentRunId: "run-scout" });
  expect(results).toMatchObject([
    { url: "https://example.org/other" },
    { title: "Article", url: publisher },
  ]);
  expect(callTool).toHaveBeenCalledWith(
    "appendAgentRunEvent",
    expect.objectContaining({
      payload: expect.objectContaining({
        resultProviders: [
          { url: "https://example.org/other", provider: "firecrawl" },
          { url: publisher, provider: "firecrawl" },
        ],
      }),
    }),
  );
});
