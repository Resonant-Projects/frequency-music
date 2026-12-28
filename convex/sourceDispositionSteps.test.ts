import { convexTest, type TestConvex } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  rowOf,
  sourceWithFailedExtraction,
} from "../harness/dispositionFixtures";
import { modules } from "../harness/modules";
import { body, seed } from "../harness/sourceRecoveryFixtures";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { upsertExternalSource } from "./externalSource";
import schema from "./schema";
import { advanceDisposition } from "./sourceDisposition";
import { asWriter } from "./testHelpers";

// Scheduled passage indexing stays queued.
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

const setup = () =>
  convexTest({ schema, modules, transactionLimits: true }) as TestConvex<
    typeof schema
  >;
type TestBackend = ReturnType<typeof setup>;

const corrected = `Corrected capture. ${body}`;
const deliver = (rawText: string) => (t: TestBackend, id: Id<"sources">) =>
  t.run(async (ctx) => {
    const { dedupeKey } = (await ctx.db.get(id))!;
    return await upsertExternalSource(ctx, {
      dedupeKey,
      type: "youtube",
      rawText,
    });
  });
const updateText = async (t: TestBackend, id: Id<"sources">) =>
  (await asWriter(t, "reader")).mutation(api.sources.updateText, {
    id,
    rawText: corrected,
  });

describe("new text", () => {
  test.each([
    ["updateText", updateText],
    ["an external delivery", deliver(corrected)],
  ])(
    "%s clears a block of any reason and leaves the Extraction to finish",
    async (_name, act) => {
      const t = setup();
      const { sourceId, attemptId, failureId } =
        await sourceWithFailedExtraction(t);
      const before = await rowOf(t, sourceId);
      const failure = await rowOf(t, failureId);
      expect(before).toMatchObject({
        status: "review_needed",
        blockedReason: "ai_error",
        blockedDetails: "Extraction failed; recovery pending",
        activeExtractionAttemptId: attemptId,
      });

      await act(t, sourceId);

      const after = await rowOf(t, sourceId);
      expect(after).toMatchObject({
        status: "text_ready",
        rawText: corrected,
        activeExtractionAttemptId: attemptId,
      });
      expect(after.blockedReason).toBeUndefined();
      expect(after.blockedDetails).toBeUndefined();
      expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
      expect(await rowOf(t, failureId)).toEqual(failure);
    },
  );

  test("a delivery that repeats the stored text keeps the block", async () => {
    const t = setup();
    const { sourceId } = await sourceWithFailedExtraction(t);
    // Extraction hashes legacy text as it reads it, so store the hash first.
    await updateText(t, sourceId);
    await t.run((ctx) =>
      ctx.db.patch("sources", sourceId, {
        status: "review_needed",
        blockedReason: "ai_error",
        blockedDetails: "Timeout",
      }),
    );
    const result = await deliver(corrected)(t, sourceId);
    expect(result.contentChanged).toBe(false);
    expect(await rowOf(t, sourceId)).toMatchObject({
      status: "review_needed",
      blockedReason: "ai_error",
      blockedDetails: "Timeout",
    });
  });
});

describe("a pipeline step", () => {
  test.each([
    { to: "text_ready", text: { rawText: corrected, exclusive: true } },
    { to: "ingested", clearText: true },
    { to: "review_needed", block: { reason: "no_text" } },
  ] as const)("$to leaves an archived Source untouched", async (step) => {
    const t = setup();
    const id = await seed(t, { status: "archived", rawText: body });
    const before = await rowOf(t, id);
    const moved = await t.run((ctx) =>
      advanceDisposition(ctx, before, {
        ...step,
        alongside: () => ({ title: "Changed" }),
      }),
    );
    expect(moved).toBe(false);
    expect(await rowOf(t, id)).toEqual(before);
  });

  test("writes its other fields in the version it gives them", async () => {
    const t = setup();
    const id = await seed(t);
    const before = await rowOf(t, id);
    const moved = await t.run((ctx) =>
      advanceDisposition(ctx, before, {
        to: "ingested",
        alongside: (version) => ({ metadata: { stampedAt: version } }),
      }),
    );
    expect(moved).toBe(true);
    const after = await rowOf(t, id);
    expect(after.status).toBe("ingested");
    expect(after.blockedReason).toBeUndefined();
    expect(after.blockedDetails).toBeUndefined();
    expect(after.metadata.stampedAt).toBe(after.updatedAt);
  });
});
