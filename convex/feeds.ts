import { requireDecisionUser } from "./decisionIdentity";
import { nextRevision } from "./shared/decisionIntents";
import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
  query,
} from "./_generated/server";
import { requireAuth } from "./auth";
import { MAX_FEED_ENABLE_STATE_IDS } from "./shared/agentContract";
import { feedProposalZ } from "./shared/feedProposals";
import { feedReturnValidator } from "./validators";

// ============================================================================
// QUERIES
// ============================================================================

export const listEnabled = query({
  args: {},
  returns: v.array(feedReturnValidator),
  handler: async (ctx) => {
    return await ctx.db
      .query("feeds")
      .withIndex("by_enabled", (q) => q.eq("enabled", true))
      .collect();
  },
});

export const list = query({
  args: {},
  returns: v.array(feedReturnValidator),
  handler: async (ctx) => {
    return await ctx.db.query("feeds").collect();
  },
});

export const get = query({
  args: { id: v.id("feeds") },
  returns: v.union(feedReturnValidator, v.null()),
  handler: async (ctx, args) => {
    return await ctx.db.get("feeds", args.id);
  },
});

/**
 * Get the live enable state for a bounded set of feeds.
 */
export const getByIds = query({
  args: { ids: v.array(v.id("feeds")) },
  returns: v.array(
    v.object({
      id: v.id("feeds"),
      enabled: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    if (args.ids.length > MAX_FEED_ENABLE_STATE_IDS) {
      throw new ConvexError(
        `Feed enable-state lookup accepts at most ${MAX_FEED_ENABLE_STATE_IDS} ids`,
      );
    }
    const feeds = await Promise.all(args.ids.map((id) => ctx.db.get(id)));
    return feeds.flatMap((feed) =>
      feed === null ? [] : [{ id: feed._id, enabled: feed.enabled }],
    );
  },
});

// ============================================================================
// MUTATIONS
// ============================================================================

export const create = mutation({
  args: {
    name: v.string(),
    url: v.string(),
    type: v.union(v.literal("rss"), v.literal("podcast"), v.literal("youtube")),
    category: v.optional(v.string()),
    pollIntervalMs: v.optional(v.number()),
    metadata: v.optional(v.any()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.id("feeds"),
  handler: async (ctx, args) => {
    const { devBypassSecret: _devBypassSecret, ...createArgs } = args;
    await requireAuth(ctx, args);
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

const proposalSampleItemValidator = v.object({
  title: v.string(),
  url: v.string(),
  snippet: v.string(),
  publishedAt: v.optional(v.string()),
});

/** Insert a human-enable-only recurring feed proposal from Source Scout. */
export const proposeFeed = internalMutation({
  args: {
    name: v.string(),
    url: v.string(),
    type: v.union(v.literal("rss"), v.literal("podcast"), v.literal("youtube")),
    rationale: v.string(),
    sampleItems: v.array(proposalSampleItemValidator),
    agentRunId: v.id("agentRuns"),
  },
  returns: v.object({ id: v.id("feeds"), created: v.boolean() }),
  handler: async (ctx, args) => {
    if (!(await ctx.db.get("agentRuns", args.agentRunId))) {
      throw new Error("Agent run not found");
    }
    const existing = await ctx.db
      .query("feeds")
      .withIndex("by_url", (q) => q.eq("url", args.url))
      .first();
    if (existing) return { id: existing._id, created: false };

    const now = Date.now();
    // Validated against the shared reader contract (weekly brief consumes
    // metadata.proposal via feedProposalZ) so writer and reader cannot drift.
    const proposal = feedProposalZ.parse({
      agentRunId: args.agentRunId,
      rationale: args.rationale,
      sampleItems: args.sampleItems,
    });
    const id = await ctx.db.insert("feeds", {
      revision: 0,
      name: args.name,
      url: args.url,
      type: args.type,
      enabled: false,
      metadata: { proposal },
      createdAt: now,
      updatedAt: now,
    });
    return { id, created: true };
  },
});

export const updateLastPolled = internalMutation({
  args: {
    id: v.id("feeds"),
    lastPolledAt: v.number(),
    lastItemAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const feed = await ctx.db.get("feeds", args.id);
    if (!feed) throw new ConvexError("Feed not found");
    await ctx.db.patch("feeds", args.id, {
      revision: nextRevision(feed),
      lastPolledAt: args.lastPolledAt,
      // A poll that found nothing new carries no date.
      ...(args.lastItemAt === undefined ? {} : { lastItemAt: args.lastItemAt }),
      ...(feed.metadata?.pollFailure
        ? { metadata: { ...feed.metadata, pollFailure: undefined } }
        : {}),
      updatedAt: Date.now(),
    });
  },
});

/** Keep the last poll failure on the feed until a poll succeeds. */
export const recordPollFailure = internalMutation({
  args: { id: v.id("feeds"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const feed = await ctx.db.get("feeds", args.id);
    if (!feed) return null;
    const now = Date.now();
    const previous = feed.metadata?.pollFailure;
    await ctx.db.patch("feeds", args.id, {
      metadata: {
        ...feed.metadata,
        pollFailure: {
          error: args.error.slice(0, 500),
          since: previous?.since ?? now,
          count: (previous?.count ?? 0) + 1,
        },
      },
      revision: nextRevision(feed),
      updatedAt: now,
    });
    return null;
  },
});

export const setEnabled = mutation({
  args: {
    id: v.id("feeds"),
    enabled: v.boolean(),
    disabledReason: v.optional(v.string()),
    devBypassSecret: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    const feed = await ctx.db.get("feeds", args.id);
    if (!feed) return null;
    const metadata =
      typeof feed.metadata === "object" && feed.metadata !== null
        ? feed.metadata
        : {};
    if (
      args.enabled &&
      !feed.enabled &&
      feedProposalZ.safeParse(feed.metadata?.proposal).success
    )
      await requireDecisionUser(ctx);
    await ctx.db.patch("feeds", args.id, {
      revision: nextRevision(feed),
      enabled: args.enabled,
      metadata:
        !args.enabled && args.disabledReason
          ? { ...metadata, disabledReason: args.disabledReason }
          : feed.metadata,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("feeds"), devBypassSecret: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAuth(ctx, args);
    await ctx.db.delete("feeds", args.id);
    return null;
  },
});

// ============================================================================
// SEED DATA - Initial feeds from source document
// ============================================================================

export const seedInitialFeeds = internalMutation({
  args: {},
  returns: v.array(
    v.object({
      name: v.string(),
      id: v.id("feeds"),
      created: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const now = Date.now();
    const feeds = [
      // === Magazines ===
      {
        name: "Quanta Magazine",
        url: "https://api.quantamagazine.org/feed/",
        type: "rss" as const,
        category: "magazine",
      },
      {
        name: "Nautilus",
        url: "https://nautil.us/feed/",
        type: "rss" as const,
        category: "magazine",
      },

      // === Podcasts ===
      {
        name: "Music and the Brain Podcast",
        url: "https://www.loc.gov/podcasts/musicandthebrain/feed/",
        type: "podcast" as const,
        category: "podcast",
      },

      // === YouTube Channels ===
      {
        name: "3Blue1Brown",
        url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw",
        type: "youtube" as const,
        category: "youtube",
      },
      {
        name: "Adam Neely",
        url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCnkp4xDOwqqJD7sSM3xdUiQ",
        type: "youtube" as const,
        category: "youtube",
      },
      {
        name: "David Bennett Piano",
        url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCz2iUx-Imr6HgDC3zAFpjOw",
        type: "youtube" as const,
        category: "youtube",
      },
      {
        name: "CymaScope",
        url: "https://www.youtube.com/feeds/videos.xml?channel_id=UChfmWGYc-CA1KwFRqVL9-9w",
        type: "youtube" as const,
        category: "youtube",
      },
      {
        name: "Andrew Huang",
        url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCdcemy56JtVTrsFIOoqvV8g",
        type: "youtube" as const,
        category: "youtube",
      },

      // === Academic/Research (RSS where available) ===
      {
        name: "BRAMS News",
        url: "https://brams.org/feed/",
        type: "rss" as const,
        category: "lab",
      },
    ];

    const results = [];
    for (const feed of feeds) {
      const existing = await ctx.db
        .query("feeds")
        .withIndex("by_url", (q) => q.eq("url", feed.url))
        .first();

      if (!existing) {
        const id = await ctx.db.insert("feeds", {
          revision: 0,
          ...feed,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        });
        results.push({ name: feed.name, id, created: true });
      } else {
        results.push({ name: feed.name, id: existing._id, created: false });
      }
    }

    return results;
  },
});

/** Called only after a human confirmation and its target revision check. */
export async function applyFeedProposal(ctx: MutationCtx, id: Id<"feeds">) {
  const feed = await ctx.db.get(id);
  if (
    !feed ||
    feed.enabled ||
    !feedProposalZ.safeParse(feed.metadata?.proposal).success
  )
    throw new ConvexError("Feed is not a disabled proposal");
  await ctx.db.patch(id, {
    enabled: true,
    revision: nextRevision(feed),
    updatedAt: Date.now(),
  });
  return id;
}
