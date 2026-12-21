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
