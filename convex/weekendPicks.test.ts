import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";
import type { WeekendPickPayload } from "./shared/weekendPicks";
import { asWriter } from "./testHelpers";

const HOUR = 60 * 60 * 1000;
const start = Date.UTC(2026, 11, 25);
const owned = { visibility: "private", createdBy: "system" } as const;

const newBackend = () => convexTest(schema, modules);
let t: ReturnType<typeof newBackend>;
let claimId: Id<"claims">;

/** Every write happens an hour after the one before it. */
function seed<T>(write: (ctx: MutationCtx, now: number) => Promise<T>) {
  vi.setSystemTime(Date.now() + HOUR);
  return t.run((ctx) => write(ctx, Date.now()));
}

const addClaim = (status: Doc<"claims">["status"] = "active") =>
  seed(async (ctx, now) => {
    const sourceId = await ctx.db.insert("sources", {
      type: "url",
      title: "On beating",
      canonicalUrl: "https://example.com/beating",
      status: "extracted",
      dedupeKey: `source-${now}`,
      ...owned,
      createdAt: now,
      updatedAt: now,
    });
    const extractionId = await ctx.db.insert("extractions", {
      sourceId,
      model: "test",
      promptVersion: "test",
      inputHash: `input-${now}`,
      summary: "s",
      claims: [],
      compositionParameters: [],
      topics: [],
      openQuestions: [],
      confidence: 1,
      createdBy: "system",
      createdAt: now,
    });
    return await ctx.db.insert("claims", {
      extractionId,
      sourceId,
      ordinal: 0,
      text: "Beating near 4 Hz reads as tremolo",
      evidenceLevel: "peer_reviewed",
      citations: [],
      status,
      createdBy: "system",
      createdAt: now,
    });
  });

const addRecipe = (
  title: string,
  recipe: Partial<Doc<"recipes">> = {},
  hypothesis: Partial<Doc<"hypotheses">> = {},
) =>
  seed(async (ctx, now) => {
    const hypothesisId = await ctx.db.insert("hypotheses", {
      title,
      question: "Does it beat?",
      hypothesis: "It beats",
      rationaleMd: "r",
      sourceIds: [],
      status: "active",
      ...owned,
      createdAt: now,
      updatedAt: now,
      ...hypothesis,
    });
    return await ctx.db.insert("recipes", {
      hypothesisId,
      title,
      bodyMd: "b".repeat(2_001),
      parameters: [],
      dawChecklist: [],
      status: "draft",
      ...owned,
      createdAt: now,
      updatedAt: now,
      ...recipe,
    });
  });

const addComposition = (recipeId: Id<"recipes">) =>
  seed((ctx, now) =>
    ctx.db.insert("compositions", {
      title: "c",
      recipeId,
      artifactType: "microStudy",
      version: "v0.1",
      status: "idea",
      ...owned,
      createdAt: now,
      updatedAt: now,
    }),
  );

/** A person's session, unless `session` says otherwise. */
const addSession = (
  compositionId: Id<"compositions">,
  expandVerdict: "yes" | "maybe" | "no",
  session: Partial<Doc<"listeningSessions">> = {},
) =>
  seed(async (ctx, now) => {
    const createdBy = await ctx.db.insert("users", {
      clerkUserId: `listener-${now}`,
      role: "collaborator",
      createdAt: now,
      updatedAt: now,
    });
    return await ctx.db.insert("listeningSessions", {
      compositionId,
      participants: [],
      ratings: {},
      feedbackMd: "f",
      expandVerdict,
      ...owned,
      createdBy,
      createdAt: now,
      ...session,
    });
  });

const addRun = (input: unknown, run: Partial<Doc<"agentRuns">> = {}) =>
  seed((ctx, now) =>
    ctx.db.insert("agentRuns", {
      graphName: "weekly-brief",
      status: "running",
      input,
      createdAt: now,
      updatedAt: now,
      ...run,
    }),
  );

/** A Weekly Turn and the running run that chooses its pick. */
async function addTurn(weekOf = "2026-12-21") {
  const briefId = await seed((ctx, now) =>
    ctx.db.insert("weeklyBriefs", {
      weekOf,
      model: "test",
      promptVersion: "test",
      bodyMd: "b",
      sourceIds: [],
      recommendedHypothesisIds: [],
      recommendedRecipeIds: [],
      ...owned,
      createdAt: now,
    }),
  );
  return { briefId, agentRunId: await addRun({ briefId }) };
}

const payload = (
  recipeId: Id<"recipes">,
  change: Partial<WeekendPickPayload> = {},
): WeekendPickPayload => ({
  recipeId,
  minutes: 30,
  changeMd: "Only B beats",
  listenForMd: "Which one pulses?",
  reasons: [{ claimId, textMd: "Beating is audible", stance: "supports" }],
  others: [],
  ...change,
});

function save(agentRunId: Id<"agentRuns">, pick: WeekendPickPayload) {
  vi.setSystemTime(Date.now() + HOUR);
  return t.mutation(internal.weekendPicks.savePick, { agentRunId, pick });
}

/** A new recipe that a new Weekly Turn offers. */
async function offer(title: string, recipe: Partial<Doc<"recipes">> = {}) {
  const recipeId = await addRecipe(title, recipe);
  const { briefId, agentRunId } = await addTurn();
  const { pickId } = await save(agentRunId, payload(recipeId));
  return { recipeId, briefId, pickId };
}

const loadFor = (agentRunId: Id<"agentRuns">) =>
  t.query(internal.weekendPicks.loadForAgent, { agentRunId });
const allPicks = () => t.run((ctx) => ctx.db.query("weekendPicks").collect());
const recipeStatus = async (id: Id<"recipes">) =>
  (await t.run((ctx) => ctx.db.get("recipes", id)))?.status;
const code = (value: string) => ({ data: { code: value } });

beforeEach(async () => {
  vi.useFakeTimers({ now: start, toFake: ["Date"] });
  t = newBackend();
  claimId = await addClaim();
});
afterEach(() => void vi.useRealTimers());

test("the context offers only open recipes, newest first", async () => {
  const picked = await addRecipe("picked before");
  await save((await addTurn("2026-12-14")).agentRunId, payload(picked));
  const draft = await addRecipe("open draft");
  const inUse = await addRecipe("open in use", {
    status: "in_use",
    starterKit: { generatedAt: start, path: "p", manifest: [] },
  });
  await addRecipe("archived", { status: "archived" });
  await addComposition(await addRecipe("composed"));
  await addRecipe("retired", {}, { status: "retired" });
  await addRecipe("contradicted", {}, { resolution: "contradicted" });

  const { briefId, agentRunId } = await addTurn();
  const context = await loadFor(agentRunId);

  expect(context.candidates.map((row) => row.title)).toEqual([
    "open in use",
    "open draft",
  ]);
  expect(context.candidates[0]).toMatchObject({
    recipeId: inUse,
    status: "in_use",
    starterKitReady: true,
    question: "Does it beat?",
    detailMd: "b".repeat(2_000),
  });
  expect(context.candidates[1]).toMatchObject({
    recipeId: draft,
    starterKitReady: false,
  });
  expect(context.brief).toEqual({
    briefId,
    weekOf: "2026-12-21",
    hasPick: false,
  });
  expect(context.history).toEqual([
    { title: "picked before", minutes: 30, state: "offered" },
  ]);
});

test("a run without a stored Turn gets nothing; another graph is refused", async () => {
  await addRecipe("open");
  const { briefId } = await addTurn();
  await t.run((ctx) => ctx.db.delete("weeklyBriefs", briefId));
  for (const input of [null, {}, { briefId: "not-an-id" }, { briefId }]) {
    expect(await loadFor(await addRun(input))).toEqual({
      brief: null,
      history: [],
      candidates: [],
    });
  }
  const other = await addRun({}, { graphName: "source-scout" });
  await expect(loadFor(other)).rejects.toThrow("Weekend Pick run");
});

test("saving again returns the first pick and writes no second row", async () => {
  const recipeId = await addRecipe("first");
  const second = await addRecipe("second");
  const { briefId, agentRunId } = await addTurn();

  const saved = await save(
    agentRunId,
    payload(recipeId, { changeMd: "  Only B beats  " }),
  );
  expect(saved.created).toBe(true);
  expect(await save(agentRunId, payload(second))).toEqual({
    pickId: saved.pickId,
    created: false,
  });

  const rows = await allPicks();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    ...payload(recipeId),
    weeklyBriefId: briefId,
    agentRunId,
  });
  expect((await loadFor(agentRunId)).brief?.hasPick).toBe(true);

  const next = await addTurn("2026-12-28");
  await expect(save(next.agentRunId, payload(recipeId))).rejects.toThrow(
    "not open",
  );
});

test("the save refuses an invalid pick and stores nothing", async () => {
  const recipeId = await addRecipe("open");
  const others = [];
  for (const title of ["x", "y", "z"])
    others.push({ recipeId: await addRecipe(title), whyNotMd: "Too long" });
  const archived = await addRecipe("archived", { status: "archived" });
  const superseded = await addClaim("superseded");
  const { briefId, agentRunId } = await addTurn();
  const reason = payload(recipeId).reasons[0]!;

  const finished = await addRun({ briefId }, { status: "completed" });
  await expect(save(finished, payload(recipeId))).rejects.toThrow("running");
  const refused: [WeekendPickPayload, string][] = [
    [payload(archived), "not open"],
    [
      payload(recipeId, { reasons: [{ ...reason, claimId: superseded }] }),
      "active claim",
    ],
    [payload(recipeId, { reasons: [reason, reason] }), "twice"],
    [
      payload(recipeId, { others: [{ recipeId, whyNotMd: "Same" }] }),
      "other recipe",
    ],
    [payload(recipeId, { others: [others[0]!, others[0]!] }), "other recipe"],
    [payload(recipeId, { others }), "too_big"],
    [payload(recipeId, { changeMd: "x".repeat(601) }), "too_big"],
  ];
  for (const [pick, message] of refused)
    await expect(save(agentRunId, pick)).rejects.toThrow(message);
  expect(await allPicks()).toEqual([]);

  // The same run and recipe are accepted once the pick is valid.
  const valid = payload(recipeId, { others: others.slice(0, 2) });
  expect((await save(agentRunId, valid)).created).toBe(true);
});

test("taking and then refusing a pick restores the recipe's status", async () => {
  const writer = await asWriter(t, "writer");
  const cases = [
    ["draft", "draft"],
    ["in_use", "in_use"],
  ] as const;
  for (const [before, after] of cases) {
    const { recipeId, pickId } = await offer(before, { status: before });

    const take = { pickId, answer: "take" } as const;
    await writer.mutation(api.weekendPicks.answer, take);
    await writer.mutation(api.weekendPicks.answer, take);
    expect(await recipeStatus(recipeId)).toBe("in_use");

    await writer.mutation(api.weekendPicks.answer, {
      pickId,
      answer: "pass",
      noteMd: "  No synth this week  ",
    });
    expect(await recipeStatus(recipeId)).toBe(after);
    const row = (await allPicks()).find((pick) => pick._id === pickId);
    expect(row).toMatchObject({
      answer: "pass",
      noteMd: "No synth this week",
      recipeStatusBeforeTake: before,
    });
  }
});

test("a made or passed pick and an archived recipe accept no new answer", async () => {
  const writer = await asWriter(t, "writer");
  const answer = (
    pickId: Id<"weekendPicks">,
    value: "take" | "pass",
    noteMd?: string,
  ) =>
    writer.mutation(api.weekendPicks.answer, { pickId, answer: value, noteMd });

  const made = await offer("made");
  await addComposition(made.recipeId);
  for (const value of ["take", "pass"] as const)
    await expect(answer(made.pickId, value)).rejects.toMatchObject(
      code("CONFLICT"),
    );

  const passed = await offer("passed");
  await expect(
    answer(passed.pickId, "pass", "x".repeat(1_001)),
  ).rejects.toMatchObject(code("INVALID_ARGUMENT"));
  await answer(passed.pickId, "pass");
  await expect(answer(passed.pickId, "take")).rejects.toMatchObject(
    code("CONFLICT"),
  );

  const archived = await offer("archived");
  await t.run((ctx) =>
    ctx.db.patch("recipes", archived.recipeId, { status: "archived" }),
  );
  await expect(answer(archived.pickId, "take")).rejects.toMatchObject(
    code("CONFLICT"),
  );
  await t.run((ctx) => ctx.db.delete("recipes", archived.recipeId));
  await expect(answer(archived.pickId, "take")).rejects.toMatchObject(
    code("NOT_FOUND"),
  );
});

test("the Turn page reads each state, and the pick before it", async () => {
  const writer = await asWriter(t, "writer");
  const read = (briefId: Id<"weeklyBriefs">) =>
    writer.query(api.weekendPicks.forBrief, { briefId });
  const recipeId = await addRecipe("Beating pair");
  const otherId = await addRecipe("Runner-up");
  const first = await addTurn("2026-12-21");
  expect(await read(first.briefId)).toEqual({ pick: null, last: null });

  const { pickId } = await save(
    first.agentRunId,
    payload(recipeId, { others: [{ recipeId: otherId, whyNotMd: "Long" }] }),
  );
  expect(await read(first.briefId)).toEqual({
    last: null,
    pick: {
      ...payload(recipeId),
      _id: pickId,
      title: "Beating pair",
      starterKitReady: false,
      state: "offered",
      reasons: [
        {
          ...payload(recipeId).reasons[0],
          claimText: "Beating near 4 Hz reads as tremolo",
          sourceTitle: "On beating",
          sourceUrl: "https://example.com/beating",
        },
      ],
      others: [{ recipeId: otherId, title: "Runner-up", whyNotMd: "Long" }],
    },
  });

  await writer.mutation(api.weekendPicks.answer, { pickId, answer: "take" });
  expect((await read(first.briefId))?.pick?.state).toBe("taken");
  const compositionId = await addComposition(recipeId);
  expect((await read(first.briefId))?.pick).toMatchObject({
    state: "made",
    compositionId,
  });
  await addSession(compositionId, "no");
  await addSession(compositionId, "yes");
  const heard = { state: "heard", compositionId, verdict: "yes" };
  expect((await read(first.briefId))?.pick).toMatchObject(heard);

  const next = await addTurn("2026-12-28");
  const { pickId: nextPickId } = await save(next.agentRunId, payload(otherId));
  await writer.mutation(api.weekendPicks.answer, {
    pickId: nextPickId,
    answer: "pass",
    noteMd: "Away",
  });
  expect(await read(next.briefId)).toMatchObject({
    pick: { state: "passed", noteMd: "Away" },
    last: { recipeId, title: "Beating pair", ...heard },
  });
  expect((await read(first.briefId))?.last).toBeNull();

  await t.run((ctx) => ctx.db.delete("recipes", otherId));
  expect((await read(next.briefId))?.pick).toBeNull();
  expect((await read(first.briefId))?.pick?.others).toEqual([]);
  await t.run((ctx) => ctx.db.delete("recipes", recipeId));
  expect((await read(next.briefId))?.last).toBeNull();
  await t.run((ctx) => ctx.db.delete("weeklyBriefs", next.briefId));
  expect(await read(next.briefId)).toBeNull();
});

test("only a person's session makes a pick heard", async () => {
  const writer = await asWriter(t, "writer");
  const { recipeId, briefId } = await offer("rendered by a machine");
  const compositionId = await addComposition(recipeId);
  const outcome = async () => {
    const turn = await writer.query(api.weekendPicks.forBrief, { briefId });
    return { state: turn?.pick?.state, verdict: turn?.pick?.verdict };
  };
  const machine = { participants: [{ role: "machine" }] };

  await addSession(compositionId, "no", { createdBy: "system" });
  await addSession(compositionId, "no", machine);
  const machinesOnly = await outcome();
  await addSession(compositionId, "yes");
  await addSession(compositionId, "no", machine);

  expect({ machinesOnly, personThenMachine: await outcome() }).toEqual({
    machinesOnly: { state: "made", verdict: undefined },
    personThenMachine: { state: "heard", verdict: "yes" },
  });
});

test("reading needs a sign-in and answering needs a writer", async () => {
  const { recipeId, briefId, pickId } = await offer("open");
  const answer = { pickId, answer: "take" } as const;

  await expect(
    t.query(api.weekendPicks.forBrief, { briefId }),
  ).rejects.toMatchObject(code("UNAUTHORIZED"));
  await expect(
    t.mutation(api.weekendPicks.answer, answer),
  ).rejects.toMatchObject(code("UNAUTHORIZED"));
  const follower = await asWriter(t, "follower", "follower");
  await expect(
    follower.mutation(api.weekendPicks.answer, answer),
  ).rejects.toMatchObject(code("FORBIDDEN"));
  expect(await recipeStatus(recipeId)).toBe("draft");
});
