import { Effect } from "effect";
import { requestDeadline, startMaintenance } from "./maintenance.js";
import { workerOutbox } from "../shared/outbox.js";
import { graph as failureInvestigationGraph } from "../graphs/failure-investigation/index.js";
// Production worker runner.
//
// Polls the Convex agent-tool surface for the oldest queued agentRun, maps it to
// a compiled LangGraph, executes it (streaming node decisions to the audit
// surface), and ensures the run reaches a terminal status without double-marking.
//
// Concurrency is fixed at 1: each poll fully awaits the claimed run before
// claiming another. SIGTERM/SIGINT stops future claims and waits for any
// outstanding claim, active graph, and terminal writes to finish.
//
// All live calls are guarded on a Convex URL + AGENT_TOOL_SECRET; if either is
// missing the process prints a message and exits cleanly.

import { hostname } from "node:os";
import { pathToFileURL } from "node:url";

import { HEARTBEAT_INTERVAL_MS } from "../../../convex/shared/agentContract";
import { callConvex } from "../tools/convexTools.js";
import { graph as researchPipelineGraph } from "../graphs/research-pipeline/index.js";
import { graph as correspondenceMinerGraph } from "../graphs/correspondence-miner/index.js";
import { graph as evidenceHunterGraph } from "../graphs/evidence-hunter/index.js";
import { graph as hypothesisDrafterGraph } from "../graphs/hypothesis-drafter/index.js";
import { graph as hypothesisTournamentGraph } from "../graphs/hypothesis-tournament/graph.js";
import { graph as sourceScoutGraph } from "../graphs/source-scout/index.js";
import { graph as transcriptCaptureGraph } from "../graphs/transcript-capture/index.js";
import { agent as weeklyBriefAgent } from "../agents/weekly-brief/index.js";
import { loadRootEnvLocalForResearchSmoke } from "../../scripts/smoke-research-pipeline.js";
import {
  normalizeConvexSiteUrlEnv,
  resolveWorkerPollIntervalMs,
} from "./config.js";
import {
  buildGraphInvocation,
  isKnownGraphName,
  redactError,
  summarizeNodeUpdate,
  TERMINAL_STATUS_OWNER,
  type ClaimedRun,
  type KnownGraphName,
} from "./graphInput.js";

import { runWorkerLoopEffect } from "./lifecycle.js";
import {
  createLivenessReporter,
  type LivenessReporter,
  parseLivenessPushUrl,
} from "./liveness.js";

type StreamableGraph = {
  stream: (
    input: never,
    options: {
      streamMode: "updates";
      configurable: { agentRunId: string };
    },
  ) => Promise<AsyncIterable<unknown>>;
};

const GRAPHS: Record<KnownGraphName, StreamableGraph> = {
  "failure-investigation":
    failureInvestigationGraph as unknown as StreamableGraph,
  "research-pipeline": researchPipelineGraph as unknown as StreamableGraph,
  "weekly-brief": weeklyBriefAgent as unknown as StreamableGraph,
  "correspondence-miner":
    correspondenceMinerGraph as unknown as StreamableGraph,
  "evidence-hunter": evidenceHunterGraph as unknown as StreamableGraph,
  "hypothesis-drafter": hypothesisDrafterGraph as unknown as StreamableGraph,
  "source-scout": sourceScoutGraph as unknown as StreamableGraph,
  "transcript-capture": transcriptCaptureGraph as unknown as StreamableGraph,
  "hypothesis-tournament":
    hypothesisTournamentGraph as unknown as StreamableGraph,
};

const POLL_INTERVAL_MS = resolveWorkerPollIntervalMs(
  process.env.WORKER_POLL_INTERVAL_MS,
);

function log(message: string, ...rest: unknown[]): void {
  console.log(`[worker] ${message}`, ...rest);
}

// Set once in main(). Every call site that proves the loop is executing routes
// through markWorkerAlive so an unconfigured worker stays a no-op.
let liveness: LivenessReporter | null = null;

function markWorkerAlive(): void {
  liveness?.markAlive();
}

function hasLiveConfig(): boolean {
  return Boolean(process.env.CONVEX_SITE_URL && process.env.AGENT_TOOL_SECRET);
}

async function appendNodeEvent(
  runId: string,
  node: string,
  update: unknown,
): Promise<void> {
  try {
    await callConvex("appendAgentRunEvent", {
      runId,
      kind: "node",
      message: `Worker executed graph node '${node}'`,
      payload: summarizeNodeUpdate(node, update),
    });
    markWorkerAlive();
  } catch (error) {
    log(`failed to append node event for '${node}':`, redactError(error));
  }
}

// Heartbeats are best-effort maintenance, unlike claims and terminal writes.
// Bound their HTTP lifetime so an abandoned heartbeat cannot hold a drained run.
export const WORKER_HEARTBEAT_TIMEOUT_MS = 30_000;

function appendWorkerHeartbeat(runId: string) {
  return Effect.gen(function* () {
    const signal = yield* requestDeadline(WORKER_HEARTBEAT_TIMEOUT_MS);
    yield* Effect.tryPromise({
      try: () =>
        callConvex(
          "appendAgentRunEvent",
          {
            runId,
            kind: "status",
            message: "Worker heartbeat",
            payload: { reason: "worker_heartbeat" },
          },
          signal,
        ),
      catch: (error) => error,
    }).pipe(
      Effect.tap(() => Effect.sync(markWorkerAlive)),
      Effect.catch((error) =>
        Effect.sync(() => {
          log(
            `failed to append heartbeat for run ${runId}:`,
            redactError(error),
          );
        }),
      ),
    );
  }).pipe(Effect.scoped);
}

function startRunHeartbeat(runId: string): () => Promise<void> {
  return startMaintenance({
    intervalMs: HEARTBEAT_INTERVAL_MS,
    task: appendWorkerHeartbeat(runId),
    onDefect: (error) =>
      log(`heartbeat task failed for run ${runId}:`, redactError(error)),
  });
}

async function markFailed(
  runId: string,
  summary: string,
  error: Record<string, unknown>,
): Promise<void> {
  try {
    await callConvex("markAgentRunFailed", { runId, summary, error });
  } catch (markError) {
    log(`failed to mark run ${runId} failed:`, redactError(markError));
  }
}

async function getRunStatus(runId: string): Promise<string | undefined> {
  try {
    const run = await callConvex<{ status?: unknown } | null>("getAgentRun", {
      runId,
    });
    return typeof run?.status === "string" ? run.status : undefined;
  } catch (error) {
    log(`failed to fetch run ${runId} status:`, redactError(error));
    return undefined;
  }
}

async function markRunnerCompleted(
  runId: string,
  graphName: KnownGraphName,
  messageCount: number,
  graphSummary?: string,
): Promise<void> {
  const summary =
    graphSummary ??
    `${graphName} agent run completed (${messageCount} messages)`;
  try {
    await callConvex("markAgentRunCompleted", { runId, summary });
    return;
  } catch (error) {
    const observedStatus = await getRunStatus(runId);
    if (observedStatus === "completed") {
      log(`run ${runId} was already marked completed after write retry check`);
      return;
    }
    log(`failed to mark run ${runId} completed:`, redactError(error));
    await markFailed(runId, "Worker could not persist completed status", {
      reason: "terminal_status_write_error",
      message: redactError(error),
      ...(observedStatus ? { observedStatus } : {}),
    });
  }
}

// Streams a compiled graph, forwarding each per-node update to the audit surface.
// Returns the number of messages observed on the final update (for weekly-brief
// completion summaries).
async function streamGraph(
  runId: string,
  graphName: KnownGraphName,
  invocationInput: unknown,
): Promise<{ messageCount: number; summary?: string }> {
  let messageCount = 0;
  let summary: string | undefined;

  const handleChunk = async (chunk: unknown) => {
    if (!chunk || typeof chunk !== "object") return;
    for (const [node, update] of Object.entries(
      chunk as Record<string, unknown>,
    )) {
      if (update && typeof update === "object") {
        const messages = (update as { messages?: unknown }).messages;
        if (Array.isArray(messages)) messageCount = messages.length;
        const value = (update as { summary?: unknown }).summary;
        if (typeof value === "string") summary = value;
      }
      await appendNodeEvent(runId, node, update);
    }
  };

  const stream = await GRAPHS[graphName].stream(invocationInput as never, {
    streamMode: "updates",
    configurable: { agentRunId: runId },
  });
  for await (const chunk of stream) await handleChunk(chunk);

  return { messageCount, summary };
}

async function runClaimedGraph(claim: ClaimedRun): Promise<void> {
  const { runId, graphName } = claim;

  if (!isKnownGraphName(graphName)) {
    log(
      `claimed run ${runId} has unknown graph '${graphName}'; marking failed`,
    );
    await markFailed(runId, `Unknown graph '${graphName}'`, {
      reason: "unknown_graph",
      graphName,
    });
    return;
  }

  const invocation = buildGraphInvocation(claim);
  const program = Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => startRunHeartbeat(runId)),
      (stop) => Effect.promise(stop),
    );
    yield* Effect.gen(function* () {
      const { messageCount, summary } = yield* Effect.tryPromise({
        try: () => streamGraph(runId, invocation.graphName, invocation.input),
        catch: (error) => error,
      });
      log(`run ${runId} (${graphName}) finished`);
      if (TERMINAL_STATUS_OWNER[invocation.graphName] === "runner") {
        yield* Effect.tryPromise({
          try: () =>
            markRunnerCompleted(runId, graphName, messageCount, summary),
          catch: (error) => error,
        });
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.promise(async () => {
          log(`run ${runId} (${graphName}) threw:`, redactError(error));
          await markFailed(runId, "Worker caught graph execution error", {
            reason: "graph_execution_error",
            message: redactError(error),
          });
        }),
      ),
    );
  }).pipe(Effect.scoped);
  await Effect.runPromise(program);
}

// Claims and executes at most one run. Returns true when a run was claimed.
export async function pollOnce(
  workerId: string,
  graphName?: string,
): Promise<boolean> {
  try {
    await workerOutbox?.flush((name, args) =>
      callConvex(name, args, AbortSignal.timeout(2000)),
    );
  } catch (error) {
    log("outbox delivery deferred:", redactError(error));
  }
  const claim = await callConvex<ClaimedRun | null>("claimNextPendingRun", {
    workerId,
    ...(graphName ? { graphName } : {}),
  });
  if (!claim || typeof claim !== "object" || !claim.runId || !claim.graphName) {
    return false;
  }

  log(`claimed run ${claim.runId} for graph '${claim.graphName}'`);
  // A claim already sent when shutdown arrives must still run to completion.
  await runClaimedGraph(claim);
  return true;
}

export async function main(): Promise<void> {
  // Pick up Convex URL aliases / AGENT_TOOL_SECRET from the repo-root
  // .env.local for local runs (Bun also auto-loads agent/.env.local; Docker
  // uses env_file).
  loadRootEnvLocalForResearchSmoke();
  normalizeConvexSiteUrlEnv();

  if (!hasLiveConfig()) {
    log(
      "CONVEX_SITE_URL (the HTTP actions origin) and AGENT_TOOL_SECRET are required to run the worker. CONVEX_URL and CONVEX_SELF_HOSTED_URL are not used for HTTP actions. Exiting.",
    );
    return;
  }

  const workerId =
    process.env.WORKER_ID ?? `worker-${hostname()}-${process.pid}`;
  const graphFilter = process.env.WORKER_GRAPH_NAME;

  // Opt-in: with no push URL the worker behaves exactly as before, so local
  // runs and tests need no monitoring endpoint.
  const livenessPushUrl = process.env.WORKER_LIVENESS_PUSH_URL?.trim();
  if (livenessPushUrl) {
    // The value is never logged, only the verdict on it: it carries the
    // monitor's token.
    const pushUrl = parseLivenessPushUrl(livenessPushUrl);
    if (pushUrl) {
      liveness = createLivenessReporter({
        pushUrl,
        log,
        redact: redactError,
      });
      log("liveness pushes enabled");
    } else {
      log(
        "WORKER_LIVENESS_PUSH_URL is not a valid https: URL; liveness pushes disabled",
      );
    }
  }

  log(
    `started workerId=${workerId} pollIntervalMs=${POLL_INTERVAL_MS}` +
      (graphFilter ? ` graphFilter=${graphFilter}` : ""),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => liveness),
        (reporter) =>
          Effect.promise(async () => {
            await reporter?.stop();
            liveness = null;
          }),
      );
      yield* runWorkerLoopEffect({
        poll: () => pollOnce(workerId, graphFilter),
        pollIntervalMs: POLL_INTERVAL_MS,
        signals: process,
        log,
        onPollError: (error) =>
          log("poll iteration failed:", redactError(error)),
        onPollSettled: markWorkerAlive,
      });
    }).pipe(Effect.scoped),
  );

  log("worker loop exited");
}

const isMain = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;

if (isMain) {
  main().catch((error) => {
    console.error(`[worker] fatal: ${redactError(error)}`);
    process.exit(1);
  });
}
