import { convexTest } from "convex-test";
import { vi } from "vite-plus/test";
import { internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { attachDocketNarration, DOCKET_REBUILD_KEY } from "../convex/docket";
import schema from "../convex/schema";
import { HOUSE_VOICE_KEY, readSetting, writeSetting } from "../convex/settings";
import { modules } from "./modules";

export const generated =
  "This draft asks whether a focused listening experiment can clarify the proposed musical relationship. Review the source context and the proposal before deciding what should happen next. A human review can reject the draft, replace it with another draft, or defer it for later attention. No decision has been made yet, and the next step remains yours to choose after reading the available evidence.";
export const blurb = { blurbMd: generated, spokenBlurb: generated };

type TestConvex = ReturnType<typeof convexTest>;

export async function setup() {
  const t = convexTest(schema, modules);
  const draftId = await t.run(async (ctx) => {
    const agentRunId = await ctx.db.insert("agentRuns", {
      graphName: "test",
      status: "needs_review",
      input: null,
      createdAt: 1,
      updatedAt: 1,
    });
    return ctx.db.insert("agentReviewDrafts", {
      agentRunId,
      graphName: "test",
      kind: "hypothesis_draft",
      title: "Review experiment",
      summary: "Usable source text",
      candidateIds: [],
      status: "pending_review",
      createdBy: "agent",
      createdAt: 1,
      updatedAt: 1,
    });
  });
  return { t, draftId };
}

export async function state(t: TestConvex) {
  return JSON.parse(
    (await t.run((ctx) => readSetting(ctx, DOCKET_REBUILD_KEY)))!,
  );
}

export async function flush(t: TestConvex) {
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
}

export async function insertDelivery(
  t: TestConvex,
  cardId: Id<"docketCards">,
  jobId: Id<"mediaJobs">,
) {
  return await t.run((ctx) =>
    ctx.db.insert("audioArtifacts", {
      kind: "narration",
      role: "delivery",
      status: "ready",
      metadataStripped: true,
      encoding: { codec: "mp3", sampleRate: 48000, channels: 2 },
      normalization: "applied",
      access: "private",
      title: "Docket narration",
      refs: { docketCardId: cardId, mediaJobId: jobId },
      contentHash: "audio",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
}

export async function narrationFixture() {
  const { t, draftId } = await setup();
  await t.run((ctx) => writeSetting(ctx, HOUSE_VOICE_KEY, "inworld-max"));
  const [card] = await t.mutation(internal.docket.list, {});
  await flush(t);
  const job = (await t.run((ctx) => ctx.db.query("mediaJobs").collect()))[0]!;
  const deliveryId = await insertDelivery(t, card!._id, job._id);
  const attach = () =>
    t.run(async (ctx) => {
      const delivery = (await ctx.db.get(deliveryId))!;
      await attachDocketNarration(ctx, job, delivery);
    });
  return { t, card: card!, job, deliveryId, attach, draftId };
}

/** Claims the job, stores its audio and finishes it through the real mutation. */
export async function completeNarration(
  t: TestConvex,
  job: Doc<"mediaJobs">,
  deliveryId: Id<"audioArtifacts">,
) {
  const claim = await t.mutation(internal.mediaJobs.claimNext, {
    workerId: "mock-worker",
    kinds: ["narrate"],
  });
  if (claim?.jobId !== job._id)
    throw new Error("The next queued job is not the one to complete");
  const masterId = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["mock audio"]));
    const delivery = (await ctx.db.get(deliveryId))!;
    const { _id, _creationTime, ...fields } = delivery;
    const id = await ctx.db.insert("audioArtifacts", {
      ...fields,
      role: "masterNormalized",
      status: "pending",
      storageId,
      encoding: { codec: "wav", sampleRate: 48000, channels: 1 },
    });
    await ctx.db.patch(deliveryId, {
      status: "pending",
      masterArtifactId: id,
      storageId,
    });
    return id;
  });
  const measurements = {
    durationSecs: 25,
    loudnessLufs: -16,
    truePeakDbtp: -1.5,
  };
  await t.mutation(internal.mediaJobs.complete, {
    jobId: job._id,
    leaseToken: claim.leaseToken,
    result: {
      kind: "narrate",
      artifacts: [
        { ...measurements, artifactId: masterId, mimeType: "audio/wav" },
        { ...measurements, artifactId: deliveryId, mimeType: "audio/mpeg" },
      ],
      chapters: [{ title: "Docket card", startSecs: 0 }],
    },
  });
  return masterId;
}
