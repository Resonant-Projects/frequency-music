// The one place that decides a Source's stored text: which field it keeps,
// the SHA-256 of the effective body and whether passages need reindexing.
// Callers keep their own auth, ownership, freshness and settlement checks.
import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { schedulePassageIndex } from "./passages";
import { advanceSourceVersion } from "./shared/sourceRecovery";

type TextFields = Pick<Doc<"sources">, "rawText" | "transcript">;

/**
 * Text a write supplies. Missing, empty and whitespace-only fields never
 * erase stored text. `exclusive` makes the supplied field the whole body by
 * dropping the other stored field. Only an authorized correction may pass
 * `clearText`, which removes all stored text and accepts no replacement.
 */
export type SourceTextWrite = Partial<TextFields> & {
  exclusive?: true;
  clearText?: true;
};

export type SourceTextPlan = {
  /** The text fields and hash to persist, with removals as undefined. */
  fields: Partial<TextFields> & { rawTextSha256?: string };
  /** The effective body or its stored hash changed, so passages reindex. */
  changed: boolean;
  hasText: boolean;
  /** The supplied text is the effective body, not shadowed by stored rawText. */
  suppliesBody: boolean;
};

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Extraction and passages read this body: rawText first, then transcript. */
export const effectiveText = (source: TextFields): string =>
  source.rawText || source.transcript || "";

const nonblank = (text: string | undefined): string | undefined =>
  text?.trim() ? text : undefined;

/** Whether a write supplies any text that could become the body. */
export const suppliesText = (write: SourceTextWrite): boolean =>
  Boolean(nonblank(write.rawText) ?? nonblank(write.transcript));

/** Decide the stored text for a new row (`stored` undefined) or an update. */
export async function planSourceText(
  stored: (TextFields & { rawTextSha256?: string }) | undefined,
  write: SourceTextWrite,
): Promise<SourceTextPlan> {
  const rawText = nonblank(write.rawText);
  const transcript = nonblank(write.transcript);
  if (write.clearText) {
    if (rawText || transcript)
      throw new ConvexError({
        code: "INVALID_ARGUMENT",
        message: "Clearing Source text cannot also replace it.",
      });
    const fields = {
      rawText: undefined,
      transcript: undefined,
      rawTextSha256: undefined,
    };
    const had = Boolean(
      stored && (effectiveText(stored) || stored.rawTextSha256),
    );
    return { fields, changed: had, hasText: false, suppliesBody: false };
  }
  if (!rawText && !transcript)
    return {
      fields: stored ? {} : { rawText: undefined, transcript: undefined },
      changed: false,
      hasText: Boolean(stored && effectiveText(stored)),
      suppliesBody: false,
    };
  const fields: SourceTextPlan["fields"] = stored
    ? {}
    : { rawText, transcript };
  if (rawText) fields.rawText = rawText;
  if (transcript) fields.transcript = transcript;
  if (write.exclusive && stored) {
    if (!rawText) fields.rawText = undefined;
    if (!transcript) fields.transcript = undefined;
  }
  // Stored whitespace would still shadow a new transcript at extraction.
  if (!rawText && stored?.rawText !== undefined && !nonblank(stored.rawText))
    fields.rawText = undefined;
  const merged = { ...stored, ...fields };
  // A transcript under a retained article is saved, but the body, its hash
  // and its passages stay the article's.
  if (!rawText && merged.rawText)
    return { fields, changed: false, hasText: true, suppliesBody: false };
  const body = effectiveText(merged);
  fields.rawTextSha256 = await sha256Hex(body);
  return {
    fields,
    changed:
      fields.rawTextSha256 !== stored?.rawTextSha256 ||
      body !== effectiveText(stored ?? {}),
    hasText: true,
    suppliesBody: true,
  };
}

/**
 * Patch a Source's text and the caller's other fields in one write, advance
 * its version monotonically and schedule passage indexing when the body
 * changed or was cleared.
 */
export async function patchSourceText(
  ctx: MutationCtx,
  source: Doc<"sources">,
  write: SourceTextWrite,
  other:
    | Partial<Doc<"sources">>
    | ((plan: SourceTextPlan) => Partial<Doc<"sources">>) = {},
  now = Date.now(),
): Promise<SourceTextPlan> {
  const plan = await planSourceText(source, write);
  const extra = typeof other === "function" ? other(plan) : other;
  await ctx.db.patch("sources", source._id, {
    ...extra,
    ...plan.fields,
    updatedAt: advanceSourceVersion(source.updatedAt, now),
  });
  if (plan.changed) await schedulePassageIndex(ctx, source._id);
  return plan;
}

/** Insert a Source with its normalized text and schedule indexing for a body. */
export async function insertSourceWithText(
  ctx: MutationCtx,
  row: Omit<Doc<"sources">, "_id" | "_creationTime" | "status"> & {
    status?: Doc<"sources">["status"];
  },
): Promise<{ id: Id<"sources">; plan: SourceTextPlan }> {
  const plan = await planSourceText(undefined, row);
  const id = await ctx.db.insert("sources", {
    ...row,
    ...plan.fields,
    status: row.status ?? (plan.hasText ? "text_ready" : "ingested"),
  });
  if (plan.hasText) await schedulePassageIndex(ctx, id);
  return { id, plan };
}
