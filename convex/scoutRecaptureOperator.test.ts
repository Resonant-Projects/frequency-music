import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import {
  MAX_SCOUT_RECAPTURE_ATTEMPTS,
  SCOUT_RECAPTURE_COOLDOWN_MS,
} from "./scoutRecapture";
import { seedUser } from "./testHelpers";
import { modules } from "../harness/modules";

type T = ReturnType<typeof convexTest>;

const seedRun = (
  t: T,
  status: "queued" | "running" | "completed" | "failed",
  input: unknown,
  timestamps?: { createdAt?: number; startedAt?: number },
) =>
  t.run((ctx) =>
    ctx.db.insert("agentRuns", {
      graphName: "source-scout",
      status,
      input,
      createdAt: timestamps?.createdAt ?? Date.now(),
      ...(timestamps?.startedAt === undefined
        ? {}
        : { startedAt: timestamps.startedAt }),
      updatedAt: Date.now(),
    }),
  );

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("discovery vs recapture attempt accounting and stale fencing", () => {
  test("discovery and recovery runs do not consume recapture budget or impose cooldown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    const discoveryRun = await seedRun(t, "completed", {});
    const recoveryRun = await seedRun(t, "completed", {
      recoveryFailureId: "fake-failure-id",
    });

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/discovery-retried",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });

    // Repeated discovery and recovery failures leave recapture counters untouched.
    for (let i = 0; i < MAX_SCOUT_RECAPTURE_ATTEMPTS + 2; i++) {
      vi.setSystemTime(20_000 + i * 1_000);
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/discovery-retried",
        query: "q",
        rationale: "r",
        agentRunId: i % 2 === 0 ? discoveryRun : recoveryRun,
      });
    }

    const stored = await t.run((ctx) => ctx.db.get(id));
    const scoutedBy = (
      stored?.metadata as { scoutedBy?: Record<string, unknown> }
    )?.scoutedBy;
    expect(scoutedBy).not.toHaveProperty("lastCaptureAttemptAt");
    expect(scoutedBy).not.toHaveProperty("captureAttempts");
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);
  });

  test("stale recapture and no-crawl discovery submissions cannot charge a reset or re-armed Source", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const discoveryRun = await seedRun(t, "running", {}, { createdAt: 10_000 });
    const staleRecaptureRun = await seedRun(
      t,
      "running",
      { mode: "recapture" },
      { createdAt: 15_000, startedAt: 15_000 },
    );

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/race-reset",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
      rawText:
        "Initially captured article text that an operator later resets while a worker is in flight. ".repeat(
          3,
        ),
      contentProvider: "crawl4ai",
    });

    // Operator resets capture at t = 20_000 (after both runs started).
    vi.setSystemTime(20_000);
    await t
      .withIdentity({ subject: "operator" })
      .mutation(api.sources.resetScoutCapture, {
        id,
        reason: "Bad capture",
      });
    const afterReset = await t.run((ctx) => ctx.db.get(id));

    // 1. No-crawl discovery duplicate submission does not charge the reset row.
    vi.setSystemTime(21_000);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/race-reset",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });
    // 2. Recapture run with stale expectedUpdatedAt does not charge the reset row.
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/race-reset",
      query: "q",
      rationale: "r",
      agentRunId: staleRecaptureRun,
      expectedUpdatedAt: 10_000,
    });
    // 3. Legacy recapture worker without expectedUpdatedAt started before reset
    //    is also fenced by resetAt > runStartedAt.
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/race-reset",
      query: "q",
      rationale: "r",
      agentRunId: staleRecaptureRun,
    });

    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);

    // 4. A fresh recapture run started after reset with matching updatedAt DOES charge.
    vi.setSystemTime(25_000);
    const freshRecaptureRun = await seedRun(
      t,
      "running",
      { mode: "recapture" },
      { createdAt: 25_000, startedAt: 25_000 },
    );
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/race-reset",
      query: "q",
      rationale: "r",
      agentRunId: freshRecaptureRun,
      expectedUpdatedAt: afterReset?.updatedAt,
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      metadata: {
        scoutedBy: {
          captureAttempts: 1,
          lastCaptureAttemptRunId: freshRecaptureRun,
        },
      },
    });
  });

  test("counts short-text recapture submissions toward the 3-attempt retry bound", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let now = 100_000;
    vi.setSystemTime(now);
    const t = convexTest(schema, modules);
    const discoveryRun = await seedRun(t, "completed", {});

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/short-stub",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });

    for (let attempt = 1; attempt <= MAX_SCOUT_RECAPTURE_ATTEMPTS; attempt++) {
      const backlog = await t.query(
        internal.sources.listScoutCaptureBacklog,
        {},
      );
      expect(backlog.rows.map((row) => row.id)).toEqual([id]);

      now += 1_000;
      vi.setSystemTime(now);
      const recaptureRun = await seedRun(t, "running", { mode: "recapture" });
      const result = await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/short-stub",
        query: "q",
        rationale: "r",
        rawText: "Too short snippet.",
        contentProvider: "crawl4ai",
        agentRunId: recaptureRun,
        expectedUpdatedAt: backlog.rows[0]?.updatedAt,
      });
      expect(result).toEqual({ id, created: false });
      const stored = await t.run((ctx) => ctx.db.get(id));
      expect(stored).toMatchObject({
        status: "ingested",
        metadata: {
          scoutedBy: {
            captureAttempts: attempt,
            lastCaptureAttemptAt: now,
            lastCaptureAttemptRunId: recaptureRun,
          },
        },
      });
      expect(stored?.rawText).toBeUndefined();

      now += SCOUT_RECAPTURE_COOLDOWN_MS;
      vi.setSystemTime(now);
    }

    // Exhausted after 3 short-text recapture attempts; no longer eligible.
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
    ).toEqual([]);
    await t.mutation(internal.scoutRecapture.enqueueIfNeeded, {});
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("agentRuns")
          .filter((q) => q.eq(q.field("status"), "queued"))
          .collect(),
      ),
    ).toHaveLength(0);
  });

  test("stale-snapshot fence rejects successful recapture enrichment after re-arm or reset", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const operator = t.withIdentity({ subject: "operator" });
    const discoveryRun = await seedRun(t, "completed", {});
    const validText =
      "Measured acoustic plate harmonics and boundary damping across resonance modes. ".repeat(
        3,
      );

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/stale-success",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });

    // Simulate one failed recapture so operator can re-arm.
    vi.setSystemTime(12_000);
    const firstRecapture = await seedRun(
      t,
      "running",
      { mode: "recapture" },
      { createdAt: 12_000, startedAt: 12_000 },
    );
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/stale-success",
      query: "q",
      rationale: "r",
      agentRunId: firstRecapture,
    });
    const beforeRearm = await t.run((ctx) => ctx.db.get(id));

    // In-flight recapture started at 15_000 before operator re-arm at 20_000.
    const inFlightRecapture = await seedRun(
      t,
      "running",
      { mode: "recapture" },
      { createdAt: 15_000, startedAt: 15_000 },
    );
    vi.setSystemTime(20_000);
    await operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
      id,
      reason: "Operator re-armed before stale capture finished",
    });

    // Stale successful capture with old expectedUpdatedAt is rejected.
    vi.setSystemTime(21_000);
    expect(
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/stale-success",
        query: "q",
        rationale: "r",
        rawText: validText,
        contentProvider: "crawl4ai",
        agentRunId: inFlightRecapture,
        expectedUpdatedAt: beforeRearm?.updatedAt,
      }),
    ).toEqual({ id, created: false });

    // Legacy stale successful capture without expectedUpdatedAt is also rejected
    // because rearmedAt (20_000) > runStartedAt (15_000).
    expect(
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/stale-success",
        query: "q",
        rationale: "r",
        rawText: validText,
        contentProvider: "crawl4ai",
        agentRunId: inFlightRecapture,
      }),
    ).toEqual({ id, created: false });

    const stillRearmed = await t.run((ctx) => ctx.db.get(id));
    expect(stillRearmed?.status).toBe("ingested");
    expect(stillRearmed?.rawText).toBeUndefined();
  });

  test("matching expectedUpdatedAt stays fresh even when operator re-armed after the run started", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(10_000);
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const operator = t.withIdentity({ subject: "operator" });
    const discoveryRun = await seedRun(t, "completed", {});

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/mid-run-rearm",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });
    const priorRecapture = await seedRun(t, "completed", { mode: "recapture" });
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/mid-run-rearm",
      query: "q",
      rationale: "r",
      agentRunId: priorRecapture,
    });

    // Long-running recapture run starts at 10_000.
    const activeRun = await seedRun(
      t,
      "running",
      { mode: "recapture" },
      { createdAt: 10_000, startedAt: 10_000 },
    );

    // Operator re-arms at 20_000; worker reads the new backlog snapshot at 21_000.
    vi.setSystemTime(20_000);
    await operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
      id,
      reason: "Re-armed while recapture run was already active",
    });
    vi.setSystemTime(21_000);
    const backlog = await t.query(internal.sources.listScoutCaptureBacklog, {});
    expect(backlog.rows).toHaveLength(1);
    const snapshotVersion = backlog.rows[0]!.updatedAt;

    // Failed capture submitted with matching expectedUpdatedAt MUST be counted
    // even though rearmedAt (20_000) > runStartedAt (10_000).
    vi.setSystemTime(22_000);
    await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/mid-run-rearm",
      query: "q",
      rationale: "r",
      agentRunId: activeRun,
      expectedUpdatedAt: snapshotVersion,
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      status: "ingested",
      metadata: {
        scoutedBy: {
          captureAttempts: 1,
          lastCaptureAttemptAt: 22_000,
          lastCaptureAttemptRunId: activeRun,
        },
      },
    });
  });
});

describe("operator rearmScoutRecapture for never-captured exhausted Sources", () => {
  test("re-arms an exhausted URL-only Scout Source without touching resetScoutCapture safeguards", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let now = 100_000;
    vi.setSystemTime(now);
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const operator = t.withIdentity({ subject: "operator" });
    const discoveryRun = await seedRun(t, "completed", {});

    const { id } = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/outage-exhausted",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
    });

    // Exhaust recapture attempts during a simulated provider outage.
    for (let i = 0; i < MAX_SCOUT_RECAPTURE_ATTEMPTS; i++) {
      now += SCOUT_RECAPTURE_COOLDOWN_MS;
      vi.setSystemTime(now);
      const recaptureRun = await seedRun(t, "completed", { mode: "recapture" });
      await t.mutation(internal.sources.createScoutedSource, {
        url: "https://example.org/outage-exhausted",
        query: "q",
        rationale: "r",
        agentRunId: recaptureRun,
      });
    }
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows,
    ).toEqual([]);

    // resetScoutCapture still refuses never-captured URL-only Sources.
    await expect(
      operator.mutation(api.sources.resetScoutCapture, {
        id,
        reason: "Outage resolved",
      }),
    ).rejects.toThrow("Only an unextracted Source Scout capture");

    // Unauthenticated callers cannot re-arm.
    await expect(
      t.mutation(api.scoutRecapture.rearmScoutRecapture, {
        id,
        reason: "Outage resolved",
      }),
    ).rejects.toThrow();

    // Operator re-arms the exhausted URL-only Source.
    now += 5_000;
    vi.setSystemTime(now);
    expect(
      await operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
        id,
        reason: "Crawl4AI outage resolved",
      }),
    ).toEqual({ rearmed: true });

    const rearmed = await t.run((ctx) => ctx.db.get(id));
    const scoutedBy = (
      rearmed?.metadata as { scoutedBy?: Record<string, unknown> }
    )?.scoutedBy;
    expect(scoutedBy).not.toHaveProperty("lastCaptureAttemptAt");
    expect(scoutedBy).not.toHaveProperty("lastCaptureAttemptRunId");
    expect(scoutedBy).not.toHaveProperty("captureAttempts");
    expect(scoutedBy).toMatchObject({
      rearmedAt: now,
      rearmReason: "Crawl4AI outage resolved",
    });

    // Immediately eligible again in backlog and enqueueIfNeeded.
    expect(
      (await t.query(internal.sources.listScoutCaptureBacklog, {})).rows.map(
        (r) => r.id,
      ),
    ).toEqual([id]);

    // Calling rearmScoutRecapture again on an already-fresh row is an idempotent no-op.
    expect(
      await operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
        id,
        reason: "Duplicate click",
      }),
    ).toEqual({ rearmed: false });
  });

  test("refuses already-captured and non-Scout Sources", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, "operator");
    const operator = t.withIdentity({ subject: "operator" });
    const discoveryRun = await seedRun(t, "completed", {});

    const captured = await t.mutation(internal.sources.createScoutedSource, {
      url: "https://example.org/captured-paper",
      query: "q",
      rationale: "r",
      agentRunId: discoveryRun,
      rawText:
        "Full captured article text that must never be cleared by rearmScoutRecapture. ".repeat(
          3,
        ),
      contentProvider: "crawl4ai",
    });
    await expect(
      operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
        id: captured.id,
        reason: "Should fail",
      }),
    ).rejects.toThrow("URL-only Source Scout Source");

    const manualId = await t.run((ctx) =>
      ctx.db.insert("sources", {
        type: "url",
        canonicalUrl: "https://example.org/manual-url",
        status: "ingested",
        dedupeKey: "url:example.org/manual-url",
        visibility: "private",
        createdBy: "system",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await expect(
      operator.mutation(api.scoutRecapture.rearmScoutRecapture, {
        id: manualId,
        reason: "Should fail",
      }),
    ).rejects.toThrow("URL-only Source Scout Source");
  });
});
