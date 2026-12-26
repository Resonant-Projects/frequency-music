// Real Weekend Pick card over the synthetic adapter; no Convex client.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/solid-router";
import { render } from "@solidjs/web";
import { For } from "solid-js";
import type { Id } from "../../../convex/_generated/dataModel";
import "../../src/index.css";
import "../../styled-system/styles.css";
import { UICard, pageClass } from "../../src/components/ui";
import { WeekendPick } from "../../src/components/weekend-pick";
import {
  calls,
  finishAnswer,
  holdAnswers,
  picks,
  pushPick,
  refuseAnswers,
  setPicks,
} from "./weekend-pick-convex-fixture";

const compositionId = "composition-one" as Id<"compositions">;
const unbroken = "x".repeat(600);

const retitleSources = (sourceTitle: string) =>
  pushPick({
    reasons: picks()!.pick!.reasons.map((reason) => ({
      ...reason,
      sourceTitle,
    })),
  });

const controls: Record<string, () => void> = {
  "Hold answers": holdAnswers,
  "Finish answer": finishAnswer,
  "Refuse answers": refuseAnswers,
  "Push update": () => pushPick({ title: "Renamed elsewhere" }),
  "Make it elsewhere": () => pushPick({ state: "made", compositionId }),
  "Hear it elsewhere": () =>
    pushPick({ state: "heard", compositionId, verdict: "maybe" }),
  "Pass elsewhere": () =>
    pushPick({ state: "passed", noteMd: "Too long for one evening." }),
  "Open another Turn": () =>
    pushPick({
      _id: "pick-two" as Id<"weekendPicks">,
      title: "Pick of another Turn",
    }),
  "Use unbroken text": () =>
    pushPick({
      title: unbroken,
      changeMd: unbroken,
      reasons: picks()!.pick!.reasons.map((reason) => ({
        ...reason,
        textMd: unbroken,
        claimText: unbroken,
        sourceTitle: unbroken,
      })),
    }),
  "Empty the source titles": () => retitleSources(""),
  "Use only spaces as source titles": () => retitleSources("   "),
  "Remove the pick": () =>
    setPicks((previous) => previous && { ...previous, pick: null }),
  "Remove both picks": () => setPicks({ pick: null, last: null }),
  "Forget the result": () => setPicks(undefined),
};

const root = createRootRoute();
const turn = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: () => (
    <>
      <section class={pageClass}>
        <UICard data-testid="turn">
          <WeekendPick briefId={"brief-one" as Id<"weeklyBriefs">} />
        </UICard>
      </section>
      <footer>
        <For each={Object.entries(controls)}>
          {([label, run]) => <button onClick={run}>{label}</button>}
        </For>
        <output aria-label="Calls">{JSON.stringify(calls())}</output>
      </footer>
    </>
  ),
});
const recipe = createRoute({
  getParentRoute: () => root,
  path: "/recipes/$recipeId",
  component: () => <p>Recipe page</p>,
});
const composition = createRoute({
  getParentRoute: () => root,
  path: "/compositions/$compositionId",
  component: () => <p>Composition page</p>,
});
const router = createRouter({
  routeTree: root.addChildren([turn, recipe, composition]),
  history: createMemoryHistory({ initialEntries: ["/"] }),
});

render(
  () => <RouterProvider router={router} />,
  document.getElementById("app")!,
);
