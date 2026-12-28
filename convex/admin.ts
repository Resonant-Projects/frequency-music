import { feedProposalZ } from "./shared/feedProposals";
import { requireDecisionUser } from "./decisionIdentity";
import { nextRevision } from "./shared/decisionIntents";
import { ConvexError, v } from "convex/values";
import { api } from "./_generated/api";
import { action, mutation, query } from "./_generated/server";
import { requireAuth } from "./auth";
import { readStat } from "./dashboard";
import { sourceBlockedReasonValidator, visibilityValidator } from "./schema";
import {
  setDisposition,
  settableSourceStatusValidator,
} from "./sourceDisposition";
import { setSourceVisibility } from "./sources";
import { feedReturnValidator } from "./validators";

// Intentionally public — read-only data, personal research tool.
export const workspaceSnapshot = query({
  args: {},
  returns: v.object({
    sources: v.number(),
    hypotheses: v.number(),
    recipes: v.number(),
    compositions: v.number(),
    weeklyBriefs: v.number(),
    feeds: v.number(),
  }),
  handler: async (ctx) => {
    const [sources, hypotheses, recipes, compositions, weeklyBriefs, feeds] =
      await Promise.all([
        readStat(ctx.db, "count.sources"),
        readStat(ctx.db, "count.hypotheses"),
        readStat(ctx.db, "count.recipes"),
        readStat(ctx.db, "count.compositions"),
        readStat(ctx.db, "count.weeklyBriefs"),
        readStat(ctx.db, "count.feeds"),
      ]);

    return {
      sources,
      hypotheses,
      recipes,
      compositions,
      weeklyBriefs,
      feeds,
    };
  },
});

// Intentionally public — read-only data, personal research tool.
export const listFeeds = query({
  args: {},
  returns: v.array(feedReturnValidator),
  handler: async (ctx) => {
    return await ctx.db.query("feeds").order("desc").collect();
  },
});

export const createFeed = mutation({
  args: {
    name: v.string(),
    url: v.string(),
    type: v.union(v.literal("rss"), v.literal("podcast"), v.literal("youtube")),
    category: v.optional(v.string()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.id("feeds"),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const { devBypassSecret: _devBypassSecret, ...createArgs } = args;
    const now = Date.now();
    return await ctx.db.insert("feeds", {
      revision: 0,
      ...createArgs,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const setFeedEnabled = mutation({
  args: {
    id: v.id("feeds"),
    enabled: v.boolean(),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const feed = await ctx.db.get("feeds", args.id);
    if (!feed) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Feed not found" });
    }

    if (
      args.enabled &&
      !feed.enabled &&
      feedProposalZ.safeParse(feed.metadata?.proposal).success
    )
      await requireDecisionUser(ctx);
    await ctx.db.patch("feeds", args.id, {
      revision: nextRevision(feed),
      enabled: args.enabled,
      updatedAt: Date.now(),
    });

    return null;
  },
});

export const setSourceStatus = mutation({
  args: {
    id: v.id("sources"),
    status: settableSourceStatusValidator,
    blockedReason: v.optional(sourceBlockedReasonValidator),
    blockedDetails: v.optional(v.string()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const source = await ctx.db.get("sources", args.id);
    if (!source) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Source not found" });
    }

    await setDisposition(ctx, source, {
      to: args.status,
      block: { reason: args.blockedReason, details: args.blockedDetails },
      asAdmin: true,
    });

    return null;
  },
});

export const promoteVisibility = mutation({
  args: {
    devBypassSecret: v.optional(v.string()),
    input: v.union(
      v.object({
        entityType: v.literal("sources"),
        id: v.id("sources"),
        visibility: visibilityValidator,
      }),
      v.object({
        entityType: v.literal("hypotheses"),
        id: v.id("hypotheses"),
        visibility: visibilityValidator,
      }),
      v.object({
        entityType: v.literal("recipes"),
        id: v.id("recipes"),
        visibility: visibilityValidator,
      }),
      v.object({
        entityType: v.literal("compositions"),
        id: v.id("compositions"),
        visibility: visibilityValidator,
      }),
      v.object({
        entityType: v.literal("weeklyBriefs"),
        id: v.id("weeklyBriefs"),
        visibility: visibilityValidator,
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const now = Date.now();
    const input = args.input;

    switch (input.entityType) {
      case "sources":
        {
          const source = await ctx.db.get("sources", input.id);
          if (!source)
            throw new ConvexError({
              code: "NOT_FOUND",
              message: "Source not found",
            });
          await setSourceVisibility(ctx, source, input.visibility);
        }
        break;
      case "hypotheses":
        await ctx.db.patch("hypotheses", input.id, {
          visibility: input.visibility,
          updatedAt: now,
        });
        break;
      case "recipes":
        await ctx.db.patch("recipes", input.id, {
          visibility: input.visibility,
          updatedAt: now,
        });
        break;
      case "compositions":
        await ctx.db.patch("compositions", input.id, {
          visibility: input.visibility,
          updatedAt: now,
        });
        break;
      case "weeklyBriefs":
        await ctx.db.patch("weeklyBriefs", input.id, {
          visibility: input.visibility,
          publishedAt: input.visibility === "public" ? now : undefined,
        });
        break;
      default:
        throw new ConvexError({
          code: "INVALID_ARGUMENT",
          message: "Unsupported entity type",
        });
    }

    return null;
  },
});

export const pollFeedsNow = action({
  args: { devBypassSecret: v.optional(v.string()) },
  returns: v.object({
    results: v.any(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    results: Record<string, { processed: number; errors: string[] }>;
  }> => {
    await requireAuth(ctx, args);
    return await ctx.runAction(api.ingest.pollAllFeeds, {
      devBypassSecret: args.devBypassSecret,
    });
  },
});
