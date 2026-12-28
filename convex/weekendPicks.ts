// Weekend Picks: the one recipe that each Friday's Weekly Turn offers to make.
// The worker saves a pick (savePick); only a person answers it (answer).
import { zodToConvex } from "convex-helpers/server/zod4";
import { literals } from "convex-helpers/validators";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  type DatabaseReader,
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import { requireAuth } from "./auth";
import { readerQuery } from "./readerQuery";
import { evidenceStanceValidator } from "./shared/correspondences";
import { isHumanListeningSession } from "./shared/listeningPredicates";
import { truncateText } from "./shared/truncateText";
import {
  WEEKEND_PICK_GRAPH,
  WEEKEND_PICK_NOTE_MAX_CHARS,
  type WeekendPickPayload,
  type WeekendPickState,
  weekendPickContextZ,
  weekendPickMinutesZ,
  weekendPickPayloadZ,
  weekendPickStateZ,
} from "./shared/weekendPicks";

const HISTORY_LIMIT = 8;
const RECIPES_PER_STATUS = 100;
const CANDIDATE_LIMIT = 40;
const DETAIL_MAX_CHARS = 2_000;
const COMPOSITIONS_PER_RECIPE = 20;

function refuse(
  code: "CONFLICT" | "INVALID_ARGUMENT" | "NOT_FOUND",
  message: string,
): never {
  throw new ConvexError({ code, message });
}

/** The recipe's hypothesis while the recipe may still be picked, else null. */
async function openHypothesis(
  db: DatabaseReader,
  recipe: Doc<"recipes">,
): Promise<Doc<"hypotheses"> | null> {
  if (recipe.status !== "draft" && recipe.status !== "in_use") return null;
  const hypothesis = await db.get("hypotheses", recipe.hypothesisId);
  if (
    !hypothesis ||
    hypothesis.status === "retired" ||
    hypothesis.resolution === "contradicted"
  )
    return null;
  const composition = await db
    .query("compositions")
    .withIndex("by_recipeId_updatedAt", (q) => q.eq("recipeId", recipe._id))
    .first();
  const pick = await db
    .query("weekendPicks")
    .withIndex("by_recipeId", (q) => q.eq("recipeId", recipe._id))
    .first();
  return composition || pick ? null : hypothesis;
}

type PickOutcome = {
  state: WeekendPickState;
  compositionId?: Id<"compositions">;
  verdict?: Doc<"listeningSessions">["expandVerdict"];
};

async function newestHumanSession(
  db: DatabaseReader,
  compositionId: Id<"compositions">,
): Promise<Doc<"listeningSessions"> | null> {
  const newestFirst = db
    .query("listeningSessions")
    .withIndex("by_compositionId_createdAt", (q) =>
      q.eq("compositionId", compositionId),
    )
    .order("desc");
  for await (const session of newestFirst)
    if (isHumanListeningSession(session)) return session;
  return null;
}

/** What became of a pick, read from the work that followed it. */
async function pickOutcome(
  db: DatabaseReader,
  pick: Doc<"weekendPicks">,
): Promise<PickOutcome> {
  if (pick.answer === "pass") return { state: "passed" };
  const compositions = await db
    .query("compositions")
    .withIndex("by_recipeId_updatedAt", (q) => q.eq("recipeId", pick.recipeId))
    .order("desc")
    .take(COMPOSITIONS_PER_RECIPE);
  const sessions = await Promise.all(
    compositions.map(({ _id }) => newestHumanSession(db, _id)),
  );
  const [newest] = sessions
    .filter((session) => session !== null)
    .toSorted((a, b) => b.createdAt - a.createdAt);
  if (newest)
    return {
      state: "heard",
      compositionId: newest.compositionId,
      verdict: newest.expandVerdict,
    };
  if (compositions[0])
    return { state: "made", compositionId: compositions[0]._id };
  return { state: pick.answer === "take" ? "taken" : "offered" };
}

async function pickOfTurn(db: DatabaseReader, briefId: Id<"weeklyBriefs">) {
  return await db
    .query("weekendPicks")
    .withIndex("by_weeklyBriefId", (q) => q.eq("weeklyBriefId", briefId))
    .first();
}

async function weekendPickRun(db: DatabaseReader, runId: Id<"agentRuns">) {
  const run = await db.get("agentRuns", runId);
  if (run?.graphName !== WEEKEND_PICK_GRAPH)
    refuse("INVALID_ARGUMENT", "This is not a Weekend Pick run");
  return run;
}

/** The Weekly Turn named by the run's stored input, never by the caller. */
async function turnOfRun(db: DatabaseReader, run: Doc<"agentRuns">) {
  const raw: unknown = run.input?.briefId;
  const briefId =
    typeof raw === "string" ? db.normalizeId("weeklyBriefs", raw) : null;
  return briefId ? await db.get("weeklyBriefs", briefId) : null;
}

export const loadForAgent = internalQuery({
  args: { agentRunId: v.id("agentRuns") },
  returns: zodToConvex(weekendPickContextZ),
  handler: async ({ db }, { agentRunId }) => {
    const run = await weekendPickRun(db, agentRunId);
    const brief = await turnOfRun(db, run);
    if (!brief) return { brief: null, history: [], candidates: [] };

    const campaign = brief.campaignId
      ? await db.get("campaigns", brief.campaignId)
      : null;
    const picks = await db
      .query("weekendPicks")
      .order("desc")
      .take(HISTORY_LIMIT);
    const history = await Promise.all(
      picks.map(async (pick) => {
        const recipe = await db.get("recipes", pick.recipeId);
        if (!recipe) return null;
        const { state } = await pickOutcome(db, pick);
        const { minutes, noteMd } = pick;
        return { title: recipe.title, minutes, state, noteMd };
      }),
    );

    const candidates = await Promise.all(
      (["draft", "in_use"] as const).map(async (status) => {
        const recipes = await db
          .query("recipes")
          .withIndex("by_status_updatedAt", (q) => q.eq("status", status))
          .order("desc")
          .take(RECIPES_PER_STATUS);
        return await Promise.all(
          recipes.map(async (recipe) => {
            const hypothesis = await openHypothesis(db, recipe);
            return hypothesis && { recipe, hypothesis, status };
          }),
        );
      }),
    );

    return {
      brief: {
        briefId: brief._id,
        weekOf: brief.weekOf,
        campaignQuestion: campaign?.question,
        hasPick: (await pickOfTurn(db, brief._id)) !== null,
      },
      history: history.filter((row) => row !== null),
      candidates: candidates
        .flat()
        .filter((row) => row !== null)
        .toSorted((a, b) => b.recipe.updatedAt - a.recipe.updatedAt)
        .slice(0, CANDIDATE_LIMIT)
        .map(({ recipe, hypothesis, status }) => ({
          recipeId: recipe._id,
          title: recipe.title,
          whyThisMatters: recipe.whyThisMatters,
          question: hypothesis.question,
          hypothesis: hypothesis.hypothesis,
          protocol: recipe.protocol,
          detailMd: truncateText(recipe.bodyMd, DETAIL_MAX_CHARS),
          status,
          starterKitReady: recipe.starterKit !== undefined,
        })),
    };
  },
});

async function assertPickable(db: DatabaseReader, pick: WeekendPickPayload) {
  const recipe = await db.get("recipes", pick.recipeId);
  if (!recipe || !(await openHypothesis(db, recipe)))
    refuse("CONFLICT", "The recipe is not open for a Weekend Pick");

  const claimIds = pick.reasons.map((reason) => reason.claimId);
  if (new Set(claimIds).size !== claimIds.length)
    refuse("INVALID_ARGUMENT", "A claim is cited twice");
  for (const claimId of claimIds)
    if ((await db.get("claims", claimId))?.status !== "active")
      refuse("INVALID_ARGUMENT", "Each reason needs an active claim");

  const recipeIds = [
    pick.recipeId,
    ...pick.others.map((other) => other.recipeId),
  ];
  if (new Set(recipeIds).size !== recipeIds.length)
    refuse("INVALID_ARGUMENT", "Each other recipe must differ from the rest");
  for (const { recipeId } of pick.others)
    if (!(await db.get("recipes", recipeId)))
      refuse("INVALID_ARGUMENT", "An other recipe does not exist");
}

export const savePick = internalMutation({
  args: {
    agentRunId: v.id("agentRuns"),
    pick: zodToConvex(weekendPickPayloadZ),
  },
  returns: v.object({ pickId: v.id("weekendPicks"), created: v.boolean() }),
  handler: async ({ db }, args) => {
    const run = await weekendPickRun(db, args.agentRunId);
    if (run.status !== "running")
      refuse("CONFLICT", "The Weekend Pick run is not running");
    const brief = await turnOfRun(db, run);
    if (!brief) refuse("NOT_FOUND", "The run's Weekly Turn does not exist");

    const existing = await pickOfTurn(db, brief._id);
    if (existing) return { pickId: existing._id, created: false };

    // Convex validators do not know the length limits.
    const pick = weekendPickPayloadZ.parse(args.pick);
    await assertPickable(db, pick);
    const pickId = await db.insert("weekendPicks", {
      weeklyBriefId: brief._id,
      agentRunId: run._id,
      ...pick,
      createdAt: Date.now(),
    });
    return { pickId, created: true };
  },
});

const outcomeFields = {
  state: zodToConvex(weekendPickStateZ),
  compositionId: v.optional(v.id("compositions")),
  verdict: v.optional(literals("yes", "maybe", "no")),
};

const summaryFields = {
  recipeId: v.id("recipes"),
  title: v.string(),
  noteMd: v.optional(v.string()),
  ...outcomeFields,
};

const forBriefValidator = v.object({
  pick: v.union(
    v.null(),
    v.object({
      _id: v.id("weekendPicks"),
      ...summaryFields,
      minutes: zodToConvex(weekendPickMinutesZ),
      starterKitReady: v.boolean(),
      changeMd: v.string(),
      listenForMd: v.string(),
      reasons: v.array(
        v.object({
          claimId: v.id("claims"),
          textMd: v.string(),
          stance: evidenceStanceValidator,
          claimText: v.optional(v.string()),
          sourceTitle: v.optional(v.string()),
          sourceUrl: v.optional(v.string()),
        }),
      ),
      others: v.array(
        v.object({
          recipeId: v.id("recipes"),
          title: v.string(),
          whyNotMd: v.string(),
        }),
      ),
    }),
  ),
  last: v.union(v.null(), v.object(summaryFields)),
});

/** The recipe and outcome of a pick, or null when the recipe was deleted. */
async function summarize(db: DatabaseReader, pick: Doc<"weekendPicks"> | null) {
  const recipe = pick && (await db.get("recipes", pick.recipeId));
  if (!recipe) return null;
  const { recipeId, noteMd } = pick;
  const outcome = await pickOutcome(db, pick);
  return {
    recipe,
    summary: { recipeId, title: recipe.title, noteMd, ...outcome },
  };
}

async function describePick(
  db: DatabaseReader,
  pick: Doc<"weekendPicks"> | null,
) {
  const summarized = await summarize(db, pick);
  if (!pick || !summarized) return null;
  const reasons = await Promise.all(
    pick.reasons.map(async (reason) => {
      const claim = await db.get("claims", reason.claimId);
      const source = claim && (await db.get("sources", claim.sourceId));
      return {
        ...reason,
        claimText: claim?.text,
        sourceTitle: source?.title,
        sourceUrl: source?.canonicalUrl,
      };
    }),
  );
  const others = await Promise.all(
    pick.others.map(async (other) => {
      const recipe = await db.get("recipes", other.recipeId);
      return recipe && { ...other, title: recipe.title };
    }),
  );
  return {
    _id: pick._id,
    ...summarized.summary,
    minutes: pick.minutes,
    starterKitReady: summarized.recipe.starterKit !== undefined,
    changeMd: pick.changeMd,
    listenForMd: pick.listenForMd,
    reasons,
    others: others.filter((other) => other !== null),
  };
}

export const forBrief = readerQuery({
  args: { briefId: v.id("weeklyBriefs") },
  returns: v.union(v.null(), forBriefValidator),
  handler: async ({ db }, { briefId }) => {
    const brief = await db.get("weeklyBriefs", briefId);
    if (!brief) return null;
    const last = await db
      .query("weekendPicks")
      .withIndex("by_creation_time", (q) =>
        q.lt("_creationTime", brief._creationTime),
      )
      .order("desc")
      .first();
    return {
      pick: await describePick(db, await pickOfTurn(db, briefId)),
      last: (await summarize(db, last))?.summary ?? null,
    };
  },
});

export const answer = mutation({
  args: {
    pickId: v.id("weekendPicks"),
    answer: literals("take", "pass"),
    noteMd: v.optional(v.string()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const { db } = ctx;
    const pick = await db.get("weekendPicks", args.pickId);
    if (!pick) refuse("NOT_FOUND", "Weekend Pick not found");
    const recipe = await db.get("recipes", pick.recipeId);
    if (!recipe) refuse("NOT_FOUND", "Recipe not found");
    if (pick.answer === args.answer) return null;
    const { state } = await pickOutcome(db, pick);
    if (state !== "offered" && state !== "taken")
      refuse("CONFLICT", "This Weekend Pick accepts no new answer");

    const setRecipeStatus = (status: Doc<"recipes">["status"]) =>
      db.patch("recipes", recipe._id, { status, updatedAt: Date.now() });

    if (args.answer === "take") {
      if (recipe.status === "archived")
        refuse("CONFLICT", "The recipe is archived");
      await db.patch("weekendPicks", pick._id, {
        answer: "take",
        recipeStatusBeforeTake: recipe.status,
      });
      if (recipe.status !== "in_use") await setRecipeStatus("in_use");
      return null;
    }

    const noteMd = args.noteMd?.trim() || undefined;
    if (noteMd && noteMd.length > WEEKEND_PICK_NOTE_MAX_CHARS)
      refuse("INVALID_ARGUMENT", "The note is too long");
    await db.patch("weekendPicks", pick._id, { answer: "pass", noteMd });
    if (
      pick.answer === "take" &&
      recipe.status === "in_use" &&
      pick.recipeStatusBeforeTake === "draft"
    )
      await setRecipeStatus("draft");
    return null;
  },
});
