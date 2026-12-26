import { convexTest } from "convex-test";
import { describe, expect, test } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";
import {
  SOURCE_BLOCKED_REASONS,
  type SourceBlockedReason,
  type SourceStatus,
} from "./shared/statuses";

type Row = {
  title: string;
  status: SourceStatus;
  updatedAt: number;
  visibility?: "private" | "followers" | "public";
  blockedReason?: SourceBlockedReason;
};

async function inboxTitles(rows: Row[], limit?: number) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (const row of rows)
      await ctx.db.insert("sources", {
        type: "url",
        dedupeKey: `url:example.org/${row.title}`,
        visibility: "private",
        createdBy: "system",
        createdAt: 1,
        ...row,
      });
  });
  const inbox = await t
    .withIdentity({ subject: "reader" })
    .query(api.inbox.list, { limit });
  return inbox.map((source) => source.title);
}

describe("inbox selection", () => {
  test("older public and follower Sources do not hide a private one", async () => {
    const shared: Row[] = [1, 2, 3].map((updatedAt) => ({
      title: `shared ${updatedAt}`,
      status: "ingested",
      updatedAt,
      visibility: updatedAt === 2 ? "followers" : "public",
    }));
    const mine: Row = { title: "private", status: "ingested", updatedAt: 4 };
    expect(await inboxTitles([...shared, mine], 1)).toEqual(["private"]);
  });

  test("older unblocked Sources do not hide a newer blocked one", async () => {
    const ready: Row[] = [1, 2, 3, 4].map((updatedAt) => ({
      title: `ready ${updatedAt}`,
      status: "text_ready",
      updatedAt,
    }));
    const blocked: Row = {
      title: "blocked",
      status: "text_ready",
      updatedAt: 5,
      blockedReason: "ai_error",
    };
    expect(await inboxTitles([...ready, blocked], 2)).toEqual([
      "blocked",
      "ready 1",
    ]);
  });

  test("blocked first, then by status priority, then oldest first", async () => {
    const rows: Row[] = [
      { title: "review 3", status: "review_needed", updatedAt: 3 },
      { title: "extracted 4", status: "extracted", updatedAt: 4 },
      { title: "extracted 2", status: "extracted", updatedAt: 2 },
      { title: "text_ready 1", status: "text_ready", updatedAt: 1 },
      { title: "ingested 6", status: "ingested", updatedAt: 6 },
      { title: "ingested 5", status: "ingested", updatedAt: 5 },
      {
        title: "blocked review 8",
        status: "review_needed",
        updatedAt: 8,
        blockedReason: "duplicate",
      },
      {
        title: "blocked extracted 7",
        status: "extracted",
        updatedAt: 7,
        blockedReason: "needs_tagging",
      },
      {
        title: "blocked text_ready 9",
        status: "text_ready",
        updatedAt: 9,
        blockedReason: "ai_error",
      },
      { title: "extracting", status: "extracting", updatedAt: 1 },
      { title: "triaged", status: "triaged", updatedAt: 1 },
      { title: "archived", status: "archived", updatedAt: 1 },
    ];
    const expected = [
      "blocked text_ready 9",
      "blocked extracted 7",
      "blocked review 8",
      "ingested 5",
      "ingested 6",
      "text_ready 1",
      "extracted 2",
      "review 3",
      "extracted 4",
    ];
    expect(await inboxTitles(rows)).toEqual(expected);
    expect(await inboxTitles(rows, 5)).toEqual(expected.slice(0, 5));
    expect(await inboxTitles(rows, 0)).toEqual([]);
  });

  test("a limit that is not a whole number still limits the rows", async () => {
    const rows = [1, 2, 3].map(
      (updatedAt): Row => ({
        title: `ready ${updatedAt}`,
        status: "text_ready",
        updatedAt,
      }),
    );
    expect(await inboxTitles(rows, 1.5)).toEqual(["ready 1"]);
    expect(await inboxTitles(rows, Number.NaN)).toEqual([]);
  });

  test("Sources with any blocked reason are listed oldest first", async () => {
    const rows = SOURCE_BLOCKED_REASONS.map(
      (blockedReason, index): Row => ({
        title: blockedReason,
        status: "ingested",
        updatedAt: SOURCE_BLOCKED_REASONS.length - index,
        blockedReason,
      }),
    );
    expect(await inboxTitles(rows)).toEqual(
      SOURCE_BLOCKED_REASONS.toReversed(),
    );
  });
});
