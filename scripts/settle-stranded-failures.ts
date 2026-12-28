/**
 * List the open failures that a past decision about their Source stranded:
 * Extraction failures of an archived, triaged or promoted Source, and capture
 * failures of an archived one. Writes nothing without --apply.
 *
 * Usage:
 *   vpx tsx scripts/settle-stranded-failures.ts           # list
 *   vpx tsx scripts/settle-stranded-failures.ts --apply   # settle
 */
import "varlock/auto-load";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import { openFailureStatusZ } from "../convex/shared/operationRecovery";
import { getConvexClient, getDevBypassSecret } from "./lib/convexClient";

type Page = FunctionReturnType<typeof api.strandedFailures.settle>;

async function main() {
  const apply = process.argv.includes("--apply");
  const devBypassSecret = getDevBypassSecret();
  const client = getConvexClient();
  let stranded = 0;
  const leftAlone = new Map<string, number>();

  for (const status of openFailureStatusZ.options) {
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const page: Page = await client.mutation(api.strandedFailures.settle, {
        status,
        cursor,
        apply,
        devBypassSecret,
      });
      ({ isDone, continueCursor: cursor } = page);
      if (!page.failure) continue;
      const { id, kind, sourceStatus } = page.failure;
      if (page.failure.stranded) {
        stranded++;
        console.log([sourceStatus, kind, status, id].join("  "));
      } else {
        const group = `${kind} on ${sourceStatus ?? "no"} Source`;
        leftAlone.set(group, (leftAlone.get(group) ?? 0) + 1);
      }
    }
  }

  console.log(
    `${stranded} stranded failures. ${apply ? "Settled; list again to confirm." : "Nothing was written."}`,
  );
  for (const [group, count] of leftAlone)
    console.log(`Left alone: ${count} ${group}.`);
  if (stranded > 0 && !apply)
    console.log("Run again with --apply to settle them.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
