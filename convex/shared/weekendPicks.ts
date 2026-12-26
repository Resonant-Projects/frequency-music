// Pure cross-runtime contract module: imported by convex functions, the
// worker and web. May import only convex/values, convex-helpers, zod or other
// shared modules — never convex/server or ./_generated/*.
import { zid, zodToConvexFields } from "convex-helpers/server/zod4";
import { literals } from "convex-helpers/validators";
import { v } from "convex/values";
import { z } from "zod";
import { evidenceStanceZ } from "./correspondences";
import { recipeProtocolZ } from "./draftPayloads";
import { RECIPE_STATUSES } from "./statuses";

/** The worker graph that chooses a Weekend Pick. */
export const WEEKEND_PICK_GRAPH = "weekly-brief";
export const WEEKEND_PICK_MAX_REASONS = 5;
export const WEEKEND_PICK_MAX_OTHERS = 2;
export const WEEKEND_PICK_NOTE_MAX_CHARS = 1_000;

const textZ = z.string().trim().min(1).max(600);

export const weekendPickMinutesZ = z.union([
  z.literal(10),
  z.literal(30),
  z.literal(90),
]);

export const weekendPickPayloadZ = z.object({
  recipeId: zid("recipes"),
  minutes: weekendPickMinutesZ,
  /** The one thing that differs between version A and version B. */
  changeMd: textZ,
  listenForMd: textZ,
  reasons: z
    .array(
      z.object({
        claimId: zid("claims"),
        textMd: textZ,
        stance: evidenceStanceZ,
      }),
    )
    .min(1)
    .max(WEEKEND_PICK_MAX_REASONS),
  others: z
    .array(z.object({ recipeId: zid("recipes"), whyNotMd: textZ }))
    .max(WEEKEND_PICK_MAX_OTHERS),
});

export const weekendPickStateZ = z.enum([
  "offered",
  "taken",
  "made",
  "heard",
  "passed",
]);

export const weekendPickContextZ = z.object({
  brief: z
    .object({
      briefId: zid("weeklyBriefs"),
      weekOf: z.string(),
      campaignQuestion: z.string().optional(),
      hasPick: z.boolean(),
    })
    .nullable(),
  history: z.array(
    z.object({
      title: z.string(),
      minutes: weekendPickMinutesZ,
      state: weekendPickStateZ,
      noteMd: z.string().optional(),
    }),
  ),
  candidates: z.array(
    z.object({
      recipeId: zid("recipes"),
      title: z.string(),
      whyThisMatters: z.string().optional(),
      question: z.string(),
      hypothesis: z.string(),
      protocol: recipeProtocolZ.optional(),
      /** The recipe text, cut at 2,000 characters. */
      detailMd: z.string(),
      status: z.enum(["draft", "in_use"]),
      starterKitReady: z.boolean(),
    }),
  ),
});

export type WeekendPickPayload = z.infer<typeof weekendPickPayloadZ>;
export type WeekendPickContext = z.infer<typeof weekendPickContextZ>;
export type WeekendPickState = z.infer<typeof weekendPickStateZ>;

/** The fields of the weekendPicks table. */
export const weekendPickFields = {
  weeklyBriefId: v.id("weeklyBriefs"),
  agentRunId: v.id("agentRuns"),
  ...zodToConvexFields(weekendPickPayloadZ.shape),
  answer: v.optional(literals("take", "pass")),
  noteMd: v.optional(v.string()),
  recipeStatusBeforeTake: v.optional(literals(...RECIPE_STATUSES)),
  createdAt: v.number(),
};
