// Pure, side-effect-free helpers for the production worker runner.
//
// This module intentionally imports NOTHING from the compiled graphs (which
// construct models at import time). Keeping the graphName -> input mapping pure
// lets it be unit-tested without env/secrets or network access.

import {
  isKnownGraphName,
  KNOWN_GRAPH_NAMES,
  normalizeTraceUrl,
  TERMINAL_STATUS_OWNER,
  type KnownGraphName,
} from "../../../convex/shared/agentContract";
import type { ClaimedRun } from "../../../convex/shared/agentRunClaim";
import { TOURNAMENT_SEED_HINT_MAX_CHARS } from "../../../convex/shared/hypothesisTournament";

export {
  isKnownGraphName,
  KNOWN_GRAPH_NAMES,
  TERMINAL_STATUS_OWNER,
  type KnownGraphName,
};
export { redactError } from "../shared/redactError.js";
export type { ClaimedRun };

export const DEFAULT_RESEARCH_LIMIT = 10;
export const MAX_RESEARCH_LIMIT = 100;

export const DEFAULT_WEEKLY_BRIEF_SEED =
  "Generate this week's research brief from the current Convex research state. " +
  "Follow the weekly-brief supervisor instructions and land the result as a " +
  "human-review draft. Do not publish or mutate research data directly.";

export function resolveResearchLimit(
  input: unknown,
  fallback = DEFAULT_RESEARCH_LIMIT,
): number {
  if (input && typeof input === "object") {
    const raw = (input as { limit?: unknown }).limit;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return Math.min(Math.floor(raw), MAX_RESEARCH_LIMIT);
    }
  }
  return fallback;
}

function normalizeMessage(entry: unknown): unknown {
  if (typeof entry === "string") return { role: "user", content: entry };
  return entry;
}

export function buildWeeklyBriefMessages(input: unknown): unknown[] {
  if (input && typeof input === "object") {
    const raw = (input as { messages?: unknown }).messages;
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.map(normalizeMessage);
    }
  }
  return [{ role: "user", content: DEFAULT_WEEKLY_BRIEF_SEED }];
}

export type ResearchPipelineGraphInput = {
  runId: string;
  agentRunId: string;
  dryRun: false;
  smokeMode: false;
  limit: number;
};

export type WeeklyBriefGraphInput = { messages: unknown[] };

export type CorrespondenceMinerGraphInput = {
  agentRunId: string;
  limit: number;
  traceUrl?: string;
};

export type EvidenceHunterGraphInput = CorrespondenceMinerGraphInput;
export type HypothesisDrafterGraphInput = {
  agentRunId: string;
  traceUrl?: string;
};
export type SourceScoutGraphInput = {
  recovery?: boolean;
  agentRunId: string;
  traceUrl?: string;
  // Enqueue with input { mode: "recapture" } to retry Scout URL-only Sources.
  mode?: "recapture";
  backlogCursor?: string;
};

export type TranscriptCaptureGraphInput = {
  agentRunId: string;
  backlogCursor?: string;
  traceUrl?: string;
};

export type HypothesisTournamentGraphInput = {
  agentRunId: string;
  seedHint?: string;
  traceUrl?: string;
};

export type GraphInvocation =
  | { graphName: "failure-investigation"; input: { agentRunId: string } }
  | { graphName: "research-pipeline"; input: ResearchPipelineGraphInput }
  | { graphName: "weekly-brief"; input: WeeklyBriefGraphInput }
  | { graphName: "correspondence-miner"; input: CorrespondenceMinerGraphInput }
  | { graphName: "evidence-hunter"; input: EvidenceHunterGraphInput }
  | { graphName: "hypothesis-drafter"; input: HypothesisDrafterGraphInput }
  | { graphName: "source-scout"; input: SourceScoutGraphInput }
  | { graphName: "transcript-capture"; input: TranscriptCaptureGraphInput }
  | {
      graphName: "hypothesis-tournament";
      input: HypothesisTournamentGraphInput;
    };

function traceUrlFrom(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const traceUrl = (input as { traceUrl?: unknown }).traceUrl;
  return typeof traceUrl === "string" && traceUrl ? traceUrl : undefined;
}

function claimedTraceUrl(claim: ClaimedRun): string | undefined {
  for (const value of [claim.traceUrl, traceUrlFrom(claim.input)]) {
    if (!value) continue;
    const normalized = normalizeTraceUrl(value);
    if (normalized) return normalized;
    console.warn("[worker] Ignoring invalid traceUrl at graph boundary");
  }
  return undefined;
}

// Maps a claimed run into the exact input shape the corresponding compiled graph
// expects. For research-pipeline the claimed Convex run id is threaded in as
// `agentRunId` so initializeRunNode reuses it instead of creating a second run.
export function buildGraphInvocation(claim: ClaimedRun): GraphInvocation {
  if (claim.graphName === "failure-investigation")
    return {
      graphName: "failure-investigation",
      input: { agentRunId: claim.runId },
    };
  if (claim.graphName === "research-pipeline") {
    return {
      graphName: "research-pipeline",
      input: {
        runId: `research-pipeline-run-${claim.runId}`,
        agentRunId: claim.runId,
        dryRun: false,
        smokeMode: false,
        limit: resolveResearchLimit(claim.input),
      },
    };
  }
  if (claim.graphName === "weekly-brief") {
    return {
      graphName: "weekly-brief",
      input: { messages: buildWeeklyBriefMessages(claim.input) },
    };
  }
  if (claim.graphName === "correspondence-miner") {
    const traceUrl = claimedTraceUrl(claim);
    return {
      graphName: "correspondence-miner",
      input: {
        agentRunId: claim.runId,
        limit: Math.min(resolveResearchLimit(claim.input, 20), 20),
        ...(traceUrl ? { traceUrl } : {}),
      },
    };
  }
  if (claim.graphName === "evidence-hunter") {
    const traceUrl = claimedTraceUrl(claim);
    return {
      graphName: "evidence-hunter",
      input: {
        agentRunId: claim.runId,
        limit: Math.min(resolveResearchLimit(claim.input, 5), 5),
        ...(traceUrl ? { traceUrl } : {}),
      },
    };
  }
  if (claim.graphName === "hypothesis-drafter") {
    const traceUrl = claimedTraceUrl(claim);
    return {
      graphName: "hypothesis-drafter",
      input: {
        agentRunId: claim.runId,
        ...(traceUrl ? { traceUrl } : {}),
      },
    };
  }
  if (claim.graphName === "source-scout") {
    const traceUrl = claimedTraceUrl(claim);
    const raw =
      claim.input && typeof claim.input === "object"
        ? (claim.input as {
            recoveryFailureId?: unknown;
            mode?: unknown;
            backlogCursor?: unknown;
          })
        : undefined;
    return {
      graphName: "source-scout",
      input: {
        agentRunId: claim.runId,
        ...(raw?.recoveryFailureId ? { recovery: true } : {}),
        ...(traceUrl ? { traceUrl } : {}),
        ...(raw?.mode === "recapture"
          ? {
              mode: "recapture" as const,
              ...(typeof raw.backlogCursor === "string"
                ? { backlogCursor: raw.backlogCursor }
                : {}),
            }
          : {}),
      },
    };
  }
  if (claim.graphName === "transcript-capture") {
    const traceUrl = claimedTraceUrl(claim);
    const backlogCursor =
      claim.input && typeof claim.input === "object"
        ? (claim.input as { backlogCursor?: unknown }).backlogCursor
        : undefined;
    return {
      graphName: "transcript-capture",
      input: {
        agentRunId: claim.runId,
        ...(typeof backlogCursor === "string" ? { backlogCursor } : {}),
        ...(traceUrl ? { traceUrl } : {}),
      },
    };
  }
  if (claim.graphName === "hypothesis-tournament") {
    const traceUrl = claimedTraceUrl(claim);
    const raw =
      claim.input && typeof claim.input === "object"
        ? (claim.input as { seedHint?: unknown }).seedHint
        : undefined;
    const seedHint =
      typeof raw === "string"
        ? raw.trim().slice(0, TOURNAMENT_SEED_HINT_MAX_CHARS)
        : "";
    return {
      graphName: "hypothesis-tournament",
      input: {
        agentRunId: claim.runId,
        ...(seedHint ? { seedHint } : {}),
        ...(traceUrl ? { traceUrl } : {}),
      },
    };
  }
  throw new Error(`Unknown graphName: ${claim.graphName}`);
}

export function summarizeNodeUpdate(
  node: string,
  update: unknown,
): { node: string; keys: string[] } {
  const keys =
    update && typeof update === "object"
      ? Object.keys(update as Record<string, unknown>)
      : [];
  return { node, keys };
}
