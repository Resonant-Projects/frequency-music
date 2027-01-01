import { captureSourceAttempt } from "./captureAttempt.js";
import type { CaptureInput } from "../../../../convex/shared/operationRecovery";
import { ANTHROPIC_MODELS } from "../../../../convex/shared/llmPolicy.js";
import { z } from "zod";
import type {
  ScoutJudgment,
  ScoutQuery,
  ScoutSearchHit,
  ScoutTargets,
  ScoutWriteResult,
  SourceScoutState,
  SourceScoutUpdate,
} from "../../state/sourceScoutState.js";
import {
  createWebSearch,
  type WebSearchInput,
  type WebSearchResult,
} from "../../tools/searchTool.js";
import {
  createCrawlPage,
  type CrawledPage,
  type PageHint,
} from "../../tools/crawlTool.js";
import { callConvex } from "../../tools/convexTools.js";
import { redactError } from "../../shared/redactError.js";
import { resolveCurrentTraceUrl } from "../../tracing/currentTrace.js";
import {
  appendRemoteAuditEvent,
  finalizeRunCompleted,
  finalizeRunFailed,
  type AgentAuditEvent,
  type ToolCaller,
} from "../shared/audit.js";
import {
  createStructuredJudge,
  invokeJudgeOrError,
  type StructuredJudge,
} from "../shared/judge.js";
import {
  INGEST_CONCURRENCY,
  MAX_FEED_PROPOSALS_PER_RUN,
  MAX_RESULTS_PER_SEARCH,
  MAX_SEARCH_CALLS,
} from "./config.js";
export {
  createRecaptureSourcesNode,
  recaptureSourcesNode,
} from "./recaptureNode.js";
import {
  conjectureQueries,
  foundationQueries,
  queryPlanningPrompt,
  resultJudgePrompt,
  targetGapLabels,
} from "./prompts.js";
import { preflightUrls, selectSourceCandidates } from "./selectCandidates.js";

const scoutQuerySchema = z.object({
  query: z.string().trim().min(1),
  targetGap: z.string().trim().min(1),
  rationale: z.string().trim().min(1),
});

export const queryPlanOutputSchema = z.object({
  queries: z.array(scoutQuerySchema).max(MAX_SEARCH_CALLS),
});

export const scoutVerdictSchema = z.object({
  kind: z.enum(["source", "feed", "discard"]),
  relevanceNote: z.string().trim().min(1),
  targetGap: z.string().trim().min(1),
  evidenceLevelGuess: z.string().trim().min(1).optional(),
});

type QueryPlan = z.infer<typeof queryPlanOutputSchema>;
type QueryPlanner = StructuredJudge<QueryPlan>;
type ScoutJudge = StructuredJudge<z.infer<typeof scoutVerdictSchema>>;
type WebSearch = (
  input: WebSearchInput,
  context?: { agentRunId?: string; targetGap?: string },
) => Promise<WebSearchResult[]>;

function asTargets(value: unknown): ScoutTargets {
  if (!value || typeof value !== "object") {
    return { thinDomains: [], starvedConjectures: [] };
  }
  const candidate = value as Partial<ScoutTargets>;
  return {
    thinDomains: Array.isArray(candidate.thinDomains)
      ? candidate.thinDomains
      : [],
    starvedConjectures: Array.isArray(candidate.starvedConjectures)
      ? candidate.starvedConjectures
      : [],
  };
}

export function createFetchTargetsNode(callTool: ToolCaller = callConvex) {
  return async (state: { agentRunId?: string }): Promise<SourceScoutUpdate> => {
    const targets = asTargets(await callTool("getScoutTargets", {}));
    const auditEvents = await appendRemoteAuditEvent(
      callTool,
      state.agentRunId,
      "tool_call",
      "Fetched source-scout gap census",
      {
        thinDomains: targets.thinDomains.length,
        starvedConjectures: targets.starvedConjectures.length,
      },
    );
    return { targets, auditEvents };
  };
}

export const fetchTargetsNode = createFetchTargetsNode();

export function routeAfterTargets(state: Pick<SourceScoutState, "targets">) {
  const count =
    (state.targets?.thinDomains.length ?? 0) +
    (state.targets?.starvedConjectures.length ?? 0);
  return count === 0 ? "summarize" : "plan_queries";
}

export function createPlanQueriesNode(
  dependencies: { planner?: QueryPlanner; callTool?: ToolCaller } = {},
) {
  const callTool = dependencies.callTool ?? callConvex;
  const planner =
    dependencies.planner ??
    createStructuredJudge(queryPlanOutputSchema, ANTHROPIC_MODELS.sonnet);
  return async (state: {
    agentRunId?: string;
    traceUrl?: string;
    targets?: ScoutTargets;
  }): Promise<SourceScoutUpdate> => {
    const targets = state.targets ?? {
      thinDomains: [],
      starvedConjectures: [],
    };
    const planned = await invokeJudgeOrError({
      judge: planner,
      prompt: queryPlanningPrompt(targets),
      callTool,
      agentRunId: state.agentRunId,
      traceUrl: state.traceUrl,
      errorEventMessage: "Source scout could not plan search queries",
      errorEventPayload: (message) => ({ reason: "planner_error", message }),
    });
    const allowedGaps = new Set(targetGapLabels(targets));
    const modelQueries = planned.judgeError ? [] : planned.verdict.queries;
    const validQueries = modelQueries.filter((query) =>
      allowedGaps.has(query.targetGap),
    );
    // Every target receives a query before repeat searches consume the cap.
    // Deterministic fallbacks also preserve coverage during planner outages.
    const reservedQueries = [
      ...foundationQueries(targets),
      ...conjectureQueries(targets),
    ];
    const plannedQueries = reservedQueries.map(
      (query) =>
        validQueries.find(
          (candidate) => candidate.targetGap === query.targetGap,
        ) ?? query,
    );
    for (const query of validQueries) {
      if (
        !plannedQueries.some(
          (candidate) =>
            candidate.targetGap === query.targetGap &&
            candidate.query === query.query,
        )
      ) {
        plannedQueries.push(query);
      }
    }
    plannedQueries.splice(MAX_SEARCH_CALLS);
    const auditEvents = [
      ...planned.auditEvents,
      ...(await appendRemoteAuditEvent(
        callTool,
        state.agentRunId,
        "decision",
        "Planned need-directed source-scout queries",
        {
          planned: plannedQueries.length,
          rejectedUnknownGaps: modelQueries.length - validQueries.length,
          foundationFallbacks: foundationQueries(targets).filter(
            (query) =>
              !validQueries.some(
                (candidate) => candidate.targetGap === query.targetGap,
              ),
          ).length,
          conjectureFallbacks: conjectureQueries(targets).filter(
            (query) =>
              !validQueries.some(
                (candidate) => candidate.targetGap === query.targetGap,
              ),
          ).length,
          targetGaps: plannedQueries.map((query) => query.targetGap),
        },
      )),
    ];
    return {
      plannedQueries,
      auditEvents,
      plannerErrorCount: planned.judgeError ? 1 : 0,
    };
  };
}

export async function planQueriesNode(
  state: SourceScoutState,
): Promise<SourceScoutUpdate> {
  return await createPlanQueriesNode()(state);
}

export function routeAfterQueries(
  state: Pick<SourceScoutState, "plannedQueries">,
) {
  return state.plannedQueries.length === 0 ? "summarize" : "search_loop";
}

export function createSearchLoopNode(search: WebSearch = createWebSearch()) {
  return async (state: {
    agentRunId?: string;
    plannedQueries: ScoutQuery[];
  }): Promise<SourceScoutUpdate> => {
    const searchHits: ScoutSearchHit[] = [];
    for (const query of state.plannedQueries.slice(0, MAX_SEARCH_CALLS)) {
      const results = await search(
        { query: query.query, maxResults: MAX_RESULTS_PER_SEARCH },
        { agentRunId: state.agentRunId, targetGap: query.targetGap },
      );
      for (const result of results) searchHits.push({ query, result });
    }
    return { searchHits };
  };
}

export async function searchLoopNode(
  state: SourceScoutState,
): Promise<SourceScoutUpdate> {
  return await createSearchLoopNode()(state);
}

export function createJudgeResultsNode(
  dependencies: {
    judge?: ScoutJudge;
    callTool?: ToolCaller;
    resolveTraceUrl?: typeof resolveCurrentTraceUrl;
  } = {},
) {
  const callTool = dependencies.callTool ?? callConvex;
  const judge = dependencies.judge ?? createStructuredJudge(scoutVerdictSchema);
  const resolveTraceUrl =
    dependencies.resolveTraceUrl ?? resolveCurrentTraceUrl;
  return async (state: {
    agentRunId?: string;
    traceUrl?: string;
    searchHits: ScoutSearchHit[];
  }): Promise<SourceScoutUpdate> => {
    const judgments: ScoutJudgment[] = [];
    const auditEvents: AgentAuditEvent[] = [];
    let judgeErrorCount = 0;
    for (const searchHit of state.searchHits) {
      const judged = await invokeJudgeOrError({
        judge,
        prompt: resultJudgePrompt(searchHit, state.searchHits.length > 1),
        callTool,
        agentRunId: state.agentRunId,
        traceUrl: state.traceUrl,
        errorEventMessage:
          "Source scout discarded search result after judge error",
        errorEventPayload: (message) => ({
          url: searchHit.result.url,
          targetGap: searchHit.query.targetGap,
          reason: "judge_error",
          message,
        }),
      });
      auditEvents.push(...judged.auditEvents);
      if (judged.judgeError) {
        judgeErrorCount += 1;
        judgments.push({ searchHit, discardReason: judged.judgeError });
        continue;
      }
      const verdict = {
        ...judged.verdict,
        targetGap: searchHit.query.targetGap,
      };
      judgments.push({ searchHit, verdict });
      auditEvents.push(
        ...(await appendRemoteAuditEvent(
          callTool,
          state.agentRunId,
          "decision",
          "Source scout judged search result",
          {
            url: searchHit.result.url,
            kind: verdict.kind,
            relevanceNote: verdict.relevanceNote,
            targetGap: verdict.targetGap,
          },
        )),
      );
    }
    return {
      judgments,
      judgeErrorCount,
      auditEvents,
      traceUrl: await resolveTraceUrl(state.traceUrl),
    };
  };
}

export async function judgeResultsNode(
  state: SourceScoutState,
): Promise<SourceScoutUpdate> {
  return await createJudgeResultsNode()(state);
}

function rationaleFor(judgment: Extract<ScoutJudgment, { verdict: object }>) {
  return `${judgment.verdict.relevanceNote} Gap: ${judgment.verdict.targetGap}`;
}

function parsedPublishedAt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

// Maps each already-ingested URL to whether its Source still awaits capture.
async function existingSourceUrls(
  callTool: ToolCaller,
  urls: string[],
): Promise<Map<string, boolean>> {
  if (urls.length === 0) return new Map();
  try {
    const result = await callTool("findExistingSourceUrls", { urls });
    return new Map(
      (Array.isArray(result) ? result : []).flatMap(
        (entry): Array<[string, boolean]> => {
          const { url, needsText } = (entry ?? {}) as Record<string, unknown>;
          return typeof url === "string" ? [[url, needsText === true]] : [];
        },
      ),
    );
  } catch (error) {
    // The preflight only saves crawler work; intake still dedupes canonically.
    console.warn(
      "[source-scout] Existing-source preflight failed; crawling all candidates:",
      redactError(error),
    );
    return new Map();
  }
}

export function createIngestSourcesNode(
  callTool: ToolCaller = callConvex,
  crawl: (
    url: string,
    hint?: PageHint,
  ) => Promise<CrawledPage | null> = createCrawlPage(),
) {
  return async (state: {
    agentRunId?: string;
    judgments: ScoutJudgment[];
  }): Promise<SourceScoutUpdate> => {
    if (!state.agentRunId)
      throw new Error("source-scout requires agentRunId provenance");
    const sourceWrites: ScoutWriteResult[] = [];
    const auditEvents: AgentAuditEvent[] = [];
    const { candidates, spellings, mergedAliases } = selectSourceCandidates(
      state.judgments,
    );
    for (const merged of mergedAliases)
      auditEvents.push(
        ...(await appendRemoteAuditEvent(
          callTool,
          state.agentRunId,
          "decision",
          "Source scout merged judged aliases of one source",
          merged,
        )),
      );
    const known = await existingSourceUrls(callTool, preflightUrls(spellings));
    // Intake keys the URL verbatim. When a Source already exists under a
    // provider's original spelling, ingest that spelling so it dedupes.
    const intakeUrls = spellings.map(
      (urls) => urls.find((url) => known.has(url)) ?? urls[0],
    );
    // Duplicate intake stores text only for a scout URL-only Source whose
    // earlier capture failed, so every other known URL skips the crawl.
    const outcomes: Array<
      | { ok: true; page: CrawledPage | null }
      | { ok: false; error: unknown }
      | undefined
    > = intakeUrls.map(() => undefined);
    const queue = intakeUrls.flatMap((url, index) =>
      known.has(url) && !known.get(url) ? [] : [{ index, url }],
    );
    let nextCrawl = 0;
    await Promise.all(
      Array.from(
        { length: Math.min(INGEST_CONCURRENCY, queue.length) },
        async () => {
          while (nextCrawl < queue.length) {
            const job = queue[nextCrawl++];
            if (!job) continue;
            try {
              outcomes[job.index] = {
                ok: true,
                page: await crawl(job.url, {
                  title: candidates[job.index]?.searchHit.result.title,
                }),
              };
            } catch (error) {
              outcomes[job.index] = { ok: false, error };
            }
          }
        },
      ),
    );
    let captureFailureCount = 0;
    for (const [index, judgment] of candidates.entries()) {
      const rationale = rationaleFor(judgment);
      const publishedAt = parsedPublishedAt(
        judgment.searchHit.result.publishedAt,
      );
      const url = intakeUrls[index] ?? judgment.searchHit.result.url;
      const outcome = outcomes[index];
      const result = await captureSourceAttempt(
        {
          agentRunId: state.agentRunId,
          input: {
            url,
            title: judgment.searchHit.result.title,
            ...(publishedAt === undefined ? {} : { publishedAt }),
            query: judgment.searchHit.query.query,
            rationale,
          },
          skipCapture: !outcome,
        },
        callTool,
        () =>
          !outcome
            ? Promise.resolve(null)
            : outcome.ok
              ? Promise.resolve(outcome.page)
              : Promise.reject(outcome.error),
      );
      auditEvents.push(...result.auditEvents);
      if (result.failed) captureFailureCount++;
      if (!result.id) continue;
      const enriched = result.enriched === true;
      const write = {
        id: result.id,
        url,
        title: judgment.searchHit.result.title,
        targetGap: judgment.verdict.targetGap,
        rationale,
        created: result.created === true,
        ...(enriched ? { enriched } : {}),
      };
      sourceWrites.push(write);
      auditEvents.push(
        ...(await appendRemoteAuditEvent(
          callTool,
          state.agentRunId,
          write.created || enriched ? "tool_call" : "decision",
          write.created
            ? "Source scout ingested candidate source"
            : enriched
              ? "Source scout captured text for URL-only source"
              : "Source scout skipped duplicate source",
          {
            ...write,
            query: judgment.searchHit.query.query,
          },
        )),
      );
    }
    return { sourceWrites, auditEvents, captureFailureCount };
  };
}

export const ingestSourcesNode = createIngestSourcesNode();

export function routeAtStart(
  state: Pick<SourceScoutState, "mode" | "recovery">,
) {
  if (state.recovery) return "recover_capture";
  return state.mode === "recapture" ? "recapture_sources" : "fetch_targets";
}

function feedType(url: string): "rss" | "podcast" | "youtube" {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.includes("youtube.com") ||
      parsed.hostname === "youtu.be"
    )
      return "youtube";
    if (/podcast|audio/i.test(parsed.pathname)) return "podcast";
  } catch {
    // The tool schema rejects invalid URLs; default only keeps this helper total.
  }
  return "rss";
}

export function createProposeFeedsNode(callTool: ToolCaller = callConvex) {
  return async (state: {
    agentRunId?: string;
    judgments: ScoutJudgment[];
  }): Promise<SourceScoutUpdate> => {
    if (!state.agentRunId)
      throw new Error("source-scout requires agentRunId provenance");
    const feedWrites: ScoutWriteResult[] = [];
    const auditEvents: AgentAuditEvent[] = [];
    const seenUrls = new Set<string>();
    const candidates = state.judgments
      .filter(
        (judgment): judgment is Extract<ScoutJudgment, { verdict: object }> =>
          judgment.verdict?.kind === "feed",
      )
      .filter((judgment) => {
        const url = judgment.searchHit.result.url;
        if (seenUrls.has(url)) return false;
        seenUrls.add(url);
        return true;
      })
      .slice(0, MAX_FEED_PROPOSALS_PER_RUN);
    for (const judgment of candidates) {
      const url = judgment.searchHit.result.url;
      const rationale = rationaleFor(judgment);
      try {
        const result = (await callTool("proposeFeed", {
          name: judgment.searchHit.result.title,
          url,
          type: feedType(url),
          rationale,
          sampleItems: [
            {
              title: judgment.searchHit.result.title,
              url: judgment.searchHit.result.url,
              snippet: judgment.searchHit.result.snippet,
              ...(judgment.searchHit.result.publishedAt
                ? { publishedAt: judgment.searchHit.result.publishedAt }
                : {}),
            },
          ],
          agentRunId: state.agentRunId,
        })) as { id?: unknown; created?: unknown };
        if (typeof result.id !== "string") {
          throw new Error("proposeFeed returned no feed id");
        }
        const write = {
          id: result.id,
          url,
          title: judgment.searchHit.result.title,
          targetGap: judgment.verdict.targetGap,
          rationale,
          created: result.created === true,
        };
        feedWrites.push(write);
        auditEvents.push(
          ...(await appendRemoteAuditEvent(
            callTool,
            state.agentRunId,
            write.created ? "tool_call" : "decision",
            write.created
              ? "Source scout proposed disabled feed"
              : "Source scout skipped duplicate feed",
            write,
          )),
        );
      } catch (error) {
        auditEvents.push(
          ...(await appendRemoteAuditEvent(
            callTool,
            state.agentRunId,
            "error",
            "Source scout feed proposal failed",
            { url, error: redactError(error) },
          )),
        );
      }
    }
    return { feedWrites, auditEvents };
  };
}

export const proposeFeedsNode = createProposeFeedsNode();

export function createSummarizeNode(callTool: ToolCaller = callConvex) {
  return async (state: SourceScoutState): Promise<SourceScoutUpdate> => {
    if (state.mode === "recapture") {
      const captured = state.sourceWrites.filter((write) => write.enriched);
      // finalizeRunCompleted identifies the graph by this prefix.
      const summary = `source-scout completed: recapture captured ${captured.length} of ${state.recaptureAttempted} URL-only sources; ${state.captureFailureCount ?? 0} failed attempts${state.recaptureBacklogIncomplete ? " (backlog scan stopped at its page budget)" : ""}${captured.length ? `: ${captured.map((write) => write.title).join(" | ")}` : ""}`;
      const auditEvents = await finalizeRunCompleted(
        callTool,
        state.agentRunId,
        summary,
        state.traceUrl,
      );
      return { summary, auditEvents };
    }
    const gapCount =
      (state.targets?.thinDomains.length ?? 0) +
      (state.targets?.starvedConjectures.length ?? 0);
    const sourcesCreated = state.sourceWrites.filter(
      (write) => write.created,
    ).length;
    const sourcesEnriched = state.sourceWrites.filter(
      (write) => write.enriched,
    ).length;
    const feedsCreated = state.feedWrites.filter(
      (write) => write.created,
    ).length;
    const duplicates =
      state.sourceWrites.length +
      state.feedWrites.length -
      sourcesCreated -
      sourcesEnriched -
      feedsCreated;
    const rationales = [...state.sourceWrites, ...state.feedWrites]
      .map((write) => `${write.title}: ${write.rationale}`)
      .join(" | ");
    const plannerFailed = (state.plannerErrorCount ?? 0) > 0;
    const judged = state.judgments?.length ?? 0;
    const allJudgesFailed = judged > 0 && state.judgeErrorCount === judged;
    const noModelCallWorked =
      gapCount > 0 && (allJudgesFailed || (plannerFailed && judged === 0));
    const summary =
      gapCount === 0
        ? "source-scout completed: no research gaps"
        : plannerFailed && !state.plannedQueries?.length
          ? `source-scout failed: query planning failed for ${gapCount} research gaps; no searches run (planner error)`
          : plannerFailed && judged === 0
            ? `source-scout failed: query planning failed for ${gapCount} research gaps; the fallback searches found nothing to judge (planner error)`
            : allJudgesFailed
              ? `source-scout failed: zero judgments; ${state.judgeErrorCount} judge errors discarded`
              : `source-scout completed: ${sourcesCreated} sources ingested, ${sourcesEnriched ? `${sourcesEnriched} URL-only sources captured, ` : ""}${feedsCreated} feeds proposed, ${duplicates} duplicates skipped, ${state.judgeErrorCount} judge errors, ${state.captureFailureCount ?? 0} failed captures${plannerFailed ? "; used foundational queries after planner error" : ""}${rationales ? `. Rationale: ${rationales}` : ""}`;
    const auditEvents = noModelCallWorked
      ? await finalizeRunFailed(
          callTool,
          state.agentRunId,
          summary,
          state.judgments?.find((j) => j.discardReason)?.discardReason?.message,
          state.traceUrl,
        )
      : await finalizeRunCompleted(
          callTool,
          state.agentRunId,
          summary,
          state.traceUrl,
        );
    return { summary, auditEvents };
  };
}

export const summarizeNode = createSummarizeNode();

export async function recoverCaptureNode(
  state: SourceScoutState,
): Promise<SourceScoutUpdate> {
  if (!state.agentRunId) throw new Error("Source Scout provenance required");
  const recovery = (await callConvex("getCaptureRecovery", {
    agentRunId: state.agentRunId,
  })) as { failureId: string; input: CaptureInput } | null;
  if (!recovery) {
    const summary =
      "source-scout completed: no eligible capture recovery remains";
    await finalizeRunCompleted(callConvex, state.agentRunId, summary);
    return { summary };
  }
  const result = await captureSourceAttempt({
    agentRunId: state.agentRunId,
    input: recovery.input,
    reportFailure: false,
  });
  await callConvex("finishCaptureRecovery", {
    agentRunId: state.agentRunId,
    failureId: recovery.failureId,
    success: !result.failed,
  });
  const summary = `source-scout completed: recovery ${result.failed ? "failed" : "completed"}`;
  await finalizeRunCompleted(callConvex, state.agentRunId, summary);
  return {
    summary,
    auditEvents: result.auditEvents,
    captureFailureCount: result.failed ? 1 : 0,
  };
}
