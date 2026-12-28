import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { modules } from "../harness/modules";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { seedUser } from "./testHelpers";

const SECRET = "inert-ingest-test-secret";

// Scheduled passage indexing stays queued: these tests compare the job list
// before and after each delivery and never run the passage worker.
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("INGEST_SHARED_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof convexTest>;
type Delivery = {
  id: Id<"sources">;
  created: boolean;
  contentChanged: boolean;
};

const paper = "The full paper on interval ratios and just tuning. ".repeat(8);
const revised = "The full paper, revised to cover meantone. ";
const abstract = "We study interval ratios.";
const longAbstract = "We study interval ratios at great length. ".repeat(20);

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const KEY = "arxiv:2603.27528";
const paperUrl = { url: "https://arxiv.org/abs/2603.27528", title: "Paper" };
const rssItem = {
  feedUrl: "https://arxiv.org/rss/cs.SD",
  guid: "oai:arXiv.org:2603.27528v1",
  link: "https://arxiv.org/abs/2603.27528v1",
  title: "Feed title",
};

const post = (t: T, path: "url" | "rssItem", payload: object) =>
  t.fetch(`/ingest/${path}`, {
    method: "POST",
    headers: { "x-ingest-secret": SECRET },
    body: JSON.stringify(payload),
  });

async function deliver(
  t: T,
  path: "url" | "rssItem",
  payload: object,
): Promise<Delivery> {
  const response = await post(t, path, payload);
  expect(response.status).toBe(200);
  const { ok, ...result } = (await response.json()) as Delivery & {
    ok: boolean;
  };
  expect(ok).toBe(true);
  return result;
}

const rows = (t: T): Promise<Doc<"sources">[]> =>
  t.run((ctx) => ctx.db.query("sources").collect());

async function onlyRow(t: T): Promise<Doc<"sources">> {
  const [row, ...others] = await rows(t);
  expect(others).toEqual([]);
  if (!row) throw new Error("source missing");
  return row;
}

const passageJobs = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((job) => job.name.startsWith("passages:"))
      .map((job) => job._id),
  );

async function markExtracted(t: T, id: Id<"sources">) {
  await t.run((ctx) => ctx.db.patch("sources", id, { status: "extracted" }));
  return { before: await onlyRow(t), jobs: await passageJobs(t) };
}

describe("transport", () => {
  test.each([undefined, "summary", "full"])(
    "a first RSS delivery marked %s stores its text but not the mark",
    async (textKind) => {
      const t = convexTest(schema, modules);
      const result = await deliver(t, "rssItem", {
        ...rssItem,
        summaryText: abstract,
        textKind,
      });
      expect(result).toMatchObject({ created: true, contentChanged: true });
      const row = await onlyRow(t);
      expect(row).toMatchObject({
        type: "rss",
        dedupeKey: KEY,
        rawText: abstract,
        status: "text_ready",
        createdBy: "system",
      });
      expect(row).not.toHaveProperty("rssTextKind");
      expect(row).not.toHaveProperty("textKind");
      expect(await passageJobs(t)).toHaveLength(1);
    },
  );

  test.each(["abstract", "FULL", "", null, 1, { kind: "full" }])(
    "textKind %j is rejected before any write",
    async (textKind) => {
      const t = convexTest(schema, modules);
      const response = await post(t, "rssItem", {
        ...rssItem,
        summaryText: abstract,
        textKind,
      });
      expect(response.status).toBe(400);
      expect(await rows(t)).toEqual([]);
      expect(await passageJobs(t)).toEqual([]);
    },
  );
});

async function extractedPaper(t: T) {
  const { id } = await deliver(t, "url", { ...paperUrl, rawText: paper });
  return { id, ...(await markExtracted(t, id)) };
}

const TEXT_FIELDS = ["rawText", "transcript", "rawTextSha256"] as const;
const KEPT_FIELDS = [
  ...TEXT_FIELDS,
  "_id",
  "dedupeKey",
  "status",
  "blockedReason",
  "type",
  "createdBy",
  "tags",
] as const;

const pick = (row: Doc<"sources">, fields: readonly (keyof typeof row)[]) =>
  Object.fromEntries(fields.map((field) => [field, row[field]]));

describe("RSS text that is not marked full", () => {
  const unproven = [
    ["an unmarked abstract", { summaryText: abstract }],
    ["a marked abstract", { summaryText: abstract, textKind: "summary" }],
    ["an unmarked text longer than the paper", { summaryText: longAbstract }],
    [
      "a marked summary longer than the paper",
      { summaryText: longAbstract, textKind: "summary" },
    ],
  ] as const;

  test.each(unproven)("%s keeps a URL article", async (_name, text) => {
    const t = convexTest(schema, modules);
    const { id, before, jobs } = await extractedPaper(t);
    const result = await deliver(t, "rssItem", { ...rssItem, ...text });
    const after = await onlyRow(t);
    expect(after.rawText).toBe(paper);
    expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
    expect(await passageJobs(t)).toEqual(jobs);
    expect(result).toEqual({ id, created: false, contentChanged: false });
  });

  test("a kept article still takes the feed's metadata and keeps its owner", async () => {
    const t = convexTest(schema, modules);
    const { id } = await deliver(t, "url", {
      ...paperUrl,
      rawText: paper,
      tags: ["tuning"],
    });
    const createdBy = (await seedUser(t, "reader")) as Id<"users">;
    await t.run((ctx) =>
      ctx.db.patch("sources", id, {
        createdBy,
        status: "review_needed",
        blockedReason: "ai_error",
      }),
    );
    const before = await onlyRow(t);
    await deliver(t, "rssItem", {
      ...rssItem,
      publishedAt: 5,
      summaryText: abstract,
    });
    const after = await onlyRow(t);
    expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
    expect(after).toMatchObject({
      rawText: paper,
      title: rssItem.title,
      canonicalUrl: rssItem.link,
      feedUrl: rssItem.feedUrl,
      rssGuid: rssItem.guid,
      publishedAt: 5,
    });
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
  });

  test("an RSS Source upgraded by URL keeps the paper through a cross-listed revision", async () => {
    const t = convexTest(schema, modules);
    const first = await deliver(t, "rssItem", {
      ...rssItem,
      summaryText: abstract,
    });
    const { jobs } = await markExtracted(t, first.id);
    const upgrade = await deliver(t, "url", { ...paperUrl, rawText: paper });
    expect(upgrade).toEqual({
      id: first.id,
      created: false,
      contentChanged: true,
    });
    expect(await onlyRow(t)).toMatchObject({
      type: "rss",
      rawText: paper,
      rawTextSha256: sha256(paper),
      status: "text_ready",
    });
    expect(await passageJobs(t)).toHaveLength(jobs.length + 1);

    const { before, jobs: upgraded } = await markExtracted(t, first.id);
    const again = await deliver(t, "rssItem", {
      feedUrl: "https://arxiv.org/rss/eess.AS",
      guid: "oai:arXiv.org:2603.27528v2",
      link: "https://arxiv.org/abs/2603.27528v2",
      summaryText: `${abstract} Version two.`,
    });
    expect(again).toEqual({
      id: first.id,
      created: false,
      contentChanged: false,
    });
    const after = await onlyRow(t);
    expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
    expect(await passageJobs(t)).toEqual(upgraded);
  });

  test.each([undefined, "summary"])(
    "a delivery marked %s fills an arXiv Source that has no text",
    async (textKind) => {
      const t = convexTest(schema, modules);
      const { id } = await deliver(t, "url", { ...paperUrl, rawText: " \n" });
      expect((await onlyRow(t)).status).toBe("ingested");
      const result = await deliver(t, "rssItem", {
        ...rssItem,
        summaryText: abstract,
        textKind,
      });
      expect(result).toEqual({ id, created: false, contentChanged: true });
      expect(await onlyRow(t)).toMatchObject({
        rawText: abstract,
        rawTextSha256: sha256(abstract),
        status: "text_ready",
      });
      expect(await passageJobs(t)).toHaveLength(1);
    },
  );

  test("neither RSS text nor its transcript joins a stored transcript under a blank article", async () => {
    const t = convexTest(schema, modules);
    const { id } = await deliver(t, "url", paperUrl);
    await t.run((ctx) =>
      ctx.db.patch("sources", id, { rawText: " ", transcript: paper }),
    );
    const { before, jobs } = await markExtracted(t, id);
    const result = await t.mutation(internal.sources.upsertExternal, {
      dedupeKey: KEY,
      type: "rss",
      rawText: abstract,
      transcript: longAbstract,
    });
    expect(result).toEqual({ id, created: false, contentChanged: false });
    const after = await onlyRow(t);
    expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
    expect(await passageJobs(t)).toEqual(jobs);
  });

  test.each(["extracted", "ingested"] as const)(
    "an identical repeat leaves an %s Source alone",
    async (status) => {
      const t = convexTest(schema, modules);
      const item = { ...rssItem, summaryText: abstract };
      const { id } = await deliver(t, "rssItem", item);
      await t.run((ctx) => ctx.db.patch("sources", id, { status }));
      const before = await onlyRow(t);
      const jobs = await passageJobs(t);
      const result = await deliver(t, "rssItem", item);
      expect(result).toEqual({ id, created: false, contentChanged: false });
      const after = await onlyRow(t);
      expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
      expect(await passageJobs(t)).toEqual(jobs);
    },
  );
});

describe("legitimate replacement", () => {
  test("explicit full RSS text replaces a longer paper once", async () => {
    const t = convexTest(schema, modules);
    const { id, jobs } = await extractedPaper(t);
    const item = { ...rssItem, summaryText: revised, textKind: "full" };
    const result = await deliver(t, "rssItem", item);
    expect(result).toEqual({ id, created: false, contentChanged: true });
    expect(await onlyRow(t)).toMatchObject({
      type: "url",
      rawText: revised,
      rawTextSha256: sha256(revised),
      status: "text_ready",
    });
    const replaced = await passageJobs(t);
    expect(replaced).toHaveLength(jobs.length + 1);

    await markExtracted(t, id);
    const repeat = await deliver(t, "rssItem", item);
    expect(repeat).toEqual({ id, created: false, contentChanged: false });
    expect((await onlyRow(t)).status).toBe("extracted");
    expect(await passageJobs(t)).toEqual(replaced);
  });

  test("blank text marked full keeps the paper", async () => {
    const t = convexTest(schema, modules);
    const { id, before, jobs } = await extractedPaper(t);
    for (const summaryText of [undefined, "", " \n\t "]) {
      const item = { ...rssItem, summaryText, textKind: "full" };
      const result = await deliver(t, "rssItem", item);
      expect(result).toEqual({ id, created: false, contentChanged: false });
    }
    const after = await onlyRow(t);
    expect(pick(after, KEPT_FIELDS)).toEqual(pick(before, KEPT_FIELDS));
    expect(await passageJobs(t)).toEqual(jobs);
  });

  test.each([undefined, "summary", "full"])(
    "an ordinary feed item marked %s still replaces its text",
    async (textKind) => {
      const t = convexTest(schema, modules);
      const item = {
        feedUrl: "https://feed.test/rss.xml",
        guid: "entry-1",
        link: "https://feed.test/entry-1",
      };
      const { id } = await deliver(t, "rssItem", {
        ...item,
        summaryText: paper,
      });
      const { jobs } = await markExtracted(t, id);
      const result = await deliver(t, "rssItem", {
        ...item,
        summaryText: abstract,
        textKind,
      });
      expect(result).toEqual({ id, created: false, contentChanged: true });
      expect(await onlyRow(t)).toMatchObject({
        rawText: abstract,
        rawTextSha256: sha256(abstract),
        status: "text_ready",
      });
      expect(await passageJobs(t)).toHaveLength(jobs.length + 1);
    },
  );

  test.each([
    ["archived", { status: "archived" }],
    ["recovered", { metadata: { sourceRecovery: { providedAt: 1 } } }],
    ["re-requested", { metadata: { sourceRecovery: { accessChangedAt: 1 } } }],
  ] as const)(
    "explicit full text cannot change an %s Source",
    async (_name, owned) => {
      const t = convexTest(schema, modules);
      const { id, jobs } = await extractedPaper(t);
      await t.run((ctx) => ctx.db.patch("sources", id, owned));
      const before = await onlyRow(t);
      const item = { ...rssItem, summaryText: revised, textKind: "full" };
      const result = await deliver(t, "rssItem", item);
      expect(result).toEqual({ id, created: false, contentChanged: false });
      expect(await onlyRow(t)).toEqual(before);
      expect(await passageJobs(t)).toEqual(jobs);
    },
  );
});
