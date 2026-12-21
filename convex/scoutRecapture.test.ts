import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { api, internal } from "./_generated/api";
import crons from "./crons";
import schema from "./schema";
import {
  MAX_RECAPTURE_SCAN_PAGES,
  MAX_SCOUT_RECAPTURE_ATTEMPTS,
  SCOUT_RECAPTURE_COOLDOWN_MS,
  SCOUT_RECAPTURE_CURSOR_KEY,
} from "./scoutRecapture";
import { seedUser } from "./testHelpers";
import { modules } from "../harness/modules";

type T = ReturnType<typeof convexTest>;

const seedRun = (
  t: T,
  status: "queued" | "running" | "completed" | "failed" = "completed",
  graphName = "source-scout",
  input: unknown = {},
) =>
  t.run((ctx) =>
    ctx.db.insert("agentRuns", {
      graphName,
      status,
      input,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );

const listScoutRuns = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query("agentRuns")
      .filter((q) => q.eq(q.field("graphName"), "source-scout"))
      .collect(),
  );

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("Source Scout capture backlog", () => {
  test("pages Scout URL-only Sources awaiting capture, least recently tried first", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000);
    const t = convexTest(schema, modules);
    const discoveryRunId = await seedRun(t, "running", "source-scout", null);
    const recaptureRunId = await seedRun(t, "running", "source-scout", {
      mode: "recapture",
    });
    const older = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/walled-older",
      title: "Older",
      query: "measured resonance",
      rationale: "Thin domain",
      agentRunId: discoveryRunId,
    });
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/captured",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRunId,
      rawText:
        "Measured resonance of a free plate excited at 440 Hz, with nodal lines traced by sand. ".repeat(
          3,
        ),
      contentProvider: "crawl4ai",
    });
    const newer = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/walled-newer",
      query: "q2",
      rationale: "r2",
      agentRunId: discoveryRunId,
    });
    const first = await t.query(internal.sources.listScoutCaptureBacklog, {});
    expect(first.isDone).toBe(true);
    expect(first.rows).toEqual([
      {
        id: older.id,
        url: "https://example.org/walled-older",
        title: "Older",
        query: "measured resonance",
        rationale: "Thin domain",
        updatedAt: expect.any(Number),
      },
      expect.objectContaining({ id: newer.id, updatedAt: expect.any(Number) }),
    ]);

    // A failed recapture attempt cools down, then moves behind untried Sources.
    vi.setSystemTime(5_000);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/walled-older",
      query: "measured resonance",
      rationale: "Thin domain",
      agentRunId: recaptureRunId,
      expectedUpdatedAt: first.rows[0]?.updatedAt,
    });
    vi.setSystemTime(5_000 + SCOUT_RECAPTURE_COOLDOWN_MS);
    const after = await t.query(internal.sources.listScoutCaptureBacklog, {});
    expect(after.rows.map((row) => row.id)).toEqual([newer.id, older.id]);
    expect(await t.run((ctx) => ctx.db.get(older.id))).toMatchObject({
      status: "ingested",
      metadata: {
        scoutedBy: {
          lastCaptureAttemptRunId: recaptureRunId,
          captureAttempts: 1,
        },
      },
    });
  });
});

describe("scheduled source-scout recapture cron", () => {
  test("registers a weekly recapture cron offset from Wednesday discovery", () => {
    const job = crons.crons["enqueue-source-scout-recapture"];
    expect(job).toBeDefined();
    expect(job?.name).toMatch(/^scoutRecapture(\.js)?:enqueueIfNeeded$/);
    expect(job?.schedule).toEqual({
      type: "weekly",
      dayOfWeek: "tuesday",
      hourUTC: 16,
      minuteUTC: 0,
    });
    expect(job?.args).toEqual([{}]);
  });

  test("enqueues source-scout recapture mode when eligible URL-only Scout Sources exist and no source-scout run is active", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    const completedRun = await seedRun(t, "completed", "source-scout");
    await seedRun(t, "failed", "source-scout");
    await seedRun(t, "running", "evidence-hunter");

    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/oa-paper",
      title: "Stranded OA Paper",
      query: "acoustic resonance",
      rationale: "Thin domain",
      agentRunId: completedRun,
    });

    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    const queued = (await listScoutRuns(t)).filter(
      (run) => run.status === "queued",
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      graphName: "source-scout",
      status: "queued",
      input: { mode: "recapture" },
    });

    // A second tick while the recapture run is queued is a no-op.
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(1);
  });

  test("no-ops when no eligible URL-only Scout Source awaits capture", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);

    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(await listScoutRuns(t)).toHaveLength(0);

    const priorRun = await seedRun(t, "completed", "source-scout");
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/already-captured",
      query: "q",
      rationale: "r",
      agentRunId: priorRun,
      rawText:
        "Measured plate resonance modes and damping coefficients across frequencies. ".repeat(
          4,
        ),
      contentProvider: "crawl4ai",
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("sources", {
        type: "url",
        canonicalUrl: "https://example.org/manual-url",
        status: "ingested",
        dedupeKey: "url:example.org/manual-url",
        visibility: "private",
        createdBy: "system",
        createdAt: 10_000,
        updatedAt: 10_000,
      });
      await ctx.db.insert("sources", {
        type: "youtube",
        canonicalUrl: "https://www.youtube.com/watch?v=AAAAAAAAAAA",
        status: "ingested",
        dedupeKey: "yt:AAAAAAAAAAA",
        visibility: "private",
        createdBy: "system",
        createdAt: 10_000,
        updatedAt: 10_000,
      });
    });

    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(0);
  });

  test.each(["queued", "running"] as const)(
    "no-ops when any source-scout run is already %s",
    async (activeStatus) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(10_000);
      const t = convexTest(schema, modules);
      const activeRun = await seedRun(t, activeStatus, "source-scout", {});
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/stranded-paper",
        query: "q",
        rationale: "r",
        agentRunId: activeRun,
      });

      await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
      const runs = await listScoutRuns(t);
      expect(runs).toHaveLength(1);
      expect(runs[0]?._id).toBe(activeRun);
    },
  );

  test("respects cooldown and retry bounds consistently across enqueueIfNeeded and listScoutCaptureBacklog", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let now = 1_000_000;
    vi.setSystemTime(now);
    const t = convexTest(schema, modules);
    const discoveryRun = await seedRun(t, "completed", "source-scout", {});

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/permanently-walled",
      title: "Walled Paper",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });

    for (let attempt = 1; attempt <= MAX_SCOUT_RECAPTURE_ATTEMPTS; attempt++) {
      const before = await t.query(
        internal.sources.listScoutCaptureBacklog,
        {},
      );
      expect(before.rows.map((row) => row.id)).toEqual([id]);

      now += 1_000;
      vi.setSystemTime(now);
      const recaptureRun = await seedRun(t, "completed", "source-scout", {
        mode: "recapture",
      });
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/permanently-walled",
        query: "q",
        rationale: "r",
        agentRunId: recaptureRun,
        expectedUpdatedAt: before.rows[0]?.updatedAt,
      });
      const stored = await t.run((ctx) => ctx.db.get(id));
      expect(stored?.metadata).toMatchObject({
        scoutedBy: {
          lastCaptureAttemptAt: now,
          lastCaptureAttemptRunId: recaptureRun,
          captureAttempts: attempt,
        },
      });

      vi.setSystemTime(now + SCOUT_RECAPTURE_COOLDOWN_MS - 1);
      expect(
        (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
      ).toEqual([]);
      await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
      expect(
        (await listScoutRuns(t)).filter((run) => run.status === "queued"),
      ).toHaveLength(0);

      now += SCOUT_RECAPTURE_COOLDOWN_MS;
      vi.setSystemTime(now);
    }

    // After MAX_SCOUT_RECAPTURE_ATTEMPTS failures, even 30 days later the
    // Source stays excluded so it never re-triggers recapture endlessly.
    vi.setSystemTime(now + 30 * 24 * 60 * 60 * 1000);
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
    ).toEqual([]);
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(0);
  });

  test("counts legacy lastCaptureAttemptAt rows without captureAttempts as one attempt", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const failedAt = 500_000;
    vi.setSystemTime(failedAt);
    const t = convexTest(schema, modules);
    const recaptureRun = await seedRun(t, "completed", "source-scout", {
      mode: "recapture",
    });

    const id = await t.run((ctx) =>
      ctx.db.insert("sources", {
        type: "url",
        canonicalUrl: "https://example.org/legacy-failed",
        status: "ingested",
        dedupeKey: "url:example.org/legacy-failed",
        visibility: "private",
        createdBy: "system",
        createdAt: failedAt - 10_000,
        updatedAt: failedAt,
        metadata: {
          scoutedBy: {
            agentRunId: recaptureRun,
            query: "q",
            rationale: "r",
            lastCaptureAttemptAt: failedAt,
            lastCaptureAttemptRunId: recaptureRun,
          },
        },
      }),
    );

    vi.setSystemTime(failedAt + SCOUT_RECAPTURE_COOLDOWN_MS - 1);
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
    ).toEqual([]);

    vi.setSystemTime(failedAt + SCOUT_RECAPTURE_COOLDOWN_MS);
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/legacy-failed",
      query: "q",
      rationale: "r",
      agentRunId: recaptureRun,
      expectedUpdatedAt: failedAt,
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      metadata: { scoutedBy: { captureAttempts: 2 } },
    });
  });

  test("resetScoutCapture clears prior attempt bounds so a reset Source is immediately eligible", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const scoutRun = await seedRun(t, "completed", "source-scout");

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/bad-capture",
      query: "q",
      rationale: "r",
      agentRunId: scoutRun,
      rawText:
        "Substantive looking placeholder capture that an operator later decides to reset for recapture. ".repeat(
          4,
        ),
      contentProvider: "crawl4ai",
    });
    await t.run(async (ctx) => {
      const doc = await ctx.db.get(id);
      const metadata = (doc?.metadata ?? {}) as {
        scoutedBy?: Record<string, unknown>;
      };
      await ctx.db.patch(id, {
        metadata: {
          ...metadata,
          scoutedBy: {
            ...metadata.scoutedBy,
            lastCaptureAttemptAt: 1_000_000,
            lastCaptureAttemptRunId: scoutRun,
            captureAttempts: MAX_SCOUT_RECAPTURE_ATTEMPTS,
          },
        },
      });
    });

    await t
      .withIdentity({ subject: "operator" })
      .mutation(api.sources.resetScoutCapture, {
        id,
        reason: "Bad capture needs fresh crawl",
      });

    const reset = await t.run((ctx) => ctx.db.get(id));
    const scoutedBy = (
      reset?.metadata as { scoutedBy?: Record<string, unknown> }
    )?.scoutedBy;
    expect(scoutedBy).not.toHaveProperty("lastCaptureAttemptAt");
    expect(scoutedBy).not.toHaveProperty("lastCaptureAttemptRunId");
    expect(scoutedBy).not.toHaveProperty("captureAttempts");
    expect(scoutedBy?.resetAt).toBeGreaterThanOrEqual(1_000_000);
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);
  });

  test("stops at MAX_RECAPTURE_SCAN_PAGES without active runs and creates neither a run nor a continuation", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    const completedRun = await seedRun(t, "completed", "source-scout");
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/page-one-eligible",
      query: "q",
      rationale: "r",
      agentRunId: completedRun,
    });

    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {
      pagesScanned: MAX_RECAPTURE_SCAN_PAGES,
    });

    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(0);
    expect(
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    ).toHaveLength(0);
  });

  test("persists scan cursor across ticks, hands backlogCursor to worker, and wraps after the tail", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const t = convexTest({ schema, modules, transactionLimits: true });
    const completedRun = await seedRun(t, "completed", "source-scout");

    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("sources", {
          type: "url",
          canonicalUrl: `https://example.org/non-scout-${i}`,
          status: "ingested",
          dedupeKey: `url:example.org/non-scout-${i}`,
          visibility: "private",
          createdBy: "system",
          createdAt: 1_000 + i,
          updatedAt: 1_000 + i,
        });
      }
    });
    vi.setSystemTime(20_000);
    const { id: pageTwoId } = await t.mutation(
      internal.sources.createScoutedSource,
      {
        url: "https://example.org/page-two-scout",
        query: "q",
        rationale: "r",
        agentRunId: completedRun,
      },
    );

    // Hitting the final page of the 25-page budget persists continueCursor instead
    // of scheduling page 26, so the next weekly tick resumes at page 2.
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {
      pagesScanned: MAX_RECAPTURE_SCAN_PAGES - 1,
    });
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(0);
    expect(
      await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    ).toHaveLength(0);
    const savedCursor = await t.query(internal.settings.get, {
      key: SCOUT_RECAPTURE_CURSOR_KEY,
    });
    expect(savedCursor).toBeTruthy();

    // Next weekly cron tick ({}) resumes from savedCursor, finds the page-2
    // Source, and passes backlogCursor to the worker.
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    const queued = (await listScoutRuns(t)).filter(
      (run) => run.status === "queued",
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.input).toEqual({
      mode: "recapture",
      backlogCursor: savedCursor,
    });
    const workerPage = await t.query(internal.sources.listScoutCaptureBacklog, {
      cursor: savedCursor,
    });
    expect(workerPage.rows.map((row) => row.id)).toEqual([pageTwoId]);

    // Once that page-2 Source is captured and the run completes, the next tick
    // reaches the tail, clears the saved cursor, and wraps once to page 1.
    await t.run(async (ctx) => {
      await ctx.db.patch(queued[0]!._id, { status: "completed" });
      await ctx.db.patch(pageTwoId, { status: "text_ready", rawText: "x" });
    });
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      await t.query(internal.settings.get, { key: SCOUT_RECAPTURE_CURSOR_KEY }),
    ).toBe("");
    const wrappedCall = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").order("desc").first(),
    );
    expect(wrappedCall?.args[0]).toEqual({
      cursor: null,
      pagesScanned: 1,
      wrapped: true,
    });
  });
});
