import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Prepare cards only; channel delivery is separately configured by the human.
crons.weekly(
  "rebuild-docket",
  { dayOfWeek: "thursday", hourUTC: 16, minuteUTC: 30 },
  internal.docket.prepare,
  {},
);
crons.interval(
  "normalize-legacy-extraction-history",
  { minutes: 5 },
  internal.extractions.normalizeLegacyHistory,
);
crons.interval(
  "reconcile-extraction-attempts",
  { minutes: 5 },
  internal.extractInternal.reconcileAttempts,
);

crons.interval(
  "reconcile-operation-recovery",
  { minutes: 5 },
  internal.operationFailures.reconcile,
  {},
);

// Poll all enabled RSS feeds every 6 hours
crons.interval(
  "poll-feeds",
  { hours: 6 },
  internal.ingest.pollAllFeedsInternal,
);

// Extract & analyze: run batch extraction every 8 hours (3 sources per run)
// Uses @convex-dev/workflow so each extraction step has its own timeout. Steps
// do not retry: operational recovery owns generation retries.
crons.interval(
  "batch-extract",
  { hours: 8 },
  internal.workflows.startBatchExtractionInternal,
  {
    limit: 3,
  },
);

// Generate a small batch of hypotheses from fresh, unlinked extractions weekly.
crons.weekly(
  "generate-hypotheses",
  { dayOfWeek: "monday", hourUTC: 16, minuteUTC: 0 },
  internal.workflows.startBatchHypothesisInternal,
  { limit: 3 },
);

// Generate a weekly turn/brief every Friday.
crons.weekly(
  "generate-weekly-turn",
  { dayOfWeek: "friday", hourUTC: 16, minuteUTC: 0 },
  internal.weeklyBriefs.generateInternal,
  { daysBack: 7 },
);

// Fail runs whose worker crashed (no events within the stale window) so a dead
// worker never wedges the queue.
crons.interval(
  "sweep-stale-agent-runs",
  { minutes: 15 },
  internal.agentRuns.sweepStaleRuns,
  {},
);

// Close needs_review runs whose drafts are all resolved (or that never got a
// draft written) so a run can't wedge in needs_review forever. See
// plans/archive/013-wire-reconcile-reviewed-runs.md.
crons.interval(
  "reconcile-reviewed-agent-runs",
  { minutes: 15 },
  internal.agentRuns.reconcileReviewedRuns,
  {},
);

// Refresh dashboard/inbox row counts so hot queries never full-scan
// (see plans/archive/005-dashboard-query-scaling.md)
crons.interval(
  "recompute-stats",
  { minutes: 30 },
  internal.dashboard.recomputeStats,
  {},
);

// Recover unreviewed concepts older than an hour without a completed response.
// Completed responses needing domain triage wait for an explicit retry.
crons.interval(
  "classify-stale-concepts",
  { hours: 1 },
  internal.conceptClassifier.sweepUnreviewedConcepts,
  {},
);

// Repair missing or stale embeddings without blocking write paths.
crons.weekly(
  "embed-missing-sweep",
  { dayOfWeek: "sunday", hourUTC: 15, minuteUTC: 0 },
  internal.embeddings.sweepMissingEmbeddings,
  {},
);

// Re-index sources whose text has no current passage entry. A no-op until an
// operator enables passage indexing; unchanged sources are never re-embedded.
crons.weekly(
  "passage-index-sweep",
  { dayOfWeek: "sunday", hourUTC: 15, minuteUTC: 30 },
  internal.passages.sweep,
  {},
);

// Park unresolved conjectures that have shown no evidence or movement in 90 days.
crons.weekly(
  "retire-stale-correspondences",
  { dayOfWeek: "sunday", hourUTC: 16, minuteUTC: 0 },
  internal.correspondences.autoRetireStale,
  {},
);

// Mine new cross-domain correspondence candidates daily. The production worker
// claims this audit row and owns execution under the normal lease contract.
crons.daily(
  "enqueue-correspondence-miner",
  { hourUTC: 5, minuteUTC: 0 },
  internal.agentRuns.enqueue,
  { graphName: "correspondence-miner", input: { limit: 20 } },
);

// Hunt evidence after the miner window, offset so the single worker does not
// receive both daily graph runs at the same instant.
crons.daily(
  "enqueue-evidence-hunter",
  { hourUTC: 6, minuteUTC: 0 },
  internal.agentRuns.enqueue,
  { graphName: "evidence-hunter", input: { limit: 5 } },
);

// Draft one correspondence-driven hypothesis before the Friday brief. The graph
// exits cleanly when the three-slot human-review queue is full.
crons.weekly(
  "enqueue-hypothesis-drafter",
  { dayOfWeek: "thursday", hourUTC: 16, minuteUTC: 0 },
  internal.agentRuns.enqueue,
  { graphName: "hypothesis-drafter", input: {} },
);

// Recapture stranded URL-only Scout Sources through the existing capture chain.
// Skipped when nothing is eligible (respecting cooldown and attempt bounds) or
// a source-scout run is already queued or running.
crons.weekly(
  "enqueue-source-scout-recapture",
  { dayOfWeek: "tuesday", hourUTC: 16, minuteUTC: 0 },
  internal.scoutRecapture.enqueueIfNeeded,
  {},
);

// Scout graph gaps before the drafting/brief window, offset from daily agents.
crons.weekly(
  "enqueue-source-scout",
  { dayOfWeek: "wednesday", hourUTC: 16, minuteUTC: 0 },
  internal.agentRuns.enqueue,
  { graphName: "source-scout", input: {} },
);

// Transcribe YouTube Sources that arrive without text. Each run captures a
// bounded, paced batch and stops at YouTube rate limits, so runs are frequent
// and small. Skipped when nothing awaits or a run is already queued/running.
crons.interval(
  "enqueue-transcript-capture",
  { hours: 3 },
  internal.transcriptCapture.enqueueIfNeeded,
  {},
);

// Reclaim expired media leases and orphaned audio uploads. Leases are 10
// minutes; a 10-minute sweep bounds a crashed worker's hold on a job.
crons.interval(
  "sweep-stale-media-jobs",
  { minutes: 10 },
  internal.mediaSweeper.sweep,
  {},
);

export default crons;
