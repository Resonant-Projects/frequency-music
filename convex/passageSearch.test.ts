import { MockEmbeddingModelV4 } from "ai/test";
import { expect, test, vi } from "vite-plus/test";
import type { ActionCtx } from "./_generated/server";
import { searchPassages } from "./passageSearch";

// A populated namespace and a local embedder; no network path.
const rag = {
  getNamespace: vi.fn(async () => ({ namespaceId: "local-test" })),
  options: {
    textEmbeddingModel: new MockEmbeddingModelV4({
      doEmbed: async ({ values }) => ({
        embeddings: values.map(() => [0]),
        warnings: [],
      }),
    }),
  },
} as unknown as Parameters<typeof searchPassages>[2];

test("considers later candidates after a top hit exceeds the remaining budget", async () => {
  const sourceIds = ["article", "transcript", "short-article"];
  // Pin component ranking and live provenance at the retrieval boundary. The
  // real caller must pack before applying its requested result count.
  const ctx = {
    runQuery: vi.fn(async () =>
      sourceIds.map((sourceId) => ({ sourceId, status: "text_ready" })),
    ),
    runAction: vi.fn(async () => ({
      entries: sourceIds.map((key, index) => ({
        entryId: `entry-${index}`,
        key,
        status: "ready",
      })),
      results: [6_000, 7_000, 500].map((chars, index) => ({
        entryId: `entry-${index}`,
        score: 1 - index / 10,
        order: 0,
        startOrder: 0,
        content: [{ text: "x".repeat(chars) }],
      })),
    })),
  } as unknown as ActionCtx;
  const result = await searchPassages(ctx, { query: "packing", limit: 2 }, rag);
  expect(result.passages.map((passage) => passage.sourceId)).toEqual([
    "article",
    "short-article",
  ]);
  expect(result).toMatchObject({ truncated: true, omitted: 1 });
  const one = await searchPassages(ctx, { query: "packing", limit: 1 }, rag);
  expect(one.passages.map((passage) => passage.sourceId)).toEqual(["article"]);
  expect(one).toMatchObject({ truncated: true, omitted: 2 });
});

test("returns a distinct Source before a higher-scoring repeated hit", async () => {
  // Two ready entries share one Source key, so the second is a repeated hit
  // with no neighbouring chunk text from the first.
  const entries = [
    { entryId: "entry-a", key: "article", status: "ready" },
    { entryId: "entry-a-repeat", key: "article", status: "ready" },
    { entryId: "entry-b", key: "transcript", status: "ready" },
    { entryId: "entry-c", key: "archived-article", status: "ready" },
  ];
  const ctx = {
    runQuery: vi.fn(async () => [
      { sourceId: "article", status: "text_ready" },
      { sourceId: "transcript", status: "text_ready" },
      { sourceId: "archived-article", status: "archived" },
    ]),
    runAction: vi.fn(async () => ({
      entries,
      // Component order differs from score order; the tie between the
      // repeated hit and the transcript keeps component order.
      results: [
        { entryId: "entry-b", score: 0.8, text: "transcript" },
        { entryId: "entry-c", score: 0.95, text: "archived" },
        { entryId: "entry-a-repeat", score: 0.8, text: "repeat" },
        { entryId: "entry-a", score: 0.9, text: "article" },
      ].map(({ text, ...result }) => ({
        ...result,
        order: 0,
        startOrder: 0,
        content: [{ text }],
      })),
    })),
  } as unknown as ActionCtx;
  const two = await searchPassages(ctx, { query: "diversity", limit: 2 }, rag);
  expect(two.passages.map((passage) => passage.text)).toEqual([
    "article",
    "transcript",
  ]);
  expect(two).toMatchObject({ truncated: true, omitted: 1 });
  const all = await searchPassages(ctx, { query: "diversity", limit: 8 }, rag);
  expect(all.passages.map((passage) => passage.text)).toEqual([
    "article",
    "transcript",
    "repeat",
  ]);
  expect(all).toMatchObject({ truncated: false, omitted: 0 });
});
