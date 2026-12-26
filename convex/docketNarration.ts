// Builds a docket card's narration input and finds its finished recording.
// docket.ts alone decides whether that recording may be attached to the card.
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { DOCKET_PROMPT_VERSION } from "./shared/docket";
import {
  type MediaJobInput,
  mediaJobDedupeKey,
  mediaJobInputZ,
  RENDERER_VERSION_FOR_JOBS,
} from "./shared/mediaJobs";
import { stableStringify } from "./shared/stableHash";

type NarrationInput = Extract<MediaJobInput, { kind: "narrate" }>;

/** The hash of this input is the job key: changing it pays for a new recording. */
export function docketNarrationInput(
  card: Doc<"docketCards">,
  voiceId: string,
): NarrationInput {
  return {
    kind: "narrate",
    script: {
      paragraphs: [card.spokenBlurb],
      chapters: [{ title: "Docket card", startParagraph: 0 }],
    },
    voiceId,
    promptVersion: `${DOCKET_PROMPT_VERSION}:${card.contentHash}`,
    target: "spoken",
    title: card.title,
    access: "private",
    refs: { docketCardId: card._id },
    assembleOnDone: false,
    rendererVersion: RENDERER_VERSION_FOR_JOBS,
  };
}

/**
 * The finished job for this exact input with its playable delivery, or null.
 * Checks only `jobId` when given, otherwise the newest finished job.
 */
export async function finishedNarration(
  ctx: Pick<QueryCtx, "db">,
  narration: NarrationInput,
  jobId?: Id<"mediaJobs">,
): Promise<{
  job: Doc<"mediaJobs">;
  delivery: Doc<"audioArtifacts">;
} | null> {
  const input = mediaJobInputZ.parse(narration);
  const dedupeKey = mediaJobDedupeKey(input);
  const job = jobId
    ? await ctx.db.get(jobId)
    : await ctx.db
        .query("mediaJobs")
        .withIndex("by_dedupeKey_status", (q) =>
          q.eq("dedupeKey", dedupeKey).eq("status", "done"),
        )
        .order("desc")
        .first();
  if (
    job?.status !== "done" ||
    job.dedupeKey !== dedupeKey ||
    stableStringify(job.input) !== stableStringify(input)
  )
    return null;
  for (const artifactId of job.resultArtifactIds ?? []) {
    const delivery = await ctx.db.get(artifactId);
    if (
      delivery?.status === "ready" &&
      delivery.kind === "narration" &&
      delivery.role === "delivery" &&
      delivery.access === "private" &&
      delivery.refs.docketCardId === narration.refs.docketCardId &&
      delivery.refs.mediaJobId === job._id &&
      !delivery.blindGroupId
    )
      return { job, delivery };
  }
  return null;
}
