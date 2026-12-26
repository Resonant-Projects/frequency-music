import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/solid-router";
import type { ConvexClient } from "convex/browser";
import { getFunctionName, type FunctionReference } from "convex/server";
import { render } from "@solidjs/web";
import { createEffect } from "solid-js";
import { SiteSearch } from "../../src/components/site-search";
import { ConvexProvider } from "../../src/integrations/convex";
import type { AtlasNode } from "../../src/lib/knowledge-atlas";
import type { ResearchTitles } from "../../src/lib/search-titles";
import {
  SpaceNavigationProvider,
  useSpaceNavigation,
} from "../../src/lib/space-navigation";

type Request = { name: string; args: unknown };
const requests = {
  subscriptions: [] as Request[],
  oneShots: [] as Request[],
};
/** What the page's test sets, answers and reads besides the request log. */
const controls = {
  research: {
    sources: [],
    extractions: [],
    hypotheses: [],
    recipes: [],
  } as ResearchTitles,
  placements: [] as Array<PromiseWithResolvers<string[] | null>>,
  selected: [] as AtlasNode[],
};
const client = {
  setAuth() {},
  onUpdate(reference: FunctionReference<"query">, args: unknown) {
    requests.subscriptions.push({ name: getFunctionName(reference), args });
    return Object.assign(() => {}, { getCurrentValue: () => undefined });
  },
  async query(reference: FunctionReference<"query">, args: unknown) {
    const name = getFunctionName(reference);
    requests.oneShots.push({ name, args });
    if (name === "searchTitles:sourcePlacement") {
      const placement = Promise.withResolvers<string[] | null>();
      controls.placements.push(placement);
      return placement.promise;
    }
    return name === "searchTitles:research" ? controls.research : [];
  },
} as unknown as ConvexClient;

function RecordSelections() {
  createEffect(useSpaceNavigation().pending, (node) => {
    if (node) controls.selected.push(node);
  });
  return null;
}

const root = createRootRoute();
const search = createRoute({
  getParentRoute: () => root,
  path: "/tests/ui/search.html",
  component: () => (
    <ConvexProvider client={client}>
      <SpaceNavigationProvider>
        <SiteSearch pages={[]} onOpen={() => {}} />
        <RecordSelections />
      </SpaceNavigationProvider>
    </ConvexProvider>
  ),
});
const router = createRouter({ routeTree: root.addChildren([search]) });
Object.assign(window, { searchFixture: requests, searchControls: controls });

render(
  () => <RouterProvider router={router} />,
  document.getElementById("app")!,
);
