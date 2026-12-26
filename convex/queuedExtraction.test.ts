import { register as registerWorkflow } from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";

const provider = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("./llmNode", () => ({
  generateJson: async (input: { prompt: string }) => {
    provider.prompts.push(input.prompt);
    return {
      json: {
        summary: "ok",
        claims: [],
        compositionParameters: [],
        topics: [],
        openQuestions: [],
      },
    };
  },
}));

const text = `${Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ")}.`;
const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

beforeEach(() => {
  vi.useFakeTimers();
  provider.prompts.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setup() {
  const t = convexTest(schema, modules);
  registerWorkflow(t);
  await t.run(async (ctx) => {
    for (const [clerkUserId, role] of [
      ["writer", "collaborator"],
      ["reader", "follower"],
    ] as const)
      await ctx.db.insert("users", {
        clerkUserId,
        role,
        createdAt: 1,
        updatedAt: 1,
      });
  });
  return {
    t,
    writer: t.withIdentity({ subject: "writer" }),
    drain: () => t.finishAllScheduledFunctions(vi.runAllTimers),
    attempts: () =>
      t.run((ctx) => ctx.db.query("extractionAttempts").collect()),
  };
}

test("a pasted article is extracted once without a service secret", async () => {
  const { writer, drain, attempts } = await setup();
  const submit = () =>
    writer.action(api.sources.createFromUrlAndQueue, {
      url: "https://example.org/a",
      rawText: text,
    });
  expect(await submit()).toMatchObject({ queued: true });
  await drain();
  expect(await submit()).toMatchObject({ queued: false });
  await drain();
  expect(provider.prompts).toHaveLength(1);
  expect(await attempts()).toHaveLength(1);
});

test("a very short paste is marked as missing text, not left waiting", async () => {
  const { t, writer, drain, attempts } = await setup();
  await writer.action(api.sources.createFromUrlAndQueue, {
    url: "https://example.org/short",
    rawText: "Too short to extract.",
  });
  await drain();
  const source = await t.run((ctx) => ctx.db.query("sources").first());
  expect(source).toMatchObject({
    status: "review_needed",
    blockedReason: "no_text",
  });
  expect(await attempts()).toEqual([]);
  expect(provider.prompts).toEqual([]);
});

test("a pasted transcript is extracted without raw text", async () => {
  const { t, writer, drain } = await setup();
  await writer.action(api.sources.createFromYouTubeAndQueue, {
    url: video,
    transcript: text,
  });
  await drain();
  expect(provider.prompts).toHaveLength(1);
  expect(provider.prompts[0]).toContain("word79");
  const source = await t.run((ctx) => ctx.db.query("sources").first());
  expect(source).toMatchObject({ status: "extracted" });
});

test("a manual batch extracts without a service secret", async () => {
  const { t, writer, drain } = await setup();
  await t.run((ctx) =>
    ctx.db.insert("sources", {
      type: "url",
      title: "ready",
      canonicalUrl: "https://example.org/b",
      rawText: text,
      status: "text_ready",
      dedupeKey: "url:b",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await writer.mutation(api.workflows.startBatchExtraction, { limit: 3 });
  await drain();
  expect(provider.prompts).toHaveLength(1);
});

test("a video that still waits for its transcript is left alone", async () => {
  const { t, writer, drain, attempts } = await setup();
  const sourceId = await t.run((ctx) =>
    ctx.db.insert("sources", {
      type: "youtube",
      title: "waiting",
      canonicalUrl: video,
      status: "ingested",
      dedupeKey: "youtube:waiting",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const before = await t.run((ctx) => ctx.db.get(sourceId));
  await writer.mutation(api.workflows.startSingleSourceExtraction, {
    sourceId,
  });
  await drain();
  expect(await t.run((ctx) => ctx.db.get(sourceId))).toEqual(before);
  expect(await attempts()).toEqual([]);
});

test("the public starters still refuse anonymous callers and followers", async () => {
  const { t, drain } = await setup();
  for (const caller of [t, t.withIdentity({ subject: "reader" })])
    await expect(
      caller.mutation(api.workflows.startBatchExtraction, { limit: 1 }),
    ).rejects.toThrow();
  await drain();
  expect(provider.prompts).toEqual([]);
});
