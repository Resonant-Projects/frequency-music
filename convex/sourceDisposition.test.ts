import { convexTest } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  drainSettlements,
  insertCaptureFailure,
  rowOf,
  sourceWithFailedExtraction,
} from "../harness/dispositionFixtures";
import { modules } from "../harness/modules";
import { seed } from "../harness/sourceRecoveryFixtures";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import type { SettableSourceStatus } from "./shared/statuses";
import { asWriter } from "./testHelpers";

// Scheduled jobs stay queued until a test drains the settlement ones.
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  return { t, reader: await asWriter(t, "reader") };
}
type Reader = Awaited<ReturnType<typeof setup>>["reader"];
type Act = (reader: Reader, id: Id<"sources">) => Promise<unknown>;

const setStatus =
  (status: SettableSourceStatus): Act =>
  (reader, id) =>
    reader.mutation(api.sources.updateStatus, { id, status });
const adminSet =
  (status: SettableSourceStatus): Act =>
  (reader, id) =>
    reader.mutation(api.admin.setSourceStatus, { id, status });
const promote =
  (visibility: "followers" | "public"): Act =>
  (reader, id) =>
    reader.mutation(api.sources.setVisibility, { id, visibility });
const adminPromote =
  (visibility: "followers" | "public"): Act =>
  (reader, id) =>
    reader.mutation(api.admin.promoteVisibility, {
      input: { entityType: "sources", id, visibility },
    });
const archive: Act = (reader, id) =>
  reader.mutation(api.sources.archive, { id });
const bulkArchive: Act = (reader, id) =>
  reader.mutation(api.sources.bulkArchive, { ids: [id] });

const DECISIONS: [name: string, act: Act, status: string][] = [
  ["Mark Triaged", setStatus("triaged"), "triaged"],
  ["Reset to text_ready", setStatus("text_ready"), "text_ready"],
  ["Archive", archive, "archived"],
  ["Bulk archive of one Source", bulkArchive, "archived"],
  ["Promote Followers", promote("followers"), "promoted_followers"],
  ["Promote Public", promote("public"), "promoted_public"],
  ["Admin promotion", adminPromote("followers"), "promoted_followers"],
  ["Admin public promotion", adminPromote("public"), "promoted_public"],
  ["Admin, triaged", adminSet("triaged"), "triaged"],
  ["Admin, archived", adminSet("archived"), "archived"],
  ["Admin, ingested", adminSet("ingested"), "ingested"],
];

describe("a decision about a Source", () => {
  for (const open of ["recorded", "needsReview"] as const)
    test.each(DECISIONS)(
      `%s settles a ${open} Extraction failure and releases the hold`,
      async (_name, act, status) => {
        const { t, reader } = await setup();
        const { sourceId, attemptId, failureId } =
          await sourceWithFailedExtraction(t);
        await t.run((ctx) => ctx.db.patch(failureId, { status: open }));

        await act(reader, sourceId);

        expect((await rowOf(t, failureId)).status).toBe("resolved");
        const source = await rowOf(t, sourceId);
        expect(source).toMatchObject({
          status,
          lastExtractionAttemptId: attemptId,
        });
        expect(source.activeExtractionAttemptId).toBeUndefined();
        expect(source.blockedReason).toBeUndefined();
      },
    );

  test("promotion removes the old block and its details", async () => {
    const { t, reader } = await setup();
    const { sourceId } = await sourceWithFailedExtraction(t);
    expect(await rowOf(t, sourceId)).toMatchObject({
      blockedReason: "ai_error",
      blockedDetails: "Extraction failed; recovery pending",
    });
    await promote("followers")(reader, sourceId);
    const source = await rowOf(t, sourceId);
    expect(source.visibility).toBe("followers");
    expect(source.blockedReason).toBeUndefined();
    expect(source.blockedDetails).toBeUndefined();
  });

  test("an archive explanation replaces the old reason and details together", async () => {
    const { t, reader } = await setup();
    const id = await seed(t);
    await reader.mutation(api.sources.archive, { id, reason: "Off topic" });
    const source = await rowOf(t, id);
    expect(source.blockedDetails).toBe("Off topic");
    expect(source.blockedReason).toBeUndefined();
  });

  test("Action Queue dismissal keeps why the text was missing", async () => {
    const { t, reader } = await setup();
    const id = await seed(t);
    await reader.mutation(api.sources.archiveRecoverySource, {
      id,
      expectedUpdatedAt: 2,
    });
    const source = await rowOf(t, id);
    expect(source).toMatchObject({
      status: "archived",
      blockedReason: "no_text",
      blockedDetails: "This video is unavailable",
    });
    // The dismissal record carries the version that archived the Source.
    expect(source.metadata.sourceRecovery.archivedAt).toBe(source.updatedAt);
  });

  test("private visibility changes no disposition and keeps the hold", async () => {
    const { t, reader } = await setup();
    const { sourceId, failureId } = await sourceWithFailedExtraction(t);
    const { updatedAt: _before, ...before } = await rowOf(t, sourceId);
    await reader.mutation(api.sources.setVisibility, {
      id: sourceId,
      visibility: "private",
    });
    await reader.mutation(api.admin.promoteVisibility, {
      input: { entityType: "sources", id: sourceId, visibility: "private" },
    });
    expect(await rowOf(t, sourceId)).toMatchObject(before);
    expect((await rowOf(t, failureId)).status).toBe("recorded");
  });
});

describe("the archive", () => {
  test.each([
    ["Archive", archive],
    ["Bulk archive of one Source", bulkArchive],
    ["updateStatus", setStatus("archived")],
    ["Admin", adminSet("archived")],
  ] as [string, Act][])(
    "%s settles every open capture failure",
    async (_name, act) => {
      const { t, reader } = await setup();
      const id = await seed(t);
      const failures = [
        await insertCaptureFailure(t, "yt:AAAAAAAAAAA"),
        await insertCaptureFailure(t, "yt:AAAAAAAAAAA", {
          operationId: "capture:second",
          status: "recorded",
        }),
        await insertCaptureFailure(t, "yt:AAAAAAAAAAA", {
          operationId: "capture:third",
        }),
      ];
      await act(reader, id);
      await drainSettlements(t);
      for (const failure of failures)
        expect((await rowOf(t, failure)).status).toBe("resolved");
    },
  );

  test("other decisions leave a capture failure open", async () => {
    const { t, reader } = await setup();
    const id = await seed(t);
    const failure = await insertCaptureFailure(t, "yt:AAAAAAAAAAA");
    await promote("followers")(reader, id);
    await drainSettlements(t);
    expect((await rowOf(t, failure)).status).toBe("needsReview");
  });

  test("bulk archive settles many Sources in scheduled jobs", async () => {
    const { t, reader } = await setup();
    const rows = [
      await sourceWithFailedExtraction(t, { dedupeKey: "one" }),
      await sourceWithFailedExtraction(t, {
        dedupeKey: "two",
        rawText: "A second article about resonance and damping. ".repeat(20),
      }),
    ];
    const ids = rows.map((row) => row.sourceId);
    expect(
      await reader.mutation(api.sources.bulkArchive, {
        ids: [...ids, ids[0]!],
      }),
    ).toEqual({ archived: 2 });
    for (const row of rows)
      expect((await rowOf(t, row.failureId)).status).toBe("recorded");
    await drainSettlements(t);
    for (const row of rows)
      expect((await rowOf(t, row.failureId)).status).toBe("resolved");
  });

  test("bulk archive fences an investigation until scheduled settlement runs", async () => {
    const { t, reader } = await setup();
    const { sourceId, failureId } = await sourceWithFailedExtraction(t);
    const agentRunId = await t.run((ctx) =>
      ctx.db.insert("agentRuns", {
        graphName: "failure-investigation",
        status: "running",
        input: {},
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run((ctx) =>
      ctx.db.patch(failureId, {
        status: "investigating",
        investigationRunId: agentRunId,
      }),
    );
    const other = await seed(t, { dedupeKey: "other" });
    await reader.mutation(api.sources.bulkArchive, { ids: [sourceId, other] });

    expect((await rowOf(t, failureId)).status).toBe("investigating");
    expect(
      await t.query(internal.operationFailures.getInvestigation, {
        agentRunId,
      }),
    ).toEqual([]);
    await t.mutation(internal.operationFailures.submitDiagnosis, {
      agentRunId,
      result: { diagnosis: "Stale retry", recover: true },
    });
    expect((await rowOf(t, failureId)).status).toBe("resolved");
  });

  test.each([
    ["updateStatus with the current version", setStatus("review_needed"), true],
    ["Promote Followers", promote("followers"), false],
    ["Admin promotion", adminPromote("public"), false],
  ] as [string, Act, boolean][])(
    "%s cannot take a Source out",
    async (_name, act, versioned) => {
      const { t, reader } = await setup();
      const id = await seed(t, { status: "archived" });
      const before = await rowOf(t, id);
      const attempt = versioned
        ? reader.mutation(api.sources.updateStatus, {
            id,
            status: "review_needed",
            expectedUpdatedAt: before.updatedAt,
          })
        : act(reader, id);
      await expect(attempt).rejects.toThrow(/archived; discard/);
      expect(await rowOf(t, id)).toEqual(before);
    },
  );

  test("the Admin form can take a Source out", async () => {
    const { t, reader } = await setup();
    const id = await seed(t, {
      status: "archived",
      blockedReason: "duplicate",
      blockedDetails: "Same text",
    });
    await adminSet("ingested")(reader, id);
    const source = await rowOf(t, id);
    expect(source.status).toBe("ingested");
    expect(source.blockedReason).toBeUndefined();
    expect(source.blockedDetails).toBeUndefined();
  });
});

describe("the statuses that a person or a script can set", () => {
  test.each(["extracting", "promoted_followers", "promoted_public"] as const)(
    "%s is refused by updateStatus and by Admin",
    async (status) => {
      const { t, reader } = await setup();
      const id = await seed(t);
      const args = { id, status: status as "ingested" };
      await expect(
        reader.mutation(api.sources.updateStatus, args),
      ).rejects.toThrow(/Validator error/);
      await expect(
        reader.mutation(api.admin.setSourceStatus, args),
      ).rejects.toThrow(/Validator error/);
    },
  );

  test("extracted needs a current Extraction", async () => {
    const { t, reader } = await setup();
    const id = await seed(t);
    for (const act of [setStatus("extracted"), adminSet("extracted")])
      await expect(act(reader, id)).rejects.toThrow(/no current Extraction/);

    const reading = {
      sourceId: id,
      summary: "Reading",
      claims: [],
      compositionParameters: [],
      topics: [],
      openQuestions: [],
      confidence: 0.8,
      model: "test",
      promptVersion: "test",
      inputHash: "test",
      createdBy: "system" as const,
      createdAt: 1,
    };
    await t.run((ctx) =>
      ctx.db.insert("extractions", { ...reading, historical: true }),
    );
    await expect(adminSet("extracted")(reader, id)).rejects.toThrow(
      /no current Extraction/,
    );
    await t.run((ctx) => ctx.db.insert("extractions", reading));
    await adminSet("extracted")(reader, id);
    expect((await rowOf(t, id)).status).toBe("extracted");
  });
});

test("Extraction still skips an archived Source quietly", async () => {
  const { t, reader } = await setup();
  const { sourceId, attemptId } = await sourceWithFailedExtraction(t);
  await archive(reader, sourceId);
  const before = await rowOf(t, sourceId);
  expect(
    await t.mutation(internal.extractInternal.beginExtraction, {
      sourceId,
      model: "test",
    }),
  ).toEqual({ skipped: true, reason: "source is archived" });
  await t.mutation(internal.extractInternal.failExtraction, {
    attemptId,
    error: "Late timeout",
  });
  expect(await rowOf(t, sourceId)).toEqual(before);
});
