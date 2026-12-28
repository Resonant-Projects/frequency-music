import { z } from "zod";
import { ANTHROPIC_MODELS } from "../../../../convex/shared/llmPolicy.js";
import {
  type WeekendPickContext,
  type WeekendPickPayload,
  weekendPickPayloadZ,
} from "../../../../convex/shared/weekendPicks.js";
import type { SemanticClaim } from "../../state/evidenceHunterState.js";
import type {
  ClaimsByRecipe,
  WeekendPickCandidate,
  WeekendPickGraphState,
  WeekendPickGraphUpdate,
} from "../../state/weekendPickState.js";
import { appendRemoteAuditEvent, type ToolCaller } from "../shared/audit.js";
import {
  createStructuredJudge,
  invokeJudgeOrError,
  type StructuredJudge,
} from "../shared/judge.js";
import {
  choosePickPrompt,
  SHORTLIST_SIZE,
  shortlistPrompt,
} from "./prompts.js";

const CLAIMS_PER_RECIPE = 8;
const MAX_TRIES = 2;
const ALREADY_PICKED = "this Weekly Turn already has a pick";

export const shortlistOutputSchema = z.object({
  recipeIds: z.array(z.string()),
});

// Plain types without the allowed values and lengths: checkPick turns a wrong
// answer into feedback for the second try, where a stricter schema would only
// give a parse error.
export const pickOutputSchema = z.object({
  recipeId: z.string(),
  minutes: z.number(),
  changeMd: z.string(),
  listenForMd: z.string(),
  reasons: z.array(
    z.object({
      claimId: z.string(),
      textMd: z.string(),
      stance: z.string(),
    }),
  ),
  others: z.array(z.object({ recipeId: z.string(), whyNotMd: z.string() })),
});

type PickOutput = z.infer<typeof pickOutputSchema>;
export type ShortlistJudge = StructuredJudge<
  z.infer<typeof shortlistOutputSchema>
>;
export type PickJudge = StructuredJudge<PickOutput>;

type PickCheck =
  | { pick: WeekendPickPayload; problems?: never }
  | { pick?: never; problems: string[] };

type WeekendPickNode = (
  state: WeekendPickGraphState,
) => Promise<WeekendPickGraphUpdate>;

export function createLoadContextNode(callTool: ToolCaller): WeekendPickNode {
  return async ({ agentRunId }) => {
    const context = (await callTool("getWeekendPickContext", {
      agentRunId,
    })) as WeekendPickContext;
    const { brief, candidates, history } = context;
    let stopReason: string | undefined;
    if (!brief) stopReason = "no pick, because this run names no Weekly Turn";
    else if (brief.hasPick) stopReason = ALREADY_PICKED;
    else if (candidates.length === 0)
      stopReason = "no pick, because no recipe is open";
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "tool_call",
      "Read the Weekly Turn and the open recipes",
      { candidates: candidates.length, earlierPicks: history.length },
    );
    return { context, stopReason, auditEvents };
  };
}

export function createShortlistNode(
  callTool: ToolCaller,
  judge?: ShortlistJudge,
): WeekendPickNode {
  return async ({ agentRunId, traceUrl, context }) => {
    const { candidates } = context;
    let shortlisted = candidates;
    if (candidates.length > SHORTLIST_SIZE) {
      const model =
        judge ??
        createStructuredJudge(shortlistOutputSchema, ANTHROPIC_MODELS.sonnet);
      const { recipeIds } = await model.invoke(shortlistPrompt(context), {
        configurable: { agentRunId, traceUrl },
      });
      shortlisted = [...new Set(recipeIds)]
        .flatMap((id) => candidates.find((c) => c.recipeId === id) ?? [])
        .slice(0, SHORTLIST_SIZE);
    }
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "decision",
      "Made the shortlist for the Weekend Pick",
      { recipeIds: shortlisted.map(({ recipeId }) => recipeId) },
    );
    return {
      shortlisted,
      stopReason:
        shortlisted.length === 0
          ? "no pick, because the shortlist has no open recipe"
          : undefined,
      auditEvents,
    };
  };
}

export function createFindClaimsNode(callTool: ToolCaller): WeekendPickNode {
  return async ({ agentRunId, shortlisted }) => {
    const searches = await Promise.all(
      shortlisted.map(async (recipe) => ({
        recipe,
        claims: (await callTool("searchClaimsSemantic", {
          text: recipe.hypothesis,
          limit: CLAIMS_PER_RECIPE,
        })) as SemanticClaim[],
      })),
    );
    const grounded = searches.filter(({ claims }) => claims.length > 0);
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "tool_call",
      "Searched claims for the recipes on the shortlist",
      {
        recipes: searches.length,
        recipesWithClaims: grounded.length,
        claims: grounded.flatMap(({ claims }) => claims).length,
      },
    );
    return {
      shortlisted: grounded.map(({ recipe }) => recipe),
      claimsByRecipe: Object.fromEntries(
        grounded.map(({ recipe, claims }) => [recipe.recipeId, claims]),
      ),
      stopReason:
        grounded.length === 0
          ? "no pick, because no claim was found for a recipe on the shortlist"
          : undefined,
      auditEvents,
    };
  };
}

function repeated(ids: string[]): string[] {
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

/** Checks an answer of the model against what the run read. */
export function checkPick(
  output: PickOutput,
  shortlist: WeekendPickCandidate[],
  claimsByRecipe: ClaimsByRecipe,
): PickCheck {
  const { recipeId } = output;
  const shortlistIds = new Set<string>(shortlist.map((r) => r.recipeId));
  const foundClaimIds = new Set<string>(
    claimsByRecipe[recipeId]?.map((claim) => claim.claimId),
  );
  const claimIds = output.reasons.map((reason) => reason.claimId);
  const otherIds = output.others.map((other) => other.recipeId);
  const parsed = weekendPickPayloadZ.safeParse(output);

  const problems = (parsed.error?.issues ?? []).map(({ path, message }) =>
    path[0] === "minutes"
      ? "minutes: the allowed values are 10, 30 and 90"
      : `${path.join(".")}: ${message}`,
  );
  if (!shortlistIds.has(recipeId))
    problems.push(`recipeId: recipe ${recipeId} is not on the shortlist`);
  for (const id of claimIds)
    if (!foundClaimIds.has(id))
      problems.push(
        `reasons: claim ${id} is not in the claims of recipe ${recipeId}`,
      );
  for (const id of repeated(claimIds))
    problems.push(`reasons: claim ${id} is there more than once`);
  for (const id of otherIds) {
    if (!shortlistIds.has(id))
      problems.push(`others: recipe ${id} is not on the shortlist`);
    if (id === recipeId)
      problems.push(`others: recipe ${id} is the pick itself`);
  }
  for (const id of repeated(otherIds))
    problems.push(`others: recipe ${id} is there more than once`);

  return parsed.success && problems.length === 0
    ? { pick: parsed.data }
    : { problems };
}

export function createChoosePickNode(
  callTool: ToolCaller,
  judge?: PickJudge,
): WeekendPickNode {
  return async (state) => {
    const { agentRunId, traceUrl, shortlisted, claimsByRecipe } = state;
    const tries = state.tries + 1;
    const answer = await invokeJudgeOrError({
      judge:
        judge ??
        createStructuredJudge(pickOutputSchema, ANTHROPIC_MODELS.sonnet),
      prompt: choosePickPrompt(
        state.context,
        shortlisted,
        claimsByRecipe,
        state.problems,
      ),
      callTool,
      agentRunId,
      traceUrl,
      errorEventMessage: "The model gave no Weekend Pick",
      errorEventPayload: (message) => ({ try: tries, problems: [message] }),
    });
    if (answer.judgeError) {
      if (tries === MAX_TRIES) throw new Error(answer.judgeError.message);
      return { tries, auditEvents: answer.auditEvents };
    }
    if (answer.verdict.reasons.length === 0) {
      const auditEvents = await appendRemoteAuditEvent(
        callTool,
        agentRunId,
        "decision",
        "Found no good Weekend Pick",
        { try: tries },
      );
      return {
        tries,
        stopReason:
          "no pick, because no claim says enough about a recipe on the shortlist",
        auditEvents,
      };
    }

    const { pick, problems = [] } = checkPick(
      answer.verdict,
      shortlisted,
      claimsByRecipe,
    );
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "decision",
      pick ? "Chose the Weekend Pick" : "Refused the choice of the model",
      { recipeId: answer.verdict.recipeId, try: tries, problems },
    );
    if (pick || tries < MAX_TRIES)
      return { pick, problems, tries, auditEvents };
    // The first try can also have ended with a model error.
    const times = state.problems.length > 0 ? " twice" : "";
    return {
      problems,
      tries,
      stopReason: `no pick, because the choice failed its check${times}: ${problems.join("; ")}`,
      auditEvents,
    };
  };
}

export function createSavePickNode(callTool: ToolCaller): WeekendPickNode {
  return async ({ agentRunId, pick }) => {
    const { pickId, created } = (await callTool("saveWeekendPick", {
      agentRunId,
      pick,
    })) as { pickId: string; created: boolean };
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      agentRunId,
      "status",
      created
        ? "Saved the Weekend Pick"
        : "Kept the pick that this Weekly Turn already has",
      { pickId },
    );
    return { stopReason: created ? undefined : ALREADY_PICKED, auditEvents };
  };
}

export function summarizeNode({
  pick,
  shortlisted,
  stopReason,
}: WeekendPickGraphState): WeekendPickGraphUpdate {
  const title = shortlisted.find((r) => r.recipeId === pick?.recipeId)?.title;
  const outcome =
    stopReason ?? `picked "${title}" for ${pick?.minutes} minutes`;
  return { summary: `weekly-brief completed: ${outcome}` };
}

type StopState = Pick<WeekendPickGraphState, "stopReason">;

export function unlessStopped<Next extends string>(next: Next) {
  return ({ stopReason }: StopState) => (stopReason ? "summarize" : next);
}

export function routeAfterChoice({
  pick,
  stopReason,
}: StopState & Pick<WeekendPickGraphState, "pick">) {
  if (pick) return "save_pick";
  return stopReason ? "summarize" : "choose_pick";
}
