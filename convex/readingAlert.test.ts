import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import schema from "./schema";

const PUSH_URL = "https://kuma.test/api/push/private-token";
const HOUR_MS = 60 * 60 * 1000;
const fetchMock =
  vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const logSpies = () =>
  (["log", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
let logs: ReturnType<typeof logSpies>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("SOURCE_READING_PUSH_URL", PUSH_URL);
  fetchMock.mockReset().mockImplementation(async () => new Response("ok"));
  vi.stubGlobal("fetch", fetchMock);
  logs = logSpies();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const logged = () =>
  logs
    .flatMap((spy) => spy.mock.calls)
    .map((call) => call.map(String).join(" "))
    .join("\n");

/** Records a batch through the real mutation and runs what it scheduled. */
async function recordBatch(
  counts: { attempted: number; failed: number },
  failures: { error: string; ageMs: number }[] = [],
) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const sourceId = await ctx.db.insert("sources", {
      type: "url",
      status: "text_ready",
      dedupeKey: "reading-alert",
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    });
    for (const { error, ageMs } of failures)
      await ctx.db.insert("extractionAttempts", {
        sourceId,
        origin: "worker",
        inputHash: "hash",
        prompt: "prompt",
        systemPrompt: "system",
        promptVersion: "test",
        sourceVersion: 1,
        model: "test",
        force: false,
        status: "failed",
        error,
        createdAt: 1,
        updatedAt: Date.now() - ageMs,
      });
  });
  await t.mutation(internal.dashboard.recordBatchExtractionOutcome, {
    ...counts,
    succeeded: counts.attempted - counts.failed,
    allFailed: counts.attempted > 0 && counts.failed === counts.attempted,
  });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  return await t.run(async (ctx) => ({
    jobs: (await ctx.db.system.query("_scheduled_functions").collect()).map(
      (job) => job.state.kind,
    ),
    stats: (await ctx.db.query("stats").collect()).length,
  }));
}

function onlyPush() {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  const { origin, pathname, searchParams } = new URL(url);
  expect(origin + pathname).toBe(PUSH_URL);
  expect(init.redirect).toBe("error");
  return {
    status: searchParams.getAll("status"),
    msg: searchParams.getAll("msg"),
  };
}

const allFailed = { attempted: 3, failed: 3 };

test("without the setting nothing is scheduled or sent", async () => {
  vi.stubEnv("SOURCE_READING_PUSH_URL", "");
  expect((await recordBatch(allFailed)).jobs).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("an http address is refused without logging it", async () => {
  vi.stubEnv("SOURCE_READING_PUSH_URL", PUSH_URL.replace("https:", "http:"));
  await recordBatch(allFailed);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(logged()).toContain("SOURCE_READING_PUSH_URL is not an https URL");
  expect(logged()).not.toContain("private-token");
});

test("a batch that fails completely reports down with the newest reason", async () => {
  const reason = "Your credit balance is too low to access the Anthropic API.";
  await recordBatch(allFailed, [
    { error: reason, ageMs: 0 },
    { error: "An earlier reason", ageMs: HOUR_MS / 2 },
  ]);
  expect(onlyPush()).toEqual({
    status: ["down"],
    msg: [`No source could be read (3 tried): ${reason}`],
  });
});

test("a failure from two hours ago is not given as the reason", async () => {
  await recordBatch(allFailed, [{ error: "Old reason", ageMs: 2 * HOUR_MS }]);
  expect(onlyPush()).toEqual({
    status: ["down"],
    msg: ["No source could be read (3 tried)"],
  });
});

test("a long reason is cut to 250 characters", async () => {
  await recordBatch(allFailed, [{ error: "x".repeat(1000), ageMs: 0 }]);
  expect(onlyPush().msg[0]).toHaveLength(250);
});

test("a batch that reads one source reports up", async () => {
  await recordBatch({ attempted: 3, failed: 2 }, [
    { error: "One bad source", ageMs: 0 },
  ]);
  expect(onlyPush()).toEqual({ status: ["up"], msg: ["Sources can be read"] });
});

test("a batch that attempts nothing sends nothing", async () => {
  expect((await recordBatch({ attempted: 0, failed: 0 })).jobs).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("values in the pasted sample address are replaced", async () => {
  vi.stubEnv("SOURCE_READING_PUSH_URL", `${PUSH_URL}?status=up&msg=OK&ping=`);
  await recordBatch(allFailed);
  expect(onlyPush()).toEqual({
    status: ["down"],
    msg: ["No source could be read (3 tried)"],
  });
});

test.each([
  {
    push: "answers 500",
    respond: async () => new Response("", { status: 500 }),
    log: "Source reading push got HTTP 500",
  },
  {
    push: "throws an error that names the address",
    respond: async () => {
      throw new TypeError(`fetch failed for ${PUSH_URL}`);
    },
    log: "Source reading push failed: TypeError",
  },
])("a push that $push leaves the batch recorded", async ({ respond, log }) => {
  fetchMock.mockImplementation(respond);
  const { jobs, stats } = await recordBatch(allFailed);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(jobs).toEqual(["success"]);
  expect(stats).toBeGreaterThan(0);
  expect(logged()).toContain(log);
  expect(logged()).not.toContain("private-token");
});
