import { convexTest } from "convex-test";
import { expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

async function seedPair(ctx: MutationCtx) {
  const sourceId = await ctx.db.insert("sources", {
    type: "url",
    title: "s",
    status: "extracted",
    dedupeKey: "s",
    visibility: "private",
    createdBy: "system",
    createdAt: 1,
    updatedAt: 1,
  });
  const claim = {
    text: "claim",
    evidenceLevel: "reference" as const,
    citations: [],
  };
  const extractionId = await ctx.db.insert("extractions", {
    sourceId,
    model: "m",
    promptVersion: "p",
    inputHash: "i",
    summary: "s",
    claims: [claim],
    compositionParameters: [],
    topics: [],
    openQuestions: [],
    confidence: 1,
    createdBy: "system",
    createdAt: 1,
  });
  const claimId = await ctx.db.insert("claims", {
    extractionId,
    sourceId,
    ordinal: 0,
    ...claim,
    status: "active",
    createdBy: "system",
    createdAt: 1,
  });
  const concept = (name: string, domain: "cymatics" | "psychoacoustics") =>
    ctx.db.insert("concepts", {
      name,
      displayName: name,
      aliases: [],
      domain,
      domains: [domain],
      missionRelevance: "on",
      mentionCount: 1,
      hypothesisCount: 0,
      createdAt: 1,
      updatedAt: 1,
    });
  return {
    conceptAId: await concept("a", "cymatics"),
    conceptBId: await concept("b", "psychoacoustics"),
    claimId,
  };
}

test.each(["oldest", "newest"])(
  "the only undrafted Correspondence is offered when it is the %s of 151",
  async (position) => {
    const t = convexTest(schema, modules);
    const open = await t.run(async (ctx) => {
      const { claimId, ...pair } = await seedPair(ctx);
      let undrafted;
      for (let i = 0; i < 151; i++) {
        const id = await ctx.db.insert("correspondences", {
          ...pair,
          pairKey: `pair-${i}`,
          statement: `statement ${i}`,
          rationaleMd: "r",
          evidence: [
            { claimId, stance: "supports", addedBy: "agent", addedAt: 1 },
          ],
          status: "evidenced",
          createdBy: "system",
          createdAt: i + 1,
          updatedAt: i + 1,
        });
        if (i === (position === "oldest" ? 0 : 150)) {
          undrafted = id;
          continue;
        }
        await ctx.db.insert("hypotheses", {
          title: "t",
          question: "q",
          hypothesis: "h",
          rationaleMd: "r",
          sourceIds: [],
          status: "draft",
          visibility: "private",
          createdBy: "system",
          createdAt: 1,
          updatedAt: 1,
          correspondenceId: id,
        });
      }
      return undrafted;
    });
    const rows = await t.query(
      internal.agentDrafts.listDraftableCorrespondences,
      {},
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).toContain(open);
  },
);

test("a full scan of evidenced rows does not stop the conjectured ones", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  const open = await t.run(async (ctx) => {
    const { claimId, ...pair } = await seedPair(ctx);
    const insert = (index: number, status: "evidenced" | "conjectured") =>
      ctx.db.insert("correspondences", {
        ...pair,
        pairKey: `pair-${index}`,
        statement: `statement ${index}`,
        rationaleMd: "r",
        // A row without evidence can never be drafted, but it is scanned.
        evidence:
          status === "conjectured"
            ? [{ claimId, stance: "supports", addedBy: "agent", addedAt: 1 }]
            : [],
        status,
        createdBy: "system",
        createdAt: 1,
        updatedAt: 1,
      });
    for (let i = 0; i < 501; i++) await insert(i, "evidenced");
    return await insert(501, "conjectured");
  });
  const rows = await t.query(
    internal.agentDrafts.listDraftableCorrespondences,
    {},
  );
  expect(rows.map((row) => row.correspondenceId)).toEqual([open]);
  expect(warn.mock.calls).toEqual([
    ["Draftable scan stopped at its limit: evidenced"],
  ]);
  warn.mockRestore();
});
