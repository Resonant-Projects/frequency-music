import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import schema from "./schema";
import { generateBriefCore, selectRecentBriefInputs } from "./weeklyBriefs";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 25);

beforeEach(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

async function setup(seed: (ctx: MutationCtx) => Promise<unknown>) {
  const t = convexTest(schema, modules);
  await t.run(seed);
  const cutoff = now - 7 * DAY;
  const { recommendationContext } = await t.query(
    internal.weeklyBriefs.loadBriefContext,
    { createdAfter: cutoff },
  );
  return selectRecentBriefInputs({ ...recommendationContext, cutoff });
}

function hypothesis(
  title: string,
  status: "draft" | "active",
  createdAt: number,
) {
  return {
    title,
    question: "q",
    hypothesis: "h",
    rationaleMd: "r",
    sourceIds: [],
    status,
    visibility: "private" as const,
    createdBy: "system" as const,
    createdAt,
    updatedAt: createdAt,
  };
}

function campaign(thesisIds: Id<"theses">[]) {
  return {
    title: "c",
    question: "q",
    status: "active" as const,
    visibility: "private" as const,
    thesisIds,
    createdBy: "system" as const,
    createdAt: now,
    updatedAt: now,
  };
}

test("an old active Hypothesis does not hide this week's drafts", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    await ctx.db.insert(
      "hypotheses",
      hypothesis("old", "active", now - 60 * DAY),
    );
    await ctx.db.insert("hypotheses", hypothesis("new", "draft", now));
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual(["new"]);
});

test("an active campaign without theses still reports this week's drafts", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    await ctx.db.insert("campaigns", campaign([]));
    await ctx.db.insert("hypotheses", hypothesis("new", "draft", now));
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual(["new"]);
});

test("a campaign with theses also reports new work outside them", async () => {
  const { recentHypotheses } = await setup(async (ctx) => {
    const thesisId = await ctx.db.insert("theses", {
      title: "t",
      statement: "s",
      status: "active",
      visibility: "private",
      createdBy: "system",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("campaigns", campaign([thesisId]));
    await ctx.db.insert("hypotheses", hypothesis("outside", "draft", now));
    await ctx.db.insert("hypotheses", {
      ...hypothesis("inside", "draft", now),
      thesisId,
    });
  });
  expect(recentHypotheses.map((row) => row.title)).toEqual([
    "inside",
    "outside",
  ]);
});

test("the weekly job asks for the rows of its own window", async () => {
  const runQuery = vi.fn().mockRejectedValue(new Error("stop here"));
  await expect(
    generateBriefCore({ runQuery } as unknown as ActionCtx, { daysBack: 7 }),
  ).rejects.toThrow("stop here");
  expect(runQuery.mock.calls[0]?.[1]).toEqual({ createdAfter: now - 7 * DAY });
});
