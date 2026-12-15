import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { callConvex } from "../src/tools/convexTools";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubFetch() {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("worker HTTP tool routing", () => {
  test("posts to the HTTP actions origin, not the query origin", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://convex-http.resonantprojects.art/");
    vi.stubEnv("CONVEX_URL", "https://convex.resonantprojects.art");
    vi.stubEnv("CONVEX_SELF_HOSTED_URL", "https://convex.resonantprojects.art");
    vi.stubEnv("AGENT_TOOL_SECRET", "synthetic-test-secret");
    const fetchMock = stubFetch();

    await callConvex("getAgentRun", { runId: "run-1" });

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://convex-http.resonantprojects.art/agent-tools/getAgentRun",
    );
  });

  test("refuses to send a tool call to the production query origin", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://convex.resonantprojects.art");
    vi.stubEnv("AGENT_TOOL_SECRET", "synthetic-test-secret");
    const fetchMock = stubFetch();

    await expect(callConvex("getAgentRun", { runId: "run-1" })).rejects.toThrow(
      "is a Convex query origin",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("does not borrow CONVEX_URL when CONVEX_SITE_URL is missing", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "");
    vi.stubEnv("CONVEX_URL", "https://convex.resonantprojects.art");
    vi.stubEnv("AGENT_TOOL_SECRET", "synthetic-test-secret");
    const fetchMock = stubFetch();

    await expect(callConvex("getAgentRun", { runId: "run-1" })).rejects.toThrow(
      "CONVEX_SITE_URL is required",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("rejects site credentials before fetch can echo them in an error", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "http://user:synthetic@127.0.0.1:3211");
    vi.stubEnv("AGENT_TOOL_SECRET", "synthetic-test-secret");
    const fetchMock = stubFetch();

    await expect(callConvex("getAgentRun", { runId: "run-1" })).rejects.toThrow(
      /^CONVEX_SITE_URL must not contain credentials\.$/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("keeps an explicit isolated local HTTP actions origin", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "http://127.0.0.1:3211");
    vi.stubEnv("CONVEX_URL", "http://127.0.0.1:3210");
    vi.stubEnv("AGENT_TOOL_SECRET", "synthetic-test-secret");
    const fetchMock = stubFetch();

    await callConvex("getAgentRun", { runId: "run-1" });

    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://127.0.0.1:3211/agent-tools/getAgentRun",
    );
  });
});
