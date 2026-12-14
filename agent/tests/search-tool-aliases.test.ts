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
