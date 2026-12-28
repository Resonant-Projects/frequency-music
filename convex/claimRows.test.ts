import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

// Pending embedding jobs must not run after the test ends.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const claim = (text: string) => ({
  text,
  evidenceLevel: "reference" as const,
  citations: [],
});

async function insertExtraction(
  ctx: MutationCtx,
  sourceId: Id<"sources">,
  status: "active" | "superseded",
) {
  const claims = [claim("wrong"), claim("kept")];
  const extractionId = await ctx.db.insert("extractions", {
    sourceId,
    model: "m",
    promptVersion: "p",
    inputHash: "i",
    summary: "s",
    claims,
    compositionParameters: [],
    topics: [],
    openQuestions: [],
    confidence: 1,
    createdBy: "system",
    createdAt: 1,
  });
  const claimIds: Id<"claims">[] = [];
  for (const [ordinal, row] of claims.entries())
    claimIds.push(
      await ctx.db.insert("claims", {
        extractionId,
        sourceId,
        ordinal,
        ...row,
        status,
        createdBy: "system",
        createdAt: 1,
      }),
    );
  return { extractionId, claimIds };
}

async function setup() {
  const t = convexTest(schema, modules);
  const seeded = await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      clerkUserId: "human",
      role: "collaborator",
      createdAt: 1,
      updatedAt: 1,
    });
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
    return {
      older: await insertExtraction(ctx, sourceId, "superseded"),
      current: await insertExtraction(ctx, sourceId, "active"),
    };
  });
  return {
    ...seeded,
    scheduled: () =>
      t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()),
    edit: (id: Id<"extractions">, texts: string[]) =>
      t
        .withIdentity({ subject: "human" })
        .mutation(api.extractions.editExtraction, {
          id,
          claims: texts.map(claim),
        }),
    rows: (extractionId: Id<"extractions">) =>
      t.run((ctx) =>
        ctx.db
          .query("claims")
          .filter((q) => q.eq(q.field("extractionId"), extractionId))
          .collect(),
      ),
  };
}

test("a corrected claim supersedes its row and leaves the others alone", async () => {
  const { current, edit, rows, scheduled } = await setup();
  await edit(current.extractionId, ["right", "kept"]);
  const after = await rows(current.extractionId);
  const active = after.filter((row) => row.status === "active");
  expect(
    Object.fromEntries(active.map((row) => [row.ordinal, row.text])),
  ).toEqual({ 0: "right", 1: "kept" });
  expect(active.map((row) => row._id)).toContain(current.claimIds[1]);
  const replaced = after.find((row) => row._id === current.claimIds[0]);
  expect(replaced).toMatchObject({
    text: "wrong",
    status: "superseded",
    supersededBy: active.find((row) => row.text === "right")?._id,
  });
  expect((await scheduled()).map((job) => job.args)).toEqual([
    [{ claimIds: [replaced?.supersededBy] }],
  ]);
});

test("removing and reordering claims keeps matching rows", async () => {
  const { current, edit, rows } = await setup();
  await edit(current.extractionId, ["kept"]);
  const active = (await rows(current.extractionId)).filter(
    (row) => row.status === "active",
  );
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({ _id: current.claimIds[1], ordinal: 0 });
});

test("a claim corrected while being moved still points to its replacement", async () => {
  const { current, edit, rows } = await setup();
  await edit(current.extractionId, ["kept", "right"]);
  const after = await rows(current.extractionId);
  const right = after.find((row) => row.text === "right");
  expect(right).toMatchObject({ status: "active", ordinal: 1 });
  expect(after.find((row) => row._id === current.claimIds[0])).toMatchObject({
    status: "superseded",
    supersededBy: right?._id,
  });
});

test("editing an older Extraction does not reactivate its claims", async () => {
  const { older, edit, rows } = await setup();
  await edit(older.extractionId, ["right", "kept"]);
  expect((await rows(older.extractionId)).map((row) => row.status)).toEqual([
    "superseded",
    "superseded",
  ]);
});
