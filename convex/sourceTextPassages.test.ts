import { MockEmbeddingModelV4 } from "ai/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  PASSAGE_EMBEDDING_DIMENSIONS,
  type PassageSearchResult,
} from "./shared/passages";

// A deterministic bag-of-words embedder stands in for OpenAI: no network,
// and texts sharing words land near each other.
const embedder = vi.hoisted(() => ({
  texts: [] as string[],
  fail: false,
  // Fail every embedding call after this many have succeeded.
  failAfterCalls: Number.POSITIVE_INFINITY,
  calls: 0,
}));

vi.mock("@ai-sdk/openai", () => ({
  openai: {
    embedding: (modelId: string) =>
      new MockEmbeddingModelV4({
        provider: "openai.embedding",
        modelId,
        maxEmbeddingsPerCall: 2048,
        doEmbed: async ({ values }) => {
          if (embedder.fail || embedder.calls >= embedder.failAfterCalls)
            throw new Error("embedding provider unavailable");
          // Bytes bound tokens from above; reject what the provider could.
          if (
            values.some(
              (value) => new TextEncoder().encode(value).length > 8192,
            )
          )
            throw new Error("embedding input exceeds the token limit");
          embedder.calls++;
          embedder.texts.push(...values);
          return {
            embeddings: values.map(embed),
            usage: { tokens: values.join(" ").length },
            warnings: [],
          };
        },
      }),
  },
}));

function embed(text: string): number[] {
  const vector = Array.from({ length: PASSAGE_EMBEDDING_DIMENSIONS }, () => 0);
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    const index = hash % PASSAGE_EMBEDDING_DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
}

// @convex-dev/rag/test ships as TypeScript source, which the root typecheck
// would otherwise compile under this repo's stricter settings. Load it at
// runtime only; vitest still transforms its import.meta.glob.
const RAG_TEST_MODULE = "@convex-dev/rag/test";
const { register: registerRag } = (await import(
  /* @vite-ignore */ RAG_TEST_MODULE
)) as { register: (t: ReturnType<typeof convexTest>) => void };

const BYPASS = "local-source-text-bypass";
const AGENT_SECRET = "local-source-text-secret";

const paragraph = (topic: string, n: number) =>
  `${topic} marker${"x".repeat(n)}. ` +
  `This passage discusses ${topic} in enough detail to stand alone as one chunk of prose for retrieval testing purposes. `.repeat(
    5,
  );
const cymatics = [1, 2, 3].map((n) => paragraph("cymatics", n)).join("\n\n");
const tuning = [1, 2, 3].map((n) => paragraph("tuning", n)).join("\n\n");

afterEach(() => {
  embedder.texts = [];
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers();
  vi.stubEnv("AUTH_BYPASS_ENABLED", "true");
  vi.stubEnv("AUTH_BYPASS_SECRET", BYPASS);
  vi.stubEnv("AGENT_TOOL_SECRET", AGENT_SECRET);
  const t = convexTest(schema, modules);
  registerRag(t);
  await t.mutation(internal.passages.setIndexingEnabled, { enabled: true });
  return t;
}

type T = Awaited<ReturnType<typeof setup>>;

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const row = async (t: T, id: Id<"sources">) => {
  const source = await t.run((ctx) => ctx.db.get("sources", id));
  if (!source) throw new Error("source missing");
  return source;
};

/** Passages of one Source that a search for the topic returns. */
async function searched(t: T, id: Id<"sources">, query: string) {
  // The agent tool's args come from a zod schema at runtime, so its static
  // type names only the transport secret.
  const search: Record<string, unknown> = { query, limit: 5 };
  const result = (await t.action(api.agentTools.searchSourcePassages, {
    agentSecret: AGENT_SECRET,
    ...search,
  })) as PassageSearchResult<Id<"sources">>;
  return result.passages
    .filter((passage) => passage.sourceId === id)
    .map((passage) => passage.text);
}

describe("Source text writes keep passages in step", () => {
  test("blank URL resubmissions keep the saved body, hash and passages", async () => {
    const t = await setup();
    const input = {
      url: "https://example.org/resubmit",
      devBypassSecret: BYPASS,
    };
    const { id } = await t.mutation(api.sources.createFromUrlInput, {
      ...input,
      rawText: cymatics,
    });
    await drain(t);
    const before = await row(t, id);
    const passages = await searched(t, id, "cymatics");
    expect(passages.length).toBeGreaterThan(0);
    const embedded = embedder.texts.length;
    for (const rawText of [undefined, "", " \n\t "]) {
      const result = await t.mutation(api.sources.createFromUrlInput, {
        ...input,
        rawText,
      });
      expect(result).toEqual({ id, created: false, contentChanged: false });
    }
    await drain(t);
    const after = await row(t, id);
    expect(after.rawText).toBe(cymatics);
    expect(after.rawTextSha256).toBe(before.rawTextSha256);
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
    expect(await searched(t, id, "cymatics")).toEqual(passages);
    // Only the search query was embedded again; no passage was re-embedded.
    expect(embedder.texts.slice(embedded)).toEqual(["cymatics"]);
  });

  test("an updateText replacement reindexes; blank updateText is rejected", async () => {
    const t = await setup();
    const { id } = await t.mutation(api.sources.create, {
      type: "url",
      dedupeKey: "url:replace",
      rawText: cymatics,
      devBypassSecret: BYPASS,
    });
    await drain(t);
    const indexed = await row(t, id);
    for (const blank of [
      {},
      { rawText: "" },
      { rawText: " ", transcript: "\n" },
    ])
      await expect(
        t.mutation(api.sources.updateText, {
          id,
          ...blank,
          devBypassSecret: BYPASS,
        }),
      ).rejects.toThrow(/nonblank/);
    expect(await row(t, id)).toEqual(indexed);
    await t.mutation(api.sources.updateText, {
      id,
      rawText: tuning,
      devBypassSecret: BYPASS,
    });
    await drain(t);
    const replaced = await row(t, id);
    expect(replaced.rawText).toBe(tuning);
    expect(replaced.rawTextSha256).not.toBe(indexed.rawTextSha256);
    expect(replaced.updatedAt).toBeGreaterThan(indexed.updatedAt);
    expect(await searched(t, id, "tuning")).not.toEqual([]);
    expect(
      (await searched(t, id, "cymatics")).some((text) =>
        text.includes("cymatics marker"),
      ),
    ).toBe(false);
  });

  test("resetScoutCapture clears the text, its hash and its passages", async () => {
    const t = await setup();
    const agentRunId = await t.run((ctx) =>
      ctx.db.insert("agentRuns", {
        graphName: "source-scout",
        status: "running",
        input: null,
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/wall",
      query: "cymatics",
      rationale: "Thin domain",
      agentRunId,
      rawText: cymatics,
      contentProvider: "crawl4ai",
    });
    await drain(t);
    expect(await searched(t, id, "cymatics")).not.toEqual([]);
    await t.mutation(api.sources.resetScoutCapture, {
      id,
      reason: "Captured a bot wall",
      devBypassSecret: BYPASS,
    });
    await drain(t);
    const reset = await row(t, id);
    expect(reset.rawText).toBeUndefined();
    expect(reset.transcript).toBeUndefined();
    expect(reset.rawTextSha256).toBeUndefined();
    expect(reset).toMatchObject({
      status: "ingested",
      blockedReason: "no_text",
    });
    expect(await searched(t, id, "cymatics")).toEqual([]);
  });
});
