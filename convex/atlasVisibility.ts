import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

// Deliberate collaborator-circle decision: authenticated means authorized for
// the private workbench; unauthenticated callers degrade to the public scope
// (the zodiac graph is browsable logged-out). Revisit if the circle grows.
export async function resolveWorkbenchScope(
  ctx: Pick<QueryCtx, "auth">,
): Promise<"workbench" | "public"> {
  const identity = await ctx.auth.getUserIdentity();
  return identity ? "workbench" : "public";
}

export function canReadAtlasRecord(
  scope: "workbench" | "public",
  record: Pick<Doc<"sources">, "visibility">,
) {
  return scope === "workbench" || record.visibility === "public";
}
