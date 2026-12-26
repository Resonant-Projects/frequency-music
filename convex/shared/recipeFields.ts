// Pure cross-runtime contract module: imported by convex functions, web, and
// scripts. May import only convex/values, convex-helpers/validators, or zod —
// never convex/server or ./_generated/*.
import { v } from "convex/values";

// Machine-verification result attached to a recipe by the plan-05 verifier.
export const recipeVerificationValidator = v.object({
  passed: v.boolean(),
  checks: v.array(
    v.object({
      name: v.string(),
      passed: v.boolean(),
      detail: v.optional(v.string()),
    }),
  ),
  notes: v.optional(v.string()),
  artifacts: v.array(v.string()),
  verifiedAt: v.number(),
});

export const recipeStarterKitValidator = v.object({
  generatedAt: v.number(),
  path: v.string(),
  manifest: v.array(v.string()),
});
