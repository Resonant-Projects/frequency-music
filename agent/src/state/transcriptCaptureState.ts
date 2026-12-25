import { Annotation } from "@langchain/langgraph";
import type { AgentAuditEvent } from "../graphs/shared/audit.js";

export type TranscriptCaptureTally = {
  attempted: number;
  captured: string[];
  unavailable: number;
  failed: number;
  /** Upcoming streams, which a later run tries again. */
  notYet: number;
  rateLimited: boolean;
  /** The transcriber itself failed, so the batch stopped early. */
  serviceDown: boolean;
  notConfigured: boolean;
};

export const TranscriptCaptureAnnotation = Annotation.Root({
  agentRunId: Annotation<string | undefined>,
  traceUrl: Annotation<string | undefined>,
  backlogCursor: Annotation<string | null | undefined>,
  tally: Annotation<TranscriptCaptureTally | undefined>,
  auditEvents: Annotation<AgentAuditEvent[]>({
    value: (left, right) => left.concat(right),
    default: () => [],
  }),
  summary: Annotation<string | undefined>,
});

export type TranscriptCaptureState = typeof TranscriptCaptureAnnotation.State;
export type TranscriptCaptureUpdate = typeof TranscriptCaptureAnnotation.Update;
