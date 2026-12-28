/** Guards the row sizes that docs/atlas-read-headroom.md quotes. */
import type { WithoutSystemFields } from "convex/server";
import { getDocumentSize } from "convex/values";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vite-plus/test";
import { modules } from "../harness/modules";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";
import { TRANSCRIPT_MAX_CHARS } from "./shared/agentContract";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./shared/embeddingText";
import { SOURCE_TEXT_MAX_CHARS } from "./shared/sourceText";

const READ_LIMIT_BYTES = 16 * 1024 * 1024;
const READ_LIMIT_DOCUMENTS = 32_000;
const PIPELINE_SOURCES = 200;

const concept: WithoutSystemFields<Doc<"concepts">> = {
  name: "sympathetic resonance",
  displayName: "Sympathetic resonance",
  description: "d".repeat(200),
  aliases: [
    "sympathetic vibration",
    "resonant coupling",
    "induced resonance",
    "passive string response",
    "coupled oscillation",
  ],
  domain: "acoustics",
  domains: ["acoustics", "tuning"],
  missionRelevance: "on",
  relevanceRationale: "r".repeat(120),
  classifiedAt: 1,
  classifierModel: "claude-haiku-5-5",
  mentionCount: 3,
  hypothesisCount: 0,
  createdAt: 1,
  updatedAt: 1,
};

const source: WithoutSystemFields<Doc<"sources">> = {
  type: "url",
  title: "A primary source on sympathetic resonance",
  canonicalUrl: "https://example.org/articles/sympathetic-resonance",
  rawTextSha256: "0".repeat(64),
  topics: ["resonance", "string instruments", "just intonation"],
  status: "extracted",
  dedupeKey: "url:https://example.org/articles/sympathetic-resonance",
  visibility: "private",
  createdBy: "system",
  createdAt: 1,
  updatedAt: 1,
};

async function conceptSize(fields: Partial<typeof concept> = {}) {
  return await convexTest(schema, modules).run(async (ctx) => {
    const id = await ctx.db.insert("concepts", { ...concept, ...fields });
    return getDocumentSize((await ctx.db.get("concepts", id))!);
  });
}

async function sourceSize(fields: Partial<typeof source> = {}) {
  return await convexTest(schema, modules).run(async (ctx) => {
    const id = await ctx.db.insert("sources", { ...source, ...fields });
    return getDocumentSize((await ctx.db.get("sources", id))!);
  });
}

describe("home atlas read headroom", () => {
  test("an embedded concept is 13 to 16 KB, and 1,300 of them exceed one query", async () => {
    const embedded = await conceptSize({
      embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.5),
      embeddingModel: EMBEDDING_MODEL,
    });

    expect(embedded).toBe(14_682);
    expect(embedded).toBeGreaterThan(13_000);
    expect(embedded).toBeLessThan(16_000);
    expect(1_300 * embedded).toBeGreaterThan(READ_LIMIT_BYTES);
    expect(Math.floor(READ_LIMIT_BYTES / embedded)).toBe(1_142);
  });

  test("a concept without an embedding reaches the byte limit before the document limit", async () => {
    const plain = await conceptSize();

    expect(plain).toBe(807);
    expect(Math.floor(READ_LIMIT_BYTES / plain)).toBe(20_789);
    expect(READ_LIMIT_DOCUMENTS * plain).toBeGreaterThan(READ_LIMIT_BYTES);
  });

  test("a Source is its text plus less than 2 KB, and 200 long ones exceed one query", async () => {
    const base = await sourceSize();
    const short = await sourceSize({ rawText: "x".repeat(10_000) });
    const long = await sourceSize({
      rawText: "x".repeat(SOURCE_TEXT_MAX_CHARS),
    });
    const youtube = await sourceSize({
      type: "youtube",
      youtubeVideoId: "abcdefghijk",
      transcript: "x".repeat(TRANSCRIPT_MAX_CHARS),
    });

    expect({ base, short, long, youtube }).toEqual({
      base: 484,
      short: 10_494,
      long: 100_494,
      youtube: 400_529,
    });
    expect(base).toBeLessThan(2_000);
    expect(short - 10_000).toBeLessThan(2_000);
    expect(long - 100_000).toBeLessThan(2_000);
    expect(youtube - 400_000).toBeLessThan(2_000);
    expect(PIPELINE_SOURCES * long).toBeGreaterThan(READ_LIMIT_BYTES);
  });
});
