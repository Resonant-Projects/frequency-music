/**
 * E2E cleanup. Deletes only the Sources a run created. Leaked Campaigns and
 * Theses are purged by convex/maintenance.ts.
 */
import { execSync } from "node:child_process";

function requireBypassSecret(): string {
  const bypass =
    process.env.AUTH_BYPASS_SECRET ?? process.env.DEV_BYPASS_SECRET;
  if (!bypass) {
    throw new Error(
      "AUTH_BYPASS_SECRET (or DEV_BYPASS_SECRET) is required for e2e cleanup — set it in web/.env.local or run via `varlock run --`",
    );
  }
  return bypass;
}

function convexRun(fn: string, args: Record<string, unknown>): string {
  try {
    return execSync(`bunx convex run ${fn} '${JSON.stringify(args)}'`, {
      encoding: "utf-8",
      timeout: 15_000,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    return "";
  }
}

function deleteSource(id: string): boolean {
  try {
    convexRun("sources:deleteById", {
      id,
      devBypassSecret: requireBypassSecret(),
    });
    return true;
  } catch {
    return false;
  }
}

/** Deletes Sources whose title or dedupe key contains `runId`. */
export async function cleanupByRunId(runId: string): Promise<number> {
  let deleted = 0;

  // Search and delete sources
  const sourcesJson = convexRun("sources:listByStatus", {
    status: "ingested",
    limit: 100,
    devBypassSecret: requireBypassSecret(),
  });
  try {
    const sources = JSON.parse(sourcesJson);
    for (const s of sources) {
      if (
        (s.title || "").includes(runId) ||
        (s.dedupeKey || "").includes(runId)
      ) {
        if (deleteSource(s._id)) deleted++;
      }
    }
  } catch {
    /* parse error — skip */
  }

  // Search other statuses too
  for (const status of ["text_ready", "extracted", "archived"] as const) {
    const json = convexRun("sources:listByStatus", {
      status,
      limit: 100,
      devBypassSecret: requireBypassSecret(),
    });
    try {
      const sources = JSON.parse(json);
      for (const s of sources) {
        if (
          (s.title || "").includes(runId) ||
          (s.dedupeKey || "").includes(runId)
        ) {
          if (deleteSource(s._id)) deleted++;
        }
      }
    } catch {
      /* parse error — skip */
    }
  }

  return deleted;
}
