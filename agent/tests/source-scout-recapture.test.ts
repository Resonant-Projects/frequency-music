import { describe, expect, test, vi } from "vite-plus/test";
import {
  INGEST_CONCURRENCY,
  MAX_INGESTS_PER_RUN,
  MAX_PREFLIGHT_URLS,
  MAX_RECAPTURES_PER_RUN,
  RECAPTURE_CONCURRENCY,
} from "../src/graphs/source-scout/config";
import {
  createIngestSourcesNode,
  createRecaptureSourcesNode,
} from "../src/graphs/source-scout/nodes";
import type { ScoutJudgment } from "../src/state/sourceScoutState";

const judged = (index: number): ScoutJudgment => ({
  searchHit: {
    query: {
      query: `query ${index}`,
      targetGap: `thin-domain:gap-${index}`,
      rationale: `rationale ${index}`,
    },
    result: {
      title: `Paper ${index}`,
      url: `https://example.org/paper-${index}`,
      snippet: "snippet",
    },
  },
  verdict: {
    kind: "source",
    targetGap: `thin-domain:gap-${index}`,
    relevanceNote: `Relevant ${index}`,
  },
});

describe("source-scout recapture handoff and raised per-run caps", () => {
  test("exposes raised bounded discovery and recapture caps", () => {
    expect(MAX_INGESTS_PER_RUN).toBe(15);
    expect(INGEST_CONCURRENCY).toBe(4);
    expect(MAX_PREFLIGHT_URLS).toBe(50);
    expect(MAX_RECAPTURES_PER_RUN).toBe(100);
    expect(RECAPTURE_CONCURRENCY).toBe(4);
  });

  test("starts recapture from backlogCursor and forwards expectedUpdatedAt to intake", async () => {
    const callTool = vi.fn(async (name: string) => {
      if (name === "listScoutCaptureBacklog") {
        return {
          isDone: true,
          continueCursor: "end",
          rows: [
            {
              id: "source-26",
              url: "https://example.org/page-26",
              title: "Page 26 Paper",
              query: "acoustics",
              rationale: "Thin domain",
              updatedAt: 123_456,
            },
          ],
        };
      }
      if (name === "ingestScoutedSource") {
        return { id: "source-26", created: false };
      }
      return { ok: true };
    });

    const update = await createRecaptureSourcesNode(
      callTool,
      async () => null,
    )({
      agentRunId: "run-recapture",
      backlogCursor: "cursor-page-26",
    });

    expect(callTool).toHaveBeenCalledWith("listScoutCaptureBacklog", {
      cursor: "cursor-page-26",
    });
    expect(callTool).toHaveBeenCalledWith("ingestScoutedSource", {
      url: "https://example.org/page-26",
      title: "Page 26 Paper",
      query: "acoustics",
      rationale: "Thin domain",
      agentRunId: "run-recapture",
      expectedUpdatedAt: 123_456,
    });
    expect(update.recaptureAttempted).toBe(1);
  });

  test("treats short crawled text during recapture as a failed attempt instead of sending invalid rawText", async () => {
    const callTool = vi.fn(async (name: string) => {
      if (name === "listScoutCaptureBacklog") {
        return {
          isDone: true,
          continueCursor: "end",
          rows: [
            {
              id: "source-short",
              url: "https://example.org/short",
              query: "acoustics",
              rationale: "Thin domain",
              updatedAt: 5_000,
            },
          ],
        };
      }
      if (name === "ingestScoutedSource") {
        return { id: "source-short", created: false };
      }
      return { ok: true };
    });

    const update = await createRecaptureSourcesNode(callTool, async () => ({
      text: "Too short snippet.",
      provider: "crawl4ai" as const,
    }))({ agentRunId: "run-recapture" });

    expect(callTool).toHaveBeenCalledWith("ingestScoutedSource", {
      url: "https://example.org/short",
      query: "acoustics",
      rationale: "Thin domain",
      agentRunId: "run-recapture",
      expectedUpdatedAt: 5_000,
    });
    expect(update.captureFailureCount).toBe(1);
  });

  test("caps recapture at MAX_RECAPTURES_PER_RUN (100) while bounding concurrency", async () => {
    let active = 0;
    let peak = 0;
    const callTool = vi.fn(async (name: string) => {
      if (name === "listScoutCaptureBacklog") {
        return {
          isDone: true,
          continueCursor: "end",
          rows: Array.from(
            { length: MAX_RECAPTURES_PER_RUN + 20 },
            (_, index) => ({
              id: `src-${index}`,
              url: `https://example.org/backlog-${index}`,
              query: "q",
              rationale: "r",
              updatedAt: 1_000 + index,
            }),
          ),
        };
      }
      if (name === "ingestScoutedSource") {
        return { id: "src", created: false };
      }
      return { ok: true };
    });
    const crawl = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return null;
    });

    const update = await createRecaptureSourcesNode(
      callTool,
      crawl,
    )({ agentRunId: "run-recapture" });

    expect(update.recaptureAttempted).toBe(MAX_RECAPTURES_PER_RUN);
    expect(crawl).toHaveBeenCalledTimes(MAX_RECAPTURES_PER_RUN);
    expect(peak).toBeLessThanOrEqual(RECAPTURE_CONCURRENCY);
  });

  test("ingests up to MAX_INGESTS_PER_RUN (15) while bounding discovery crawl concurrency", async () => {
    let active = 0;
    let peak = 0;
    let writes = 0;
    const callTool = vi.fn(async (name: string) => {
      if (name === "findExistingSourceUrls") return [];
      if (name === "ingestScoutedSource") {
        writes += 1;
        return { id: `src-${writes}`, created: true };
      }
      return { ok: true };
    });
    const crawl = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return {
        text: "Measured harmonic modes of a circular membrane across frequencies. ".repeat(
          3,
        ),
        provider: "crawl4ai" as const,
      };
    });

    const update = await createIngestSourcesNode(
      callTool,
      crawl,
    )({
      agentRunId: "run-discovery",
      judgments: Array.from({ length: MAX_INGESTS_PER_RUN + 5 }, (_, index) =>
        judged(index),
      ),
    });

    expect(update.sourceWrites).toHaveLength(MAX_INGESTS_PER_RUN);
    expect(crawl).toHaveBeenCalledTimes(MAX_INGESTS_PER_RUN);
    expect(peak).toBeLessThanOrEqual(INGEST_CONCURRENCY);
    expect(peak).toBeGreaterThan(1);
  });
});
