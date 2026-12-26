// Pure cross-runtime contract module: imported by convex functions, web, and
// scripts. May import only convex/values, convex-helpers/validators, or zod —
// never convex/server or ./_generated/*.
import { v } from "convex/values";

export const studioPromptVariantsValidator = v.object({
  tenMinuteMd: v.string(),
  thirtyMinuteMd: v.string(),
  ninetyMinuteMd: v.string(),
});

export const recommendedActionValidator = v.object({
  kind: v.union(
    v.literal("advance_recipe"),
    v.literal("revive_recipe"),
    v.literal("expand_composition"),
    v.literal("compare_branch"),
    v.literal("prototype_hypothesis"),
  ),
  targetType: v.union(
    v.literal("hypothesis"),
    v.literal("recipe"),
    v.literal("composition"),
  ),
  targetId: v.string(),
  durationBucket: v.union(
    v.literal("10-minute"),
    v.literal("30-minute"),
    v.literal("90-minute"),
  ),
  reason: v.string(),
});

export const loopReportValidator = v.object({
  correspondences: v.object({
    newConjectures: v.number(),
    gainedEvidence: v.number(),
    contradicted: v.number(),
    autoRetired: v.number(),
    countsCapped: v.optional(v.boolean()),
    topMovers: v.array(
      v.object({
        correspondenceId: v.id("correspondences"),
        statement: v.string(),
        status: v.string(),
        evidenceDelta: v.number(),
      }),
    ),
  }),
  reviewQueue: v.object({
    pendingDrafts: v.number(),
    cap: v.number(),
    agentBlocked: v.boolean(),
    oldestPendingDays: v.optional(v.number()),
  }),
  experimentDebt: v.array(
    v.object({
      recipeId: v.id("recipes"),
      title: v.string(),
      state: v.union(
        v.literal("in_use_no_composition"),
        v.literal("composed_no_listening"),
      ),
      ageDays: v.number(),
    }),
  ),
  proposedFeeds: v.array(
    v.object({
      feedId: v.id("feeds"),
      name: v.string(),
      url: v.string(),
      rationale: v.string(),
    }),
  ),
  // True when the disabled-feed scan hit its bound — proposals beyond the
  // window may be omitted (mirror of correspondences.countsCapped).
  proposedFeedsCapped: v.optional(v.boolean()),
});
