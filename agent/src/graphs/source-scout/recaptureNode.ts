import { SCOUTED_TEXT_MIN_CHARS } from "../../../../convex/shared/agentContract";
import {
  createCrawlPage,
  type CrawledPage,
  type PageHint,
} from "../../tools/crawlTool.js";
import { callConvex } from "../../tools/convexTools.js";
import { redactError } from "../../shared/redactError.js";
import type {
  ScoutWriteResult,
  SourceScoutUpdate,
} from "../../state/sourceScoutState.js";
import {
  appendRemoteAuditEvent,
  type AgentAuditEvent,
  type ToolCaller,
} from "../shared/audit.js";
import { captureSourceAttempt } from "./captureAttempt.js";
import {
  MAX_BACKLOG_PAGES,
  MAX_RECAPTURES_PER_RUN,
  RECAPTURE_CONCURRENCY,
} from "./config.js";

type CaptureBacklogRow = {
  id: string;
  url: string;
  title?: string;
  query: string;
  rationale: string;
  updatedAt?: number;
};

function asCaptureBacklog(value: unknown): CaptureBacklogRow[] {
  const rows = (value as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((entry): CaptureBacklogRow[] => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const { id, url, title, query, rationale, updatedAt } = row;
    return typeof id === "string" &&
      typeof url === "string" &&
      typeof query === "string" &&
      typeof rationale === "string"
      ? [
          {
            id,
            url,
            query,
            rationale,
            ...(typeof title === "string" && title ? { title } : {}),
            ...(typeof updatedAt === "number" && Number.isFinite(updatedAt)
              ? { updatedAt }
              : {}),
          },
        ]
      : [];
  });
}

/**
 * Recapture mode: crawl eligible Scout URL-only Sources again with the current
 * capture chain, starting from backlogCursor when handed off by scheduled
 * enqueue, and write text through ingestScoutedSource with expectedUpdatedAt.
 */
export function createRecaptureSourcesNode(
  callTool: ToolCaller = callConvex,
  crawl: (
    url: string,
    hint?: PageHint,
  ) => Promise<CrawledPage | null> = createCrawlPage(),
) {
  return async (state: {
    agentRunId?: string;
    backlogCursor?: string | null;
  }): Promise<SourceScoutUpdate> => {
    if (!state.agentRunId)
      throw new Error("source-scout requires agentRunId provenance");
    const backlog: CaptureBacklogRow[] = [];
    let cursor: string | null = state.backlogCursor ?? null;
    let backlogIncomplete = false;
    for (let page = 0; ; page++) {
      if (page >= MAX_BACKLOG_PAGES) {
        backlogIncomplete = true;
        break;
      }
      const result = (await callTool("listScoutCaptureBacklog", {
        cursor,
      })) as { continueCursor?: unknown; isDone?: unknown } | null;
      backlog.push(...asCaptureBacklog(result));
      if (
        backlog.length >= MAX_RECAPTURES_PER_RUN ||
        result?.isDone !== false ||
        typeof result.continueCursor !== "string" ||
        result.continueCursor === cursor
      )
        break;
      cursor = result.continueCursor;
    }
    backlog.splice(MAX_RECAPTURES_PER_RUN);
    const pages: Array<CrawledPage | null> = backlog.map(() => null);
    let next = 0;
    await Promise.all(
      Array.from(
        { length: Math.min(RECAPTURE_CONCURRENCY, backlog.length) },
        async () => {
          while (next < backlog.length) {
            const index = next++;
            const row = backlog[index];
            if (!row) continue;
            try {
              pages[index] = await crawl(
                row.url,
                row.title ? { title: row.title } : undefined,
              );
            } catch (error) {
              console.warn(
                "[source-scout] Recapture crawl failed:",
                redactError(error),
              );
            }
          }
        },
      ),
    );
    const sourceWrites: ScoutWriteResult[] = [];
    const auditEvents: AgentAuditEvent[] = [];
    let captureFailureCount = 0;
    for (const [index, row] of backlog.entries()) {
      const crawled = pages[index];
      const page =
        crawled && crawled.text.trim().length >= SCOUTED_TEXT_MIN_CHARS
          ? crawled
          : null;
      const result = await captureSourceAttempt(
        {
          agentRunId: state.agentRunId,
          input: {
            url: row.url,
            title: row.title,
            query: row.query,
            rationale: row.rationale,
          },
          page,
          reportFailure: false,
          ...(row.updatedAt === undefined
            ? {}
            : { expectedUpdatedAt: row.updatedAt }),
        },
        callTool,
        crawl,
      );
      auditEvents.push(...result.auditEvents);
      if (result.failed) captureFailureCount++;
      if (!result.id || result.failed) continue;
      const write = {
        id: result.id,
        url: row.url,
        title: row.title ?? row.url,
        targetGap: "recapture",
        rationale: row.rationale,
        created: result.created,
        ...(result.enriched ? { enriched: true } : {}),
      };
      sourceWrites.push(write);
      auditEvents.push(
        ...(await appendRemoteAuditEvent(
          callTool,
          state.agentRunId,
          result.enriched ? "tool_call" : "decision",
          result.enriched
            ? "Source scout captured text for URL-only source"
            : "Source scout recapture left the source unchanged",
          write,
        )),
      );
    }
    return {
      sourceWrites,
      auditEvents,
      captureFailureCount,
      recaptureAttempted: backlog.length,
      recaptureBacklogIncomplete: backlogIncomplete,
    };
  };
}

export const recaptureSourcesNode = createRecaptureSourcesNode();
