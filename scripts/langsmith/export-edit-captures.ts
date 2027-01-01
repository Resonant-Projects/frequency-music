#!/usr/bin/env -S vpx tsx
/**
 * Export unexported editCaptures into golden-dataset *candidate* files for human
 * curation, then flag them exported. Human edits of AI/agent-generated content
 * are strong training/eval signal, but still get a curation pass before joining
 * the canonical data/eval/*-golden.jsonl datasets (plan 05, task 1).
 *
 * Varlock supplies the Convex target (production by default) and the bypass
 * secret; never put the secret on the command line.
 *
 * Usage:
 *   vpx tsx scripts/langsmith/export-edit-captures.ts
 */
import "varlock/auto-load";
import { appendFile, mkdir } from "node:fs/promises";
import { api } from "../../convex/_generated/api";
import { getConvexClient } from "../lib/convexClient";

const devBypassSecret =
  process.env.CONVEX_DEV_BYPASS_SECRET ?? process.env.AUTH_BYPASS_SECRET;

// Matches the plural golden filenames used by upload-datasets.ts.
const ENTITY_FILE: Record<string, string> = {
  extraction: "data/eval/extractions-golden.candidates.jsonl",
  hypothesis: "data/eval/hypotheses-golden.candidates.jsonl",
  weeklyBrief: "data/eval/weekly-briefs-golden.candidates.jsonl",
};

async function main() {
  const client = getConvexClient();
  const rows = await client.query(api.editCaptures.listUnexported, {
    limit: 500,
    devBypassSecret,
  });

  if (!rows.length) {
    console.log("No unexported edit captures.");
    return;
  }

  await mkdir("data/eval", { recursive: true });
  const exportedIds: Array<(typeof rows)[number]["_id"]> = [];
  const perEntity: Record<string, number> = {};

  for (const row of rows) {
    const file = ENTITY_FILE[row.entityType];
    if (!file) continue;
    const line = JSON.stringify({
      inputs: {
        entityType: row.entityType,
        entityId: row.entityId,
        generated: row.generated,
      },
      outputs: { edited: row.edited },
      metadata: {
        source: "edit_capture",
        promptVersion: row.promptVersion ?? null,
        model: row.model ?? null,
        editedAt: row.editedAt,
      },
    });
    await appendFile(file, `${line}\n`);
    const marked = await client.mutation(api.editCaptures.markExported, {
      ids: [row._id],
      devBypassSecret,
    });
    if (marked.marked !== 1) {
      throw new Error(
        `Expected to mark one edit capture exported, got ${marked.marked}`,
      );
    }
    exportedIds.push(row._id);
    perEntity[row.entityType] = (perEntity[row.entityType] ?? 0) + 1;
  }

  if (exportedIds.length) {
    console.log(
      `Exported ${exportedIds.length} edit capture(s) ${JSON.stringify(perEntity)}; marked ${exportedIds.length} exported.`,
    );
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
