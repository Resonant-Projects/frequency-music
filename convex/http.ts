import { httpRouter } from "convex/server";
import { discordSignerHttp, telegramSignerHttp } from "./decisionSignerRuntime";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { agentToolHttpHandlers } from "./agentToolsHttp";
import { constantTimeEqual } from "./auth";
import { isRssTextKind, type RssTextKind } from "./externalSource";
import {
  buildFeedXml,
  feedTokenMatches,
  podcastPublicBaseUrl,
} from "./podcast";
import { AGENT_TOOL_NAMES } from "./shared/agentToolManifest";
import { generateDedupeKey } from "./sourceUtils";

const http = httpRouter();

http.route({
  path: "/discord/interactions",
  method: "POST",
  handler: httpAction(discordSignerHttp),
});
http.route({
  pathPrefix: "/telegram/webhook/",
  method: "POST",
  handler: httpAction(telegramSignerHttp),
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

function getConfiguredSecret() {
  return process.env.INGEST_SHARED_SECRET ?? process.env.N8N_INGEST_SECRET;
}

function isAuthorized(request: Request, payloadSecret?: string): boolean {
  const expected = getConfiguredSecret();
  if (!expected) {
    // Fail closed: deny all requests when no secret is configured to prevent
    // accidental public access in production. Set INGEST_SHARED_SECRET to enable.
    console.error(
      "isAuthorized: No INGEST_SHARED_SECRET configured — denying all ingest requests.",
    );
    return false;
  }

  const authHeader = request.headers.get("x-ingest-secret") ?? undefined;
  const candidate = payloadSecret ?? authHeader;
  return Boolean(candidate && constantTimeEqual(candidate, expected));
}

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(() => json({ ok: true }) as unknown as Promise<Response>),
});

// Private podcast feed: /podcast/<token>/feed.xml. Wrong token → 404.
http.route({
  pathPrefix: "/podcast/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const path = new URL(request.url).pathname;
    const match = path.match(/^\/podcast\/([^/]+)\/feed\.xml$/);
    if (
      !match ||
      !(await feedTokenMatches(match[1] ?? "", process.env.PODCAST_FEED_TOKEN))
    ) {
      return new Response("Not found", { status: 404 });
    }
    const publicBaseUrl = podcastPublicBaseUrl();
    const episodes = await ctx.runQuery(internal.podcast.listFeedEpisodes, {});
    const xml = buildFeedXml({
      title: "Frequency Music, private",
      publicBaseUrl,
      episodes,
    });
    return new Response(xml, {
      status: 200,
      headers: {
        "content-type": "application/rss+xml; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }),
});

for (const name of AGENT_TOOL_NAMES) {
  http.route({
    path: `/agent-tools/${name}`,
    method: "POST",
    handler: agentToolHttpHandlers[name],
  });
}

http.route({
  path: "/ingest/notion",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const payload = (await request.json()) as {
      secret?: string;
      notionPageId: string;
      title?: string;
      tags?: string[];
      lastEditedAt?: number;
      contentText?: string;
      sourceUrl?: string;
    };

    if (!payload?.notionPageId) {
      return json({ error: "notionPageId is required" }, 400);
    }

    if (!isAuthorized(request, payload.secret)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const result = await ctx.runMutation(internal.sources.upsertExternal, {
      dedupeKey: generateDedupeKey("notion", {
        notionPageId: payload.notionPageId,
      }),
      type: "notion",
      title: payload.title,
      notionPageId: payload.notionPageId,
      canonicalUrl: payload.sourceUrl,
      rawText: payload.contentText,
      tags: payload.tags,
      metadata: {
        lastEditedAt: payload.lastEditedAt,
      },
    });

    return json({ ok: true, ...result });
  }),
});

http.route({
  path: "/ingest/rssItem",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const payload = (await request.json()) as {
      secret?: string;
      feedUrl: string;
      guid: string;
      title?: string;
      link?: string;
      publishedAt?: number;
      summaryText?: string;
      textKind?: RssTextKind;
    };

    if (!payload?.feedUrl || !payload?.guid) {
      return json({ error: "feedUrl and guid are required" }, 400);
    }

    if (payload.textKind !== undefined && !isRssTextKind(payload.textKind)) {
      return json({ error: 'textKind must be "summary" or "full"' }, 400);
    }

    if (!isAuthorized(request, payload.secret)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const result = await ctx.runMutation(internal.sources.upsertExternal, {
      dedupeKey: generateDedupeKey("rss", {
        feedUrl: payload.feedUrl,
        rssGuid: payload.guid,
        canonicalUrl: payload.link,
      }),
      type: "rss",
      title: payload.title,
      canonicalUrl: payload.link,
      publishedAt: payload.publishedAt,
      feedUrl: payload.feedUrl,
      rssGuid: payload.guid,
      rawText: payload.summaryText,
      rssTextKind: payload.textKind,
    });

    return json({ ok: true, ...result });
  }),
});

http.route({
  path: "/ingest/url",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const payload = (await request.json()) as {
      secret?: string;
      url: string;
      title?: string;
      rawText?: string;
      tags?: string[];
    };

    if (!payload?.url) {
      return json({ error: "url is required" }, 400);
    }

    if (!isAuthorized(request, payload.secret)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const result = await ctx.runMutation(internal.sources.upsertExternal, {
      dedupeKey: generateDedupeKey("url", { canonicalUrl: payload.url }),
      type: "url",
      title: payload.title,
      canonicalUrl: payload.url,
      rawText: payload.rawText,
      tags: payload.tags,
    });

    return json({ ok: true, ...result });
  }),
});

export default http;
