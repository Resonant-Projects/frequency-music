import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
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

// Scheduled passage indexing stays queued: these tests compare the job list
// before and after each delivery and never run the passage worker.
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type T = ReturnType<typeof convexTest>;
type Upsert = FunctionArgs<typeof internal.sources.upsertExternal>;

const article = "An article about interval ratios and just tuning. ".repeat(4);
const replacement = "A revised article about meantone temperament. ".repeat(4);
const transcript = "A spoken transcript about overtone singing. ".repeat(4);
const BLANKS = ["", "   \n\t "] as const;

const deliveries = {
  url: { dedupeKey: "url:blank", type: "url", canonicalUrl: "https://x.org/a" },
  notion: { dedupeKey: "notion:blank", type: "notion", notionPageId: "page" },
} satisfies Record<string, Upsert>;

const upsert = (t: T, args: Upsert) =>
  t.mutation(internal.sources.upsertExternal, args);

async function stored(t: T, id: Id<"sources">): Promise<Doc<"sources">> {
  const source = await t.run((ctx) => ctx.db.get("sources", id));
  if (!source) throw new Error("source missing");
  return source;
}

const passageJobs = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((job) => job.name.startsWith("passages:"))
      .map((job) => job._id),
  );

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function extractedArticle(t: T, base: Upsert) {
  const { id } = await upsert(t, { ...base, rawText: article, title: "Old" });
  await t.run((ctx) => ctx.db.patch("sources", id, { status: "extracted" }));
  return { id, before: await stored(t, id), jobs: await passageJobs(t) };
}

describe("blank external deliveries preserve stored Source text", () => {
  for (const [name, base] of Object.entries(deliveries))
    for (const blank of [undefined, ...BLANKS])
      test(`${name} repeat with ${JSON.stringify(blank)} keeps body, hash, status and jobs`, async () => {
        const t = convexTest(schema, modules);
        const { id, before, jobs } = await extractedArticle(t, base);
        const result = await upsert(t, {
          ...base,
          rawText: blank,
          title: "New",
        });
        expect(result).toEqual({ id, created: false, contentChanged: false });
        const after = await stored(t, id);
        expect(after.title).toBe("New");
        expect(after.rawText).toBe(article);
        expect(after.rawTextSha256).toBe(before.rawTextSha256);
        expect(after.status).toBe("extracted");
        expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
        expect(await passageJobs(t)).toEqual(jobs);
      });

  const firstDeliveries: Upsert[] = [
    deliveries.url,
    deliveries.notion,
    { dedupeKey: "youtube:v", type: "youtube" },
  ];
  for (const base of firstDeliveries)
    for (const blank of [undefined, ...BLANKS])
      test(`${base.type} blank first insert (${JSON.stringify(blank)}) stays private and ingested without hash or job`, async () => {
        const t = convexTest(schema, modules);
        const result = await upsert(t, {
          ...base,
          rawText: base.type === "youtube" ? undefined : blank,
          transcript: base.type === "notion" ? undefined : blank,
        });
        expect(result).toMatchObject({ created: true, contentChanged: false });
        const row = await stored(t, result.id);
        expect(row).toMatchObject({
          status: "ingested",
          visibility: "private",
        });
        expect(row.rawText).toBeUndefined();
        expect(row.transcript).toBeUndefined();
        expect(row.rawTextSha256).toBeUndefined();
        expect(await passageJobs(t)).toEqual([]);
      });

  test("transcript-only YouTube blank repeats keep the transcript", async () => {
    const t = convexTest(schema, modules);
    const base: Upsert = { dedupeKey: "youtube:v", type: "youtube" };
    const { id } = await upsert(t, { ...base, transcript });
    const before = await stored(t, id);
    const jobs = await passageJobs(t);
    for (const blank of [undefined, ...BLANKS])
      await upsert(t, { ...base, transcript: blank, rawText: blank });
    const after = await stored(t, id);
    expect(after.transcript).toBe(transcript);
    expect(after.rawText).toBeUndefined();
    expect(after.rawTextSha256).toBe(before.rawTextSha256);
    expect(await passageJobs(t)).toEqual(jobs);
  });

  test("a blocked row keeps its reason and status on a blank repeat", async () => {
    const t = convexTest(schema, modules);
    const { id } = await upsert(t, deliveries.url);
    await t.run((ctx) =>
      ctx.db.patch("sources", id, {
        status: "review_needed",
        blockedReason: "no_text",
        blockedDetails: "Paywall",
      }),
    );
    await upsert(t, { ...deliveries.url, rawText: " " });
    expect(await stored(t, id)).toMatchObject({
      status: "review_needed",
      blockedReason: "no_text",
      blockedDetails: "Paywall",
    });
    expect(await passageJobs(t)).toEqual([]);
  });
});

describe("nonblank external deliveries", () => {
  test("a genuine replacement is text_ready with a new hash and one job; repeating it adds none", async () => {
    const t = convexTest(schema, modules);
    const { id, jobs } = await extractedArticle(t, deliveries.url);
    const changed = await upsert(t, {
      ...deliveries.url,
      rawText: replacement,
    });
    expect(changed.contentChanged).toBe(true);
    const after = await stored(t, id);
    expect(after).toMatchObject({ status: "text_ready", rawText: replacement });
    expect(after.rawTextSha256).toBe(await sha256(replacement));
    const replaced = await passageJobs(t);
    expect(replaced).toHaveLength(jobs.length + 1);
    await t.run((ctx) => ctx.db.patch("sources", id, { status: "extracted" }));
    const repeat = await upsert(t, { ...deliveries.url, rawText: replacement });
    expect(repeat.contentChanged).toBe(false);
    expect((await stored(t, id)).status).toBe("extracted");
    expect(await passageJobs(t)).toEqual(replaced);
  });

  test("blank rawText with a transcript hashes the untrimmed transcript on insert", async () => {
    const t = convexTest(schema, modules);
    const padded = `  ${transcript}\n`;
    const { id } = await upsert(t, {
      ...deliveries.url,
      rawText: " ",
      transcript: padded,
    });
    const row = await stored(t, id);
    expect(row.rawText).toBeUndefined();
    expect(row.transcript).toBe(padded);
    expect(row.rawTextSha256).toBe(await sha256(padded));
    expect(row.status).toBe("text_ready");
    expect(await passageJobs(t)).toHaveLength(1);
  });

  test("a transcript shadowed by a stored article is saved without rehashing", async () => {
    const t = convexTest(schema, modules);
    const { id, before, jobs } = await extractedArticle(t, deliveries.url);
    const result = await upsert(t, {
      ...deliveries.url,
      rawText: "",
      transcript,
    });
    expect(result.contentChanged).toBe(false);
    const after = await stored(t, id);
    expect(after.transcript).toBe(transcript);
    expect(after.rawText).toBe(article);
    expect(after.rawTextSha256).toBe(before.rawTextSha256);
    expect(after.status).toBe("extracted");
    expect(await passageJobs(t)).toEqual(jobs);
  });

  test("a transcript replaces a legacy whitespace article; a blank repeat leaves it alone", async () => {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) =>
      ctx.db.insert("sources", {
        type: "url",
        dedupeKey: deliveries.url.dedupeKey,
        rawText: "  \n ",
        status: "ingested",
        visibility: "private",
        createdBy: "system",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await upsert(t, { ...deliveries.url, rawText: "" });
    expect((await stored(t, id)).rawText).toBe("  \n ");
    expect(await passageJobs(t)).toEqual([]);
    const result = await upsert(t, { ...deliveries.url, transcript });
    expect(result.contentChanged).toBe(true);
    const row = await stored(t, id);
    expect(row.rawText || row.transcript).toBe(transcript);
    expect(row.rawTextSha256).toBe(await sha256(transcript));
    expect(row.status).toBe("text_ready");
    expect(await passageJobs(t)).toHaveLength(1);
  });

  test("a transcript under a whitespace article reindexes even when its hash was stored", async () => {
    const t = convexTest(schema, modules);
    const id = await t.run(async (ctx) =>
      ctx.db.insert("sources", {
        type: "url",
        dedupeKey: deliveries.url.dedupeKey,
        rawText: " ",
        transcript,
        rawTextSha256: await sha256(transcript),
        status: "review_needed",
        blockedReason: "no_text",
        visibility: "private",
        createdBy: "system",
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const result = await upsert(t, { ...deliveries.url, transcript });
    expect(result.contentChanged).toBe(true);
    const row = await stored(t, id);
    expect(row.rawText).toBeUndefined();
    expect(row.status).toBe("text_ready");
    expect(row.blockedReason).toBeUndefined();
    expect(await passageJobs(t)).toHaveLength(1);
  });

  test("a shadowed transcript leaves an ingested, blocked article row alone", async () => {
    const t = convexTest(schema, modules);
    const { id } = await upsert(t, { ...deliveries.url, rawText: article });
    await t.run((ctx) =>
      ctx.db.patch("sources", id, {
        status: "ingested",
        blockedReason: "no_text",
        rawTextSha256: undefined,
      }),
    );
    const jobs = await passageJobs(t);
    const result = await upsert(t, { ...deliveries.url, transcript });
    expect(result.contentChanged).toBe(false);
    const row = await stored(t, id);
    expect(row).toMatchObject({
      rawText: article,
      transcript,
      status: "ingested",
      blockedReason: "no_text",
    });
    expect(row.rawTextSha256).toBeUndefined();
    expect(await passageJobs(t)).toEqual(jobs);
  });
});
