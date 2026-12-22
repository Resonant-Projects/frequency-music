/**
 * List all extraction IDs and their sourceIds with quality metrics.
 * Outputs compact JSON to avoid truncation.
 */
import "varlock/auto-load";
import { api } from "../convex/_generated/api";
import { getConvexClient } from "./lib/convexClient";

const client = getConvexClient();

interface ExtractionRow {
  _id: string;
  sourceId: string;
  claims?: unknown[];
  topics?: string[];
  compositionParameters?: unknown[];
  model?: string;
}

async function main() {
  // One read of the 200 most recent extractions, not the whole table.
  const all: ExtractionRow[] = [];
  const batch = (await client.query(api.extractions.listRecent, {
    limit: 200,
  })) as ExtractionRow[];
  all.push(...batch);

  const summary = all.map((e: ExtractionRow) => ({
    id: e._id,
    sourceId: e.sourceId,
    claims: e.claims?.length ?? 0,
    topics: e.topics?.length ?? 0,
    params: e.compositionParameters?.length ?? 0,
    model: e.model,
  }));

  const zeroClaims = summary.filter((s) => s.claims === 0).length;
  const zeroParams = summary.filter((s) => s.params === 0).length;

  console.error(`Total: ${summary.length}`);
  console.error(`Zero claims: ${zeroClaims}`);
  console.error(`Zero params: ${zeroParams}`);

  const fs = await import("node:fs");
  fs.writeFileSync("/tmp/ext-summary.json", JSON.stringify(summary, null, 2));
  console.error("Written to /tmp/ext-summary.json");
}

main().catch(console.error);
