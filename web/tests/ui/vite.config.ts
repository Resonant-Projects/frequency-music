import { realpathSync } from "node:fs";
import { defineConfig } from "vite-plus";
import solid from "@solidjs/vite-plugin";

const essayIndex = "\0virtual:essay-index";
const mockConvexFor = /\/(agent-drafts|agent-runs|intent-review-binding)\.tsx$/;
const mockFormsFor = /\/(source-recovery|weekly-turns)\.tsx$/;
const mockWeekendPickFor = /\/weekend-pick\.tsx$/;

// Standalone fixtures never import the app bootstrap, Clerk, or Convex client.
export default defineConfig({
  plugins: [
    solid(),
    {
      name: "isolated-review-fixtures",
      enforce: "pre",
      resolveId(source, importer) {
        if (source === "virtual:essay-index") return essayIndex;
        if (
          source === "../integrations/convex" &&
          importer &&
          mockFormsFor.test(importer)
        )
          return new URL("./forms-convex-fixture.ts", import.meta.url).pathname;
        if (
          source === "../integrations/convex" &&
          importer &&
          mockConvexFor.test(importer)
        )
          return new URL("./convex-fixture.ts", import.meta.url).pathname;
        if (
          source === "../integrations/convex" &&
          importer &&
          mockWeekendPickFor.test(importer)
        )
          return new URL("./weekend-pick-convex-fixture.ts", import.meta.url)
            .pathname;
      },
      load(id) {
        if (id === essayIndex) return "export default []";
      },
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          if (request.url?.split("?")[0] === "/agent-drafts")
            request.url = "/tests/ui/drafts.html";
          if (request.url?.split("?")[0] === "/agent-runs")
            request.url = "/tests/ui/agent-runs.html";
          next();
        });
      },
    },
  ],
  optimizeDeps: {
    entries: [
      "tests/ui/index.html",
      "tests/ui/drafts.html",
      "tests/ui/agent-runs.html",
      "tests/ui/search.html",
      "tests/ui/forms.html",
      "tests/ui/weekend-pick.html",
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 4186,
    strictPort: true,
    fs: { allow: [process.cwd(), realpathSync("node_modules")] },
  },
});
