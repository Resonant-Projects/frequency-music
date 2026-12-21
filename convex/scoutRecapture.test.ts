import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { api, internal } from "./_generated/api";
import crons from "./crons";
import schema from "./schema";
import {
  MAX_RECAPTURE_SCAN_PAGES,
  MAX_SCOUT_RECAPTURE_ATTEMPTS,
  SCOUT_RECAPTURE_COOLDOWN_MS,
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
    const agentRunId = await seedRun(t, "running", "source-scout", null);
    const older = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/walled-older",
      title: "Older",
      query: "measured resonance",
      rationale: "Thin domain",
      agentRunId,
    });
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/captured",
      query: "q",
      rationale: "r",
      agentRunId,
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
      agentRunId,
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
      },
      expect.objectContaining({ id: newer.id }),
    ]);

    // A failed capture attempt cools down, then moves behind untried Sources.
    vi.setSystemTime(5_000);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/walled-older",
      query: "measured resonance",
      rationale: "Thin domain",
      agentRunId,
    });
    vi.setSystemTime(5_000 + SCOUT_RECAPTURE_COOLDOWN_MS);
    const after = await t.query(internal.sources.listScoutCaptureBacklog, {});
    expect(after.rows.map((row) => row.id)).toEqual([newer.id, older.id]);
    expect(await t.run((ctx) => ctx.db.get(older.id))).toMatchObject({
      status: "ingested",
      metadata: {
        scoutedBy: { lastCaptureAttemptRunId: agentRunId, captureAttempts: 1 },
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

    // Completely empty backlog.
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(await listScoutRuns(t)).toHaveLength(0);

    const priorRun = await seedRun(t, "completed", "source-scout");
    // Captured Scout Source (text_ready) does not qualify.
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
    // Non-scout ingested URL Source and YouTube Source do not qualify.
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
    const scoutRun = await seedRun(t, "completed", "source-scout");

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/permanently-walled",
      title: "Walled Paper",
      query: "q",
      rationale: "r",
      agentRunId: scoutRun,
    });

    for (let attempt = 1; attempt <= MAX_SCOUT_RECAPTURE_ATTEMPTS; attempt++) {
      // Eligible before this attempt fails.
      const before = await t.query(
        internal.sources.listScoutCaptureBacklog,
        {},
      );
      expect(before.rows.map((row) => row.id)).toEqual([id]);

      // Record a failed capture attempt via createScoutedSource.
      now += 1_000;
      vi.setSystemTime(now);
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/permanently-walled",
        query: "q",
        rationale: "r",
        agentRunId: scoutRun,
      });
      const stored = await t.run((ctx) => ctx.db.get(id));
      expect(stored?.metadata).toMatchObject({
        scoutedBy: {
          lastCaptureAttemptAt: now,
          lastCaptureAttemptRunId: scoutRun,
          captureAttempts: attempt,
        },
      });

      // Immediately after failure (and just before cooldown expiry), both
      // listScoutCaptureBacklog and enqueueIfNeeded skip the Source.
      vi.setSystemTime(now + SCOUT_RECAPTURE_COOLDOWN_MS - 1);
      expect(
        (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
      ).toEqual([]);
      await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
      expect(
        (await listScoutRuns(t)).filter((run) => run.status === "queued"),
      ).toHaveLength(0);

      // Advance past cooldown for the next tick.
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
    const scoutRun = await seedRun(t, "completed", "source-scout");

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
            agentRunId: scoutRun,
            query: "q",
            rationale: "r",
            lastCaptureAttemptAt: failedAt,
            lastCaptureAttemptRunId: scoutRun,
          },
        },
      }),
    );

    // Still in cooldown right after failedAt.
    vi.setSystemTime(failedAt + SCOUT_RECAPTURE_COOLDOWN_MS - 1);
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
    ).toEqual([]);

    // Eligible once cooldown elapses; next failure increments from 1 to 2.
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
      agentRunId: scoutRun,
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
    // Simulate prior failed attempts retained in metadata before capture.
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
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);
  });

  test("scans across pages past ineligible ingested URLs and respects the page scan budget", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const t = convexTest({ schema, modules, transactionLimits: true });
    const scoutRun = await seedRun(t, "completed", "source-scout");

    // Fill page 1 with 205 non-scout ingested URL Sources.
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
    // Place one eligible Scout Source on page 2.
    vi.setSystemTime(20_000);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/page-two-scout",
      query: "q",
      rationale: "r",
      agentRunId: scoutRun,
    });

    // First page schedules a continuation rather than enqueuing prematurely.
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(0);
    const continuation = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").order("desc").first(),
    );
    expect(continuation?.name).toMatch(
      /^scoutRecapture(\.js)?:enqueueIfNeeded$/,
    );
    expect(continuation?.args[0]).toMatchObject({ pagesScanned: 1 });

    // Running the continuation finds the page-2 Scout Source and enqueues.
    await t.mutation(
      internal.scoutRecapture.enqueueIfNeeded,
      continuation!.args[0],
    );
    expect(
      (await listScoutRuns(t)).filter((run) => run.status === "queued"),
    ).toHaveLength(1);

    // Passing pagesScanned >= MAX_RECAPTURE_SCAN_PAGES stops cleanly.
    const beforeScheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {
      pagesScanned: MAX_RECAPTURE_SCAN_PAGES,
    });
    const afterScheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(afterScheduled).toHaveLength(beforeScheduled.length);
  });
});
