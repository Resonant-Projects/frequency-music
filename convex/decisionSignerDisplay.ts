import type { Doc } from "./_generated/dataModel";
import { isAudioRatingKind, SCORE_KEYS_BY_KIND } from "./shared/audioFeedback";

export const SIGNER_ACTION_LABELS = {
  approve: "Approve",
  reject: "Reject",
  supersede: "Supersede",
  defer: "Defer",
  enableFeed: "Enable feed",
  createListeningSession: "Save listening session",
  rateAudio: "Rate audio",
};

const LISTENING_RATINGS = [
  "bodilyPleasantness",
  "goosebumps",
  "perceivedConsonance",
  "musicality",
  "easeOfComposability",
  "expandability",
] as const;

/**
 * Everything the signer approves, one line per value. A listening session
 * stores the proposal's transcript as its feedback, so it is shown too.
 */
export function signerPayloadSummary(
  intent: Pick<Doc<"decisionIntents">, "action" | "payload" | "proposal">,
  target: object,
): string {
  const lines = Object.entries(intent.payload)
    .filter(([key]) => key !== "note")
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
    );
  if (intent.action === "createListeningSession") {
    const ratings =
      "ratings" in intent.payload ? intent.payload.ratings : undefined;
    for (const name of LISTENING_RATINGS)
      if (ratings?.[name] === undefined) lines.push(`${name}: Not given`);
    lines.push(`Transcript: ${intent.proposal.transcript}`);
  }
  if (intent.action === "rateAudio" && "scores" in intent.payload) {
    const kind =
      "kind" in target &&
      typeof target.kind === "string" &&
      isAudioRatingKind(target.kind)
        ? target.kind
        : null;
    const scores = intent.payload.scores;
    for (const name of kind ? SCORE_KEYS_BY_KIND[kind] : [])
      if (scores[name] === undefined) lines.push(`${name}: Not given`);
  }
  return lines.join("\n") || "No additional payload.";
}
