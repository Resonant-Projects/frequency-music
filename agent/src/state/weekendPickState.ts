import { Annotation } from "@langchain/langgraph";
import type {
  WeekendPickContext,
  WeekendPickPayload,
} from "../../../convex/shared/weekendPicks.js";
import type { AgentAuditEvent } from "../graphs/shared/audit.js";
import type { SemanticClaim } from "./evidenceHunterState.js";

export type WeekendPickCandidate = WeekendPickContext["candidates"][number];
export type ClaimsByRecipe = Record<string, SemanticClaim[]>;

export const WeekendPickAnnotation = Annotation.Root({
  agentRunId: Annotation<string | undefined>,
  traceUrl: Annotation<string | undefined>,
  context: Annotation<WeekendPickContext>({
    value: (_left, right) => right,
    default: () => ({ brief: null, history: [], candidates: [] }),
  }),
  shortlisted: Annotation<WeekendPickCandidate[]>({
    value: (_left, right) => right,
    default: () => [],
  }),
  claimsByRecipe: Annotation<ClaimsByRecipe>({
    value: (_left, right) => right,
    default: () => ({}),
  }),
  tries: Annotation<number>({
    value: (_left, right) => right,
    default: () => 0,
  }),
  problems: Annotation<string[]>({
    value: (_left, right) => right,
    default: () => [],
  }),
  pick: Annotation<WeekendPickPayload | undefined>,
  /** Why the run ends without a new pick, as the summary states it. */
  stopReason: Annotation<string | undefined>,
  auditEvents: Annotation<AgentAuditEvent[]>({
    value: (left, right) => left.concat(right),
    default: () => [],
  }),
  summary: Annotation<string | undefined>,
});

export type WeekendPickGraphState = typeof WeekendPickAnnotation.State;
export type WeekendPickGraphUpdate = typeof WeekendPickAnnotation.Update;
