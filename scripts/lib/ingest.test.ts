import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

// Declared before the module under test is imported: `ingest` reaches
// `convexClient`, which pulls in `varlock/auto-load` — that would otherwise
// resolve secrets from `.env.local`/1Password and make these tests
// environment-dependent.
vi.mock("varlock/auto-load", () => ({}));

import {
  type MinimalClient,
  createSourceIngestor,
  textUpdater,
} from "./ingest";
import type { Id } from "../../convex/_generated/dataModel";

type Call = {
  kind: "query" | "mutation";
  name: string;
  args: Record<string, unknown>;
};

const savedBypass = process.env.AUTH_BYPASS_SECRET;

beforeEach(() => {
  process.env.AUTH_BYPASS_SECRET = String(Date.now());
});

afterEach(() => {
  if (savedBypass === undefined)
    Reflect.deleteProperty(process.env, "AUTH_BYPASS_SECRET");
  else process.env.AUTH_BYPASS_SECRET = savedBypass;
});

function fakeClient(
  handlers: Record<string, (args: Record<string, unknown>) => unknown>,
) {
  const calls: Call[] = [];
  const dispatch =
    (kind: "query" | "mutation") =>
    (_ref: unknown, args: Record<string, unknown>) => {
      const name =
        "dedupeKey" in args && kind === "query"
          ? "sources:getByDedupeKey"
          : "status" in args && kind === "query"
            ? "sources:listByStatus"
            : "rawText" in args && kind === "mutation" && "id" in args
              ? "sources:updateText"
              : "transcript" in args && kind === "mutation" && "id" in args
                ? "sources:updateText"
                : "status" in args && kind === "mutation"
                  ? "sources:updateStatus"
                  : "sources:create";
      calls.push({ kind, name, args });
      const handler = handlers[name];
      if (!handler) throw new Error(`no fake handler for ${name}`);
      return Promise.resolve().then(() => handler(args));
    };
  const client = {
    query: dispatch("query"),
    mutation: dispatch("mutation"),
  } as unknown as MinimalClient;
  return { client, calls };
}

describe("ingest", () => {
  test("skips existing, creates new, applies capText, counts correctly", async () => {
    const { client, calls } = fakeClient({
      "sources:getByDedupeKey": (args) =>
        args.dedupeKey === "url:a.example" ? { _id: "s1" } : null,
      "sources:create": () => ({ id: "s2", created: true }),
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: () =>
        Promise.resolve({ ok: true as const, text: "T".repeat(150) }),
      log: () => {},
    });
    const summary = await ingestor.ingest([
      {
        type: "url",
        title: "Old",
        url: "https://a.example",
      },
      {
        type: "url",
        title: "New",
        url: "https://b.example",
      },
      {
        type: "pdf",
        title: "Short text",
        fileSha256: "short-sha",
        rawText: "tiny",
      },
    ]);
    expect(summary).toEqual({ created: 2, skipped: 1, failed: 0 });
    const creates = calls.filter((call) => call.name === "sources:create");
    expect(creates.length).toBe(2);
    expect((creates[0]!.args.rawText as string).length).toBe(150);
    expect(creates[1]!.args.rawText).toBeUndefined();
    expect(creates[0]!.args.devBypassSecret).toBeDefined();
    for (const call of calls.filter((c) => c.kind === "query"))
      expect(call.args.devBypassSecret).toBe(process.env.AUTH_BYPASS_SECRET);
    expect(creates.map((call) => call.args.dedupeKey)).toEqual([
      "url:b.example",
      "pdf:short-sha",
    ]);
  });

  test("failed fetch still creates the source without rawText", async () => {
    const { client, calls } = fakeClient({
      "sources:getByDedupeKey": () => null,
      "sources:create": () => ({ id: "s9", created: true }),
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: () =>
        Promise.resolve({ ok: false as const, error: "blocked" }),
      log: () => {},
    });
    const summary = await ingestor.ingest([
      {
        type: "url",
        title: "Blocked",
        url: "https://c.example",
      },
    ]);
    expect(summary).toEqual({ created: 1, skipped: 0, failed: 0 });
    const create = calls.find((call) => call.name === "sources:create");
    expect(create?.args.rawText).toBeUndefined();
  });

  test("a throwing mutation counts as failed and does not abort the batch", async () => {
    let first = true;
    const { client } = fakeClient({
      "sources:getByDedupeKey": () => null,
      "sources:create": () => {
        if (first) {
          first = false;
          throw new Error("validator rejected");
        }
        return { id: "ok", created: true };
      },
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      log: () => {},
    });
    const summary = await ingestor.ingest([
      { type: "url", title: "Bad", url: "https://bad.example" },
      { type: "url", title: "Good", url: "https://good.example" },
    ]);
    expect(summary).toEqual({ created: 1, skipped: 0, failed: 1 });
  });
});

describe("refetchByStatus", () => {
  const rows = [
    {
      _id: "a",
      type: "url",
      status: "text_ready",
      canonicalUrl: "https://a.example",
      rawText: "short",
      title: "A",
    },
    {
      _id: "b",
      type: "notion",
      status: "text_ready",
      canonicalUrl: "https://b.example",
      rawText: "short",
      title: "B",
    },
    {
      _id: "c",
      type: "url",
      status: "extracted",
      canonicalUrl: "https://c.example",
      rawText: "short",
      title: "C",
    },
    {
      _id: "d",
      type: "url",
      status: "text_ready",
      canonicalUrl: undefined,
      rawText: "",
      title: "D",
    },
    {
      _id: "e",
      type: "url",
      status: "text_ready",
      canonicalUrl: "https://e.example",
      rawText: "x".repeat(5000),
      title: "E",
    },
  ];

  test("filters by type/url/length, updates text, resets extracted rows when reExtract", async () => {
    const { client, calls } = fakeClient({
      "sources:listByStatus": (args) =>
        rows.filter((row) => row.status === args.status),
      "sources:updateText": () => null,
      "sources:updateStatus": () => null,
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: () =>
        Promise.resolve({ ok: true as const, text: "full text ".repeat(200) }),
      log: () => {},
    });
    const summary = await ingestor.refetchByStatus(
      ["text_ready", "extracted"],
      {
        types: ["url"],
        minLength: 1000,
        reExtract: true,
      },
    );
    expect(summary).toEqual({ updated: 2, skipped: 0, failed: 0 });
    const updates = calls.filter((call) => call.name === "sources:updateText");
    expect(
      updates
        .map((call) => {
          const id = call.args.id;
          if (typeof id !== "string") throw new TypeError("Expected string id");
          return id;
        })
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(["a", "c"]);
    const resets = calls.filter((call) => call.name === "sources:updateStatus");
    expect(resets.length).toBe(1);
    expect(resets[0]!.args).toMatchObject({ id: "c", status: "text_ready" });
    for (const call of calls.filter((c) => c.kind === "query"))
      expect(call.args.devBypassSecret).toBe(process.env.AUTH_BYPASS_SECRET);
  });

  test("fetched text not longer than current counts as skipped", async () => {
    const { client, calls } = fakeClient({
      "sources:listByStatus": (args) =>
        rows.filter((row) => row.status === args.status),
      "sources:updateText": () => null,
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: () => Promise.resolve({ ok: true as const, text: "ab" }),
      log: () => {},
    });
    const summary = await ingestor.refetchByStatus(["text_ready"], {
      types: ["url"],
      minLength: 1000,
    });
    expect(summary.updated).toBe(0);
    expect(summary.skipped).toBeGreaterThan(0);
    expect(
      calls.filter((call) => call.name === "sources:updateText").length,
    ).toBe(0);
  });

  test("keeps supplied text, refuses a bot wall and names the version it read", async () => {
    const row = (id: string, extra: object = {}) => ({
      _id: id,
      type: "url",
      status: "text_ready",
      canonicalUrl: `https://${id}.example`,
      rawText: "short",
      title: id,
      updatedAt: 7,
      ...extra,
    });
    const { client, calls } = fakeClient({
      "sources:listByStatus": () => [
        row("supplied", { metadata: { sourceRecovery: { providedAt: 1 } } }),
        row("walled"),
        row("open", { metadata: { sourceRecovery: { accessChangedAt: 1 } } }),
      ],
      "sources:updateText": () => null,
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: async (url) => ({
        ok: true as const,
        text: url.includes("walled")
          ? "Just a moment... Performing security verification. This website uses a security service to protect against malicious bots."
          : "full text ".repeat(200),
      }),
      log: () => {},
    });
    expect(await ingestor.refetchByStatus(["text_ready"])).toEqual({
      updated: 1,
      skipped: 1,
      failed: 0,
    });
    const updates = calls.filter((call) => call.name === "sources:updateText");
    expect(updates.map((call) => call.args)).toMatchObject([
      { id: "open", expectedUpdatedAt: 7 },
    ]);
  });

  test("keeps the current text when a usable page is shorter", async () => {
    const { client, calls } = fakeClient({
      "sources:listByStatus": () => [
        {
          _id: "longer",
          type: "url",
          status: "text_ready",
          canonicalUrl: "https://longer.example",
          rawText: "x".repeat(900),
          title: "longer",
          updatedAt: 7,
        },
      ],
      "sources:updateText": () => null,
    });
    const ingestor = createSourceIngestor({
      client,
      rateMs: 0,
      fetchText: () =>
        Promise.resolve({ ok: true as const, text: "full text ".repeat(50) }),
      log: () => {},
    });
    expect(await ingestor.refetchByStatus(["text_ready"])).toEqual({
      updated: 0,
      skipped: 1,
      failed: 0,
    });
    expect(calls.some((call) => call.name === "sources:updateText")).toBe(
      false,
    );
  });
});

describe("textUpdater", () => {
  const setup = (source: unknown) => {
    const saved: unknown[] = [];
    const client = {
      query: async () => source,
      mutation: async (_ref: unknown, args: unknown) => void saved.push(args),
    } as unknown as MinimalClient;
    return { saved, updater: () => textUpdater(client, "s1" as Id<"sources">) };
  };

  test("saves against the version read before the fetch", async () => {
    const { saved, updater } = setup({ updatedAt: 7 });
    const save = await updater();
    await save("full text ".repeat(20));
    expect(saved).toMatchObject([{ id: "s1", expectedUpdatedAt: 7 }]);
  });

  test("refuses unusable text and Sources it must not touch", async () => {
    const { saved, updater } = setup({ updatedAt: 7 });
    await expect((await updater())("too short")).rejects.toThrow("2 words");
    await expect(setup(null).updater()).rejects.toThrow("not found");
    await expect(
      setup({
        updatedAt: 7,
        metadata: { sourceRecovery: { providedAt: 1 } },
      }).updater(),
    ).rejects.toThrow("supplied");
    expect(saved).toEqual([]);
  });
});
