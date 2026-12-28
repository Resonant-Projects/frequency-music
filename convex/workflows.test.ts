import { describe, expect, test, vi } from "vite-plus/test";
import { getFunctionName } from "convex/server";
import type { WorkflowCtx } from "@convex-dev/workflow";
import {
  batchExtractionWorkflow,
  countBatchExtractionOutcomes,
  fullPipelineWorkflow,
} from "./workflows";

// Capture the actual definitions at the WorkflowManager boundary.
vi.mock("./components", () => ({
  workflowManager: { define: (definition: unknown) => definition },
}));

describe("batch extraction failure accounting", () => {
  test("counts attempted, succeeded, and failed outcomes", () => {
    expect(countBatchExtractionOutcomes([true, false, true, false])).toEqual({
      attempted: 4,
      succeeded: 2,
      failed: 2,
      allFailed: false,
    });
    expect(countBatchExtractionOutcomes([false, false])).toEqual({
      attempted: 2,
      succeeded: 0,
      failed: 2,
      allFailed: true,
    });
    expect(countBatchExtractionOutcomes([])).toEqual({
      attempted: 0,
      succeeded: 0,
      failed: 0,
      allFailed: false,
    });
  });
});

test.each([
  [["skipped", "ok", "error"], { attempted: 2, succeeded: 1, failed: 1 }],
  [["skipped", "error"], { attempted: 1, succeeded: 0, failed: 1 }],
  [["skipped", "skipped"], { attempted: 0, succeeded: 0, failed: 0 }],
])("a batch of %j counts no skipped Source", async (results, counts) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const runMutation = vi.fn(async (_ref: unknown, _args: unknown) => null);
  const ctx = {
    runQuery: async () => results.map((_, i) => ({ _id: `source-${i}` })),
    runAction: async (_ref: unknown, args: { sourceId: string }) => {
      const result = results[Number(args.sourceId.at(-1))];
      if (result === "error") throw new Error("provider unavailable");
      return result === "ok"
        ? { success: true }
        : { skipped: true, reason: "too short" };
    },
    runMutation,
  };
  try {
    const { handler } = batchExtractionWorkflow as unknown as {
      handler: (ctx: WorkflowCtx, args: object) => Promise<void>;
    };
    await handler(ctx as unknown as WorkflowCtx, {});
    expect(runMutation).toHaveBeenCalledTimes(1);
    expect(runMutation.mock.calls[0]![1]).toEqual({
      ...counts,
      allFailed: counts.attempted > 0 && counts.succeeded === 0,
    });
  } finally {
    vi.restoreAllMocks();
  }
});

test("the full pipeline disables extraction retries and continues independent work", async () => {
  const runQuery = vi.fn(async (ref) =>
    getFunctionName(ref) === "sourceReads:listByStatus"
      ? [{ _id: "source-a" }, { _id: "source-b" }]
      : [],
  );
  const runAction = vi.fn(async () => {
    throw new Error("provider unavailable");
  });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const handler = (
      fullPipelineWorkflow as unknown as {
        handler: (
          ctx: WorkflowCtx,
          args: Record<string, never>,
        ) => Promise<void>;
      }
    ).handler;
    await handler({ runQuery, runAction } as unknown as WorkflowCtx, {});
    expect(runAction).toHaveBeenCalledTimes(2);
    for (const call of runAction.mock.calls as unknown as [
      unknown,
      unknown,
      unknown,
    ][]) {
      expect(getFunctionName(call[0] as never)).toBe(
        "extract:extractQueuedSource",
      );
      expect(call[2]).toEqual({ retry: false });
    }
    expect(runQuery).toHaveBeenCalledTimes(2);
    expect(getFunctionName(runQuery.mock.calls[1]![0])).toBe(
      "extractions:listRecent",
    );
  } finally {
    error.mockRestore();
  }
});
