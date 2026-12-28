"use node";
import { v } from "convex/values";
import { internalAction } from "../../convex/_generated/server";

/** Seed a hypothesis with this title to receive a protocol the parser must reject. */
export const MALFORMED_PROTOCOL_TITLE = "Hypothesis with a malformed protocol";

const partialProtocol = {
  studyType: "comparison",
  blindingNotes: "Randomize the clip order.",
};

export const generateRecipeText = internalAction({
  args: {
    system: v.string(),
    prompt: v.string(),
    model: v.string(),
    hypothesisId: v.id("hypotheses"),
    promptVersion: v.string(),
  },
  returns: v.object({ text: v.string() }),
  handler: (_ctx, args) => ({
    text: JSON.stringify({
      title: "432Hz warmth comparison",
      whyThisMatters: "It isolates tuning from every other musical choice.",
      bodyMd: "Render the same phrase at 440Hz and 432Hz.",
      parameters: [
        { kind: "tuning", type: "tuning", value: "432Hz reference" },
      ],
      dawChecklist: ["Set master tuning to 432Hz"],
      protocol: args.prompt.includes(MALFORMED_PROTOCOL_TITLE)
        ? { ...partialProtocol, listeningContext: ["headphones"] }
        : partialProtocol,
    }),
  }),
});
