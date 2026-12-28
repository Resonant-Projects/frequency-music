import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export function mediaRecoveryConstraint(job: Doc<"mediaJobs"> | null) {
  if (!job) return "Media job no longer exists";
  if (job.input.rendererVersion.startsWith("essay-"))
    return "Operator renderer must resume its retained local audio";
  if (
    /renderer version mismatch|checkpoint missing|checksum mismatch|over the .*upload cap|no handler for kind/i.test(
      job.error ?? "",
    )
  )
    return "Media prerequisites require operator review";
  return undefined;
}

/** For a parked or failed job: does another job with this input own the work? */
export async function replacedMediaJob(
  ctx: Pick<QueryCtx, "db">,
  job: Doc<"mediaJobs">,
): Promise<boolean> {
  for (const status of ["queued", "claimed", "done"] as const) {
    const other = await ctx.db
      .query("mediaJobs")
      .withIndex("by_dedupeKey_status", (q) =>
        q.eq("dedupeKey", job.dedupeKey).eq("status", status),
      )
      .first();
    if (other) return true;
  }
  return false;
}
