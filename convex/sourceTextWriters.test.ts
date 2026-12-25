import { convexTest } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { modules } from "../harness/modules";
import { body, seed } from "../harness/sourceRecoveryFixtures";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { sha256Hex } from "./passages";
import schema from "./schema";
import { planSourceText } from "./sourceTextStore";
import { seedUser } from "./testHelpers";

// Scheduled passage indexing stays queued: each test compares the job list.
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

type T = ReturnType<typeof convexTest>;

const article = "An article about interval ratios and just tuning. ".repeat(4);
const spoken = "A spoken transcript about overtone singing and drones. ".repeat(
  4,
);

async function stored(t: T, id: Id<"sources">): Promise<Doc<"sources">> {
  const source = await t.run((ctx) => ctx.db.get("sources", id));
  if (!source) throw new Error("source missing");
  return source;
}

const passageJobs = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((job) => job.name.startsWith("passages:"))
      .map((job) => job.args[0]),
  );

const insert = (t: T, extra: Partial<Doc<"sources">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("sources", {
      type: "url",
      dedupeKey: "url:writer",
      status: "text_ready",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 5,
      ...extra,
    }),
  );

const insertRun = (t: T, graphName: string) =>
  t.run((ctx) =>
    ctx.db.insert("agentRuns", {
      graphName,
      status: "running",
      input: null,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

describe("Source text plan", () => {
  test("an explicit clear cannot also replace text", async () => {
    await expect(
      planSourceText(
        { rawText: article },
        { clearText: true, rawText: spoken },
      ),
    ).rejects.toThrow(/cannot also replace/);
  });

  test("an explicit clear with blank fields removes both fields and the hash", async () => {
    const plan = await planSourceText(
      { rawText: article, transcript: spoken, rawTextSha256: "old" },
      { clearText: true, rawText: " " },
    );
    expect(plan).toEqual({
      fields: {
        rawText: undefined,
        transcript: undefined,
        rawTextSha256: undefined,
      },
      changed: true,
      hasText: false,
      suppliesBody: false,
    });
  });
});

describe("Source text writers", () => {
  test("updateText makes the supplied text the whole body and skips unchanged text", async () => {
    vi.setSystemTime(3);
    const t = convexTest(schema, modules);
    await seedUser(t, "writer");
    const writer = t.withIdentity({ subject: "writer" });
    const id = await insert(t, { type: "youtube", rawText: article });
    // Fabric's transcript fetch supplies only the transcript.
    await writer.mutation(api.sources.updateText, { id, transcript: spoken });
    const written = await stored(t, id);
    expect(written.rawText).toBeUndefined();
    expect(written.transcript).toBe(spoken);
    expect(written.rawTextSha256).toBe(await sha256Hex(spoken));
    // A clock behind the stored version still advances it.
    expect(written.updatedAt).toBe(6);
    expect(await passageJobs(t)).toEqual([{ sourceId: id }]);
    await writer.mutation(api.sources.updateText, { id, transcript: spoken });
    expect(await passageJobs(t)).toHaveLength(1);
    expect((await stored(t, id)).updatedAt).toBe(7);
  });

  test("transcript recovery replaces a short article exclusively", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, "reader");
    const id = await seed(t, { rawText: "Sign in", status: "review_needed" });
    await t
      .withIdentity({ subject: "reader" })
      .mutation(api.sources.provideRecoveryText, {
        id,
        expectedUpdatedAt: 2,
        kind: "transcript",
        text: body,
      });
    const recovered = await stored(t, id);
    expect(recovered.rawText).toBeUndefined();
    expect(recovered.transcript).toContain(body.trim());
    expect(recovered.rawTextSha256).toBe(
      await sha256Hex(recovered.transcript!),
    );
    expect(recovered.metadata?.sourceRecovery?.providedAt).toBe(
      recovered.updatedAt,
    );
    expect(await passageJobs(t)).toEqual([{ sourceId: id }]);
  });

  test("a transcript capture replaces a legacy empty article and is the hashed body", async () => {
    const t = convexTest(schema, modules);
    const agentRunId = await insertRun(t, "transcript-capture");
    const id = await insert(t, {
      type: "youtube",
      dedupeKey: "yt:AAAAAAAAAAA",
      canonicalUrl: "https://www.youtube.com/watch?v=AAAAAAAAAAA",
      status: "ingested",
      rawText: "",
    });
    await t.mutation(internal.transcriptCapture.recordTranscriptCapture, {
      sourceId: id,
      agentRunId,
      outcome: "captured",
      transcript: `  ${spoken}`,
      model: "whisper",
    });
    const captured = await stored(t, id);
    expect(captured.rawText).toBeUndefined();
    expect(captured.transcript).toBe(spoken.trim());
    expect(captured.rawTextSha256).toBe(await sha256Hex(spoken.trim()));
    expect(captured.status).toBe("text_ready");
    expect(await passageJobs(t)).toEqual([{ sourceId: id }]);
  });

  test("a PDF capture stores the trimmed text and its hash", async () => {
    const t = convexTest(schema, modules);
    const id = await insert(t, {
      type: "pdf",
      dedupeKey: "pdf:writer",
      canonicalUrl: "https://example.org/paper.pdf",
      status: "ingested",
      metadata: {
        pdfCapture: {
          state: "parsing",
          seq: 1,
          tries: 1,
          provider: "firecrawl",
          endpoint: "scrape",
        },
      },
    });
    await t.mutation(internal.pdfCapture.recordPdfCapture, {
      sourceId: id,
      seq: 1,
      outcome: "captured",
      text: `${article}\n`,
    });
    const captured = await stored(t, id);
    expect(captured.rawText).toBe(article.trim());
    expect(captured.rawTextSha256).toBe(await sha256Hex(article.trim()));
    expect(captured.metadata?.pdfCapture?.state).toBe("captured");
    expect(await passageJobs(t)).toEqual([{ sourceId: id }]);
  });

  test("a Scout capture of a reset URL-only Source stores its text once", async () => {
    const t = convexTest(schema, modules);
    const agentRunId = await insertRun(t, "source-scout");
    const input = {
      url: "https://example.org/scouted",
      query: "tuning",
      rationale: "Thin domain",
      agentRunId,
    };
    const { id } = await t.mutation(
      internal.sources.createScoutedSource,
      input,
    );
    expect(await passageJobs(t)).toEqual([]);
    const enriched = await t.mutation(internal.sources.createScoutedSource, {
      ...input,
      rawText: article,
      contentProvider: "crawl4ai",
    });
    expect(enriched).toEqual({ id, created: false, enriched: true });
    const captured = await stored(t, id);
    expect(captured.rawTextSha256).toBe(await sha256Hex(article));
    expect(captured.status).toBe("text_ready");
    expect(await passageJobs(t)).toEqual([{ sourceId: id }]);
  });
});

describe("blank Fabric refreshes", () => {
  for (const type of ["url", "youtube"] as const)
    test(`a blank ${type} response blocks only a Source without text`, async () => {
      const t = convexTest(schema, modules);
      await seedUser(t, "writer");
      const writer = t.withIdentity({ subject: "writer" });
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(
          async () =>
            new Response(
              type === "url" ? "  " : JSON.stringify({ transcript: [] }),
            ),
        );
      try {
        for (const hasText of [true, false]) {
          const id = await insert(t, {
            type,
            dedupeKey: `${type}:refresh-${hasText}`,
            canonicalUrl:
              type === "url"
                ? "https://example.org/article"
                : "https://youtu.be/AAAAAAAAAAA",
            status: hasText ? "extracted" : "ingested",
            ...(hasText && {
              ...(type === "url"
                ? { rawText: article }
                : { transcript: spoken }),
              rawTextSha256: await sha256Hex(type === "url" ? article : spoken),
            }),
          });
          const before = await stored(t, id);
          const result = await writer.action(
            type === "url"
              ? api.fabric.fetchArticleForSource
              : api.fabric.fetchTranscriptForSource,
            { sourceId: id },
          );
          expect(result.success).toBe(false);
          const after = await stored(t, id);
          if (hasText) expect(after).toEqual(before);
          else
            expect(after).toMatchObject({
              status: "review_needed",
              blockedReason: "no_text",
            });
          expect(await passageJobs(t)).toEqual([]);
        }
      } finally {
        fetchMock.mockRestore();
      }
    });
});
