import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/solid-router";
import type { ConvexClient } from "convex/browser";
import { getFunctionName, type FunctionReference } from "convex/server";
import { render } from "@solidjs/web";
import { SiteSearch } from "../../src/components/site-search";
import { ConvexProvider } from "../../src/integrations/convex";
import { SpaceNavigationProvider } from "../../src/lib/space-navigation";

type Request = { name: string; args: unknown };
const requests = {
  subscriptions: [] as Request[],
  oneShots: [] as Request[],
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
    return name === "dashboard:pipelineItems"
      ? { sources: [], extractions: [], hypotheses: [], recipes: [] }
      : [];
  },
} as unknown as ConvexClient;

const root = createRootRoute();
const search = createRoute({
  getParentRoute: () => root,
  path: "/tests/ui/search.html",
  component: () => (
    <ConvexProvider client={client}>
      <SpaceNavigationProvider>
        <SiteSearch pages={[]} onOpen={() => {}} />
      </SpaceNavigationProvider>
    </ConvexProvider>
  ),
});
const router = createRouter({ routeTree: root.addChildren([search]) });
Object.assign(window, { searchFixture: requests });

render(
  () => <RouterProvider router={router} />,
  document.getElementById("app")!,
);
