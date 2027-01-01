import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalQuery } from "./_generated/server";
import { fetchWithTimeout } from "./ingest";

const REASON_WINDOW_MS = 60 * 60 * 1000;
const PUSH_TIMEOUT_MS = 8_000;
const MAX_MESSAGE_CHARS = 250;

export const latestFailure = internalQuery({
  args: { since: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { since }) => {
    const attempt = await ctx.db
      .query("extractionAttempts")
      .withIndex("by_status_updated", (q) =>
        q.eq("status", "failed").gte("updatedAt", since),
      )
      .order("desc")
      .first();
    return attempt?.error ?? null;
  },
});

/** The path holds the monitor's token, so only https may carry it. */
function parsePushUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** `failed` is 0 when the batch read at least one source. */
export const report = internalAction({
  args: { failed: v.number() },
  returns: v.null(),
  handler: async (ctx, { failed }): Promise<null> => {
    const value = process.env.SOURCE_READING_PUSH_URL;
    if (!value) return null;
    const url = parsePushUrl(value);
    if (!url) {
      console.error("SOURCE_READING_PUSH_URL is not an https URL");
      return null;
    }

    let message = "Sources can be read";
    if (failed > 0) {
      const reason: string | null = await ctx.runQuery(
        internal.readingAlert.latestFailure,
        { since: Date.now() - REASON_WINDOW_MS },
      );
      message = `No source could be read (${failed} tried)`;
      if (reason) message += `: ${reason}`;
    }
    // Kuma's sample address already has status=up; a second value would hide a down.
    url.searchParams.set("status", failed > 0 ? "down" : "up");
    url.searchParams.set("msg", message.slice(0, MAX_MESSAGE_CHARS));

    try {
      const response = await fetchWithTimeout(
        url.toString(),
        { redirect: "error" },
        PUSH_TIMEOUT_MS,
      );
      if (!response.ok)
        console.error(`Source reading push got HTTP ${response.status}`);
    } catch (error) {
      // The error's message can contain the push URL.
      console.error(
        "Source reading push failed:",
        error instanceof Error ? error.name : "unknown error",
      );
    }
    return null;
  },
});
