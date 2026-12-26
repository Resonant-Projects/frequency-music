import { ConvexError } from "convex/values";
import {
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
} from "convex/server";
import { createSignal, flush } from "solid-js";
import type { api } from "../../../convex/_generated/api";
export { describeError } from "../../src/integrations/convex/errors";

export type TurnPicks = FunctionReturnType<typeof api.weekendPicks.forBrief>;
type Picks = NonNullable<TurnPicks>;
type Pick = NonNullable<Picks["pick"]>;

/** Builds every object anew, as each live Convex result does. */
function initialPicks() {
  return {
    pick: {
      _id: "pick-one",
      recipeId: "recipe-one",
      title: "Two tunings of one drone",
      minutes: 30,
      starterKitReady: true,
      changeMd: "Play version B in just intonation. Keep all else the same.",
      listenForMd: "Does version B sound calmer than version A?",
      state: "offered",
      reasons: [
        {
          claimId: "claim-one",
          textMd: "Listeners heard pure intervals as smoother.",
          stance: "supports",
          claimText: "Simple frequency ratios reduce audible beating.",
          sourceTitle: "Consonance and critical bandwidth",
          sourceUrl: "https://example.com/consonance",
        },
        {
          claimId: "claim-two",
          textMd: "One study found no difference for short tones.",
          stance: "contradicts",
          claimText: "Tones under 200 ms showed no tuning preference.",
          sourceTitle: "Short tones and tuning",
          sourceUrl: "javascript:alert(1)",
        },
      ],
      others: [
        {
          recipeId: "recipe-two",
          title: "Slow pulse under speech",
          whyNotMd: "It needs a voice recording that does not exist yet.",
        },
        {
          recipeId: "recipe-three",
          title: "Octave drift",
          whyNotMd: "Its change is too small to hear in 30 minutes.",
        },
      ],
    },
    last: {
      recipeId: "recipe-zero",
      title: "Golden ratio delays",
      state: "passed",
      noteMd: "No time this weekend.",
    },
  } as unknown as Picks;
}

export const [picks, setPicks] = createSignal<TurnPicks | undefined>(
  initialPicks(),
);
export const [calls, setCalls] = createSignal<
  Array<{ name: string; args: Record<string, unknown> }>
>([]);

/** Rebuilds the whole result with these changes to the pick. */
export function pushPick(change: Partial<Pick>) {
  setPicks((previous) => {
    const next = structuredClone(previous);
    return next?.pick
      ? { ...next, pick: { ...next.pick, ...change } }
      : previous;
  });
}

let held: PromiseWithResolvers<void> | undefined;
let refused = false;
export function holdAnswers() {
  held = Promise.withResolvers<void>();
}
export function finishAnswer() {
  held?.resolve();
}
export function refuseAnswers() {
  refused = true;
}

export function createQuery(query: FunctionReference<"query">) {
  if (getFunctionName(query) !== "weekendPicks:forBrief") return unused();
  return picks;
}

export function createMutation(mutation: FunctionReference<"mutation">) {
  return async (args: { answer: "take" | "pass"; noteMd?: string }) => {
    const name = getFunctionName(mutation);
    setCalls((previous) => [...previous, { name, args }]);
    await held?.promise;
    if (refused)
      throw new ConvexError({
        code: "CONFLICT",
        message: "This Weekend Pick accepts no new answer",
      });
    // Convex pushes the changed row before the mutation resolves.
    flush(() =>
      pushPick(
        args.answer === "take"
          ? { state: "taken" }
          : { state: "passed", noteMd: args.noteMd },
      ),
    );
    return null;
  };
}

const unused = (): never => {
  throw new Error("Unexpected fixture call");
};
export const createAction = unused;
export const createQueryWithStatus = unused;
