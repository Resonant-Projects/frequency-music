import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
} from "@tanstack/solid-router";
import { type Component, createSignal, onSettled } from "solid-js";
import { AppNavigation } from "./components/app-navigation";
import { AuthGate } from "./components/auth-gate";
import { parseDraftReviewSearch } from "./lib/draft-review-search";
import { appLinks } from "./lib/app-navigation";
import { SiteSearch } from "./components/site-search";
import { SpaceNavigationProvider } from "./lib/space-navigation";
import { CompositionsPage } from "./routes/compositions";
import { CorrespondencesPage } from "./routes/correspondences";
import { DisplayPage } from "./routes/display";
import { EditorialPage } from "./routes/editorial";
import { FailuresPage } from "./routes/failures";
import { HypothesisDetailPage } from "./routes/hypothesis-detail";
import { HypothesesPage } from "./routes/hypotheses";
import { RecipesPage } from "./routes/recipes";
import { ThesesPage } from "./routes/theses";

const AdminPage = lazyRouteComponent(
  () => import("./routes/admin"),
  "AdminPage",
);

const AgentDraftsPage = lazyRouteComponent(
  () => import("./routes/agent-drafts"),
  "AgentDraftsPage",
);

const AgentRunDetailPage = lazyRouteComponent(
  () => import("./routes/agent-run-detail"),
  "AgentRunDetailPage",
);

const AgentRunsPage = lazyRouteComponent(
  () => import("./routes/agent-runs"),
  "AgentRunsPage",
);

const CompositionDetailPage = lazyRouteComponent(
  () => import("./routes/composition-detail"),
  "CompositionDetailPage",
);

const CorrespondenceDetailPage = lazyRouteComponent(
  () => import("./routes/correspondence-detail"),
  "CorrespondenceDetailPage",
);

const EditorialDetailPage = lazyRouteComponent(
  () => import("./routes/editorial-detail"),
  "EditorialDetailPage",
);

const EssaysPage = lazyRouteComponent(
  () => import("./routes/essays"),
  "EssaysPage",
);

const EssayDetailPage = lazyRouteComponent(
  () => import("./routes/essay-detail"),
  "EssayDetailPage",
);

const FeedbackPage = lazyRouteComponent(
  () => import("./routes/feedback"),
  "FeedbackPage",
);

const IngestPage = lazyRouteComponent(
  () => import("./routes/ingest"),
  "IngestPage",
);

const DocketPage = lazyRouteComponent(
  () => import("./routes/docket"),
  "DocketPage",
);

const ListenPage = lazyRouteComponent(
  () => import("./routes/listen"),
  "ListenPage",
);

const RecipeDetailPage = lazyRouteComponent(
  () => import("./routes/recipe-detail"),
  "RecipeDetailPage",
);

const ThesisDetailPage = lazyRouteComponent(
  () => import("./routes/thesis-detail"),
  "ThesisDetailPage",
);

const VocabularyTriagePage = lazyRouteComponent(
  () => import("./routes/vocabulary-triage"),
  "VocabularyTriagePage",
);

const WeeklyTurnsPage = lazyRouteComponent(
  () => import("./routes/weekly-turns"),
  "WeeklyTurnsPage",
);

const WeeklyBriefDetailPage = lazyRouteComponent(
  () => import("./routes/weekly-brief-detail"),
  "WeeklyBriefDetailPage",
);

const Zodiac3D = lazyRouteComponent(
  () => import("./routes/zodiac-3d"),
  "Zodiac3D",
);

// `/` is the 3D home, so warm its 600 kB chunk immediately when that is the
// landing route rather than waterfalling the download behind the first paint;
// every other route leaves it to `defaultPreload: "intent"`. This is only an optimization: a
// failed prefetch must stay silent, or every route logs an unhandled rejection
// when the network blips. Navigating to `/` retries the import and surfaces
// any real failure there.
if (typeof window !== "undefined" && window.location.pathname === "/") {
  void Zodiac3D.preload?.();
}

const AppShell: Component = () => {
  const [menu, setMenu] = createSignal("");
  let header!: HTMLElement;
  onSettled(() => {
    let frame = 0;
    const observer = new ResizeObserver(() => {
      // Writing during delivery can trigger a second resize in WebKit.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        document.documentElement.style.setProperty(
          "--app-header-height",
          `${header.offsetHeight}px`,
        );
      });
    });
    observer.observe(header);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  return (
    <SpaceNavigationProvider>
      <div class="app-root">
        <header
          ref={(element) => {
            header = element;
          }}
          class="app-header"
        >
          <div class="app-title">
            <span class="app-title-mark">∴</span> Frequency Music
          </div>
          <AppNavigation value={menu()} onValueChange={setMenu} />
          <SiteSearch pages={appLinks} onOpen={() => setMenu("")} />
        </header>
        <main class="app-main">
          <Outlet />
        </main>
      </div>
    </SpaceNavigationProvider>
  );
};

const RootLayout: Component = () => (
  <AuthGate>
    <AppShell />
  </AuthGate>
);

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Zodiac3D,
});

const ingestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/ingest",
  component: IngestPage,
});

const displayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/display",
  component: DisplayPage,
});

const essaysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/essays",
  component: EssaysPage,
});

const essayDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/essays/$essaySlug",
  component: EssayDetailPage,
});

const hypothesesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/hypotheses",
  component: HypothesesPage,
});

const hypothesisDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/hypotheses/$hypothesisId",
  component: HypothesisDetailPage,
});

const recipesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/recipes",
  component: RecipesPage,
});

const thesesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/theses",
  component: ThesesPage,
});

const thesisDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/theses/$thesisId",
  component: ThesisDetailPage,
});

const recipeDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/recipes/$recipeId",
  component: RecipeDetailPage,
});

const correspondenceDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/correspondences/$correspondenceId",
  component: CorrespondenceDetailPage,
});

const correspondencesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/correspondences",
  component: CorrespondencesPage,
});

const weeklyTurnsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/weekly-turns",
  component: WeeklyTurnsPage,
});

const weeklyBriefDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/weekly-turns/$briefId",
  component: WeeklyBriefDetailPage,
});

const compositionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/compositions",
  component: CompositionsPage,
});

const editorialRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/editorial",
  component: EditorialPage,
});

const editorialDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/editorial/$artifactId",
  component: EditorialDetailPage,
});

const compositionDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/compositions/$compositionId",
  component: CompositionDetailPage,
});

const failuresRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/failures",
  component: FailuresPage,
});

const feedbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/feedback",
  component: FeedbackPage,
});

const listenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/listen",
  component: ListenPage,
});

const docketRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/docket",
  component: DocketPage,
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: AdminPage,
});

const agentRunsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agent-runs",
  component: AgentRunsPage,
});

const agentRunDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agent-runs/$runId",
  component: AgentRunDetailPage,
});

const agentDraftsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agent-drafts",
  validateSearch: parseDraftReviewSearch,
  component: AgentDraftsPage,
});

const vocabularyTriageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/vocabulary-triage",
  component: VocabularyTriagePage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  ingestRoute,
  displayRoute,
  essaysRoute,
  essayDetailRoute,
  hypothesesRoute,
  hypothesisDetailRoute,
  thesesRoute,
  thesisDetailRoute,
  recipesRoute,
  recipeDetailRoute,
  correspondencesRoute,
  correspondenceDetailRoute,
  weeklyTurnsRoute,
  weeklyBriefDetailRoute,
  compositionsRoute,
  editorialRoute,
  editorialDetailRoute,
  compositionDetailRoute,
  failuresRoute,
  feedbackRoute,
  listenRoute,
  docketRoute,
  agentRunsRoute,
  agentRunDetailRoute,
  agentDraftsRoute,
  vocabularyTriageRoute,
  adminRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

export function AppRouter() {
  return <RouterProvider router={router} />;
}
