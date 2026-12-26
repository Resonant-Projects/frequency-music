import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import schema from "./schema";

const EMPTY_FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>f</title></channel></rss>`;

const start = Date.UTC(2026, 11, 25);

beforeEach(() => {
  vi.useFakeTimers({ now: start, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const t = convexTest(schema, modules);
  const id = await t.run((ctx) =>
    ctx.db.insert("feeds", {
      name: "Journal",
      url: "https://example.org/feed",
      type: "rss",
      enabled: true,
      lastItemAt: 5,
      metadata: { note: "keep" },
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  return {
    row: () => t.run((ctx) => ctx.db.get(id)),
    poll: async (response: () => Response) => {
      vi.stubGlobal("fetch", async () => response());
      await t.action(internal.ingest.pollAllFeedsInternal, {});
    },
  };
}

test("a failing feed says since when, how often and why", async () => {
  const { row, poll } = await setup();
  await poll(() => new Response("", { status: 503 }));
  const first = (await row())!.metadata.pollFailure;
  expect(first).toMatchObject({ count: 1, since: start });
  expect(first.error).toContain("503");
  vi.setSystemTime(start + 1000);
  await poll(() => new Response("", { status: 503 }));
  expect(await row()).toMatchObject({
    revision: 2,
    metadata: { note: "keep", pollFailure: { count: 2, since: start } },
  });
  expect(vi.mocked(console.error)).toHaveBeenCalledTimes(2);
});

test("a successful poll clears the failure and keeps the last item date", async () => {
  const { row, poll } = await setup();
  await poll(() => new Response("", { status: 503 }));
  await poll(() => new Response(EMPTY_FEED));
  const after = (await row())!;
  expect(after.metadata).toEqual({ note: "keep" });
  expect(after.lastItemAt).toBe(5);
  expect(after.lastPolledAt).toBe(start);
});
