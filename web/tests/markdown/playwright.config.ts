import { defineConfig } from "@playwright/test";

const port = Number(process.env.MARKDOWN_TEST_PORT ?? 4213);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: ".",
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: { baseURL },
  webServer: {
    cwd: new URL("../../", import.meta.url).pathname,
    command: `vp dev --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/tests/markdown/index.html`,
    reuseExistingServer: false,
  },
});
