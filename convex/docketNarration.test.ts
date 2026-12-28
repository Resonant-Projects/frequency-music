import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  blurb,
  completeNarration,
  flush,
  generated,
  insertDelivery,
  narrationFixture,
  state,
} from "../harness/docketNarrationFixtures";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { generateLlmText } from "./llmNode";
import { HOUSE_VOICE_KEY, readSetting, writeSetting } from "./settings";
import { DOCKET_REBUILD_MS } from "./shared/docket";
import {
  MAX_ATTEMPTS,
  mediaJobDedupeKey,
  mediaJobInputZ,
  RENDERER_VERSION_FOR_JOBS,
} from "./shared/mediaJobs";

vi.mock("./llmNode", () => ({ generateLlmText: vi.fn() }));

const FIRST_VOICE = "inworld-max";
const SECOND_VOICE = "elevenlabs-v3";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 12) });
  vi.stubEnv("DOCKET_PREPARATION_ENABLED", "true");
  vi.mocked(generateLlmText)
    .mockReset()
    .mockResolvedValue({ text: JSON.stringify(blurb) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

type Fixture = Awaited<ReturnType<typeof narrationFixture>>;
type TestConvex = Fixture["t"];

async function storedCard(t: TestConvex, cardId: Id<"docketCards">) {
  return (await t.run((ctx) => ctx.db.get(cardId)))!;
}
async function playback(t: TestConvex, cardId: Id<"docketCards">) {
  const { contentHash } = await storedCard(t, cardId);
  return await t.query(internal.docket.playbackForCard, {
    cardId,
    contentHash,
  });
}
async function mediaJobs(t: TestConvex) {
  return await t.run((ctx) => ctx.db.query("mediaJobs").collect());
}
async function admittedVersion(t: TestConvex, cardId: Id<"docketCards">) {
  return await t.run((ctx) => readSetting(ctx, `docketNarration:${cardId}`));
}
async function selectVoice(t: TestConvex, voiceId: string) {
  await t.run((ctx) => writeSetting(ctx, HOUSE_VOICE_KEY, voiceId));
}
/** Outlasts the rebuild interval, so one rebuild can run while deferred. */
async function defer(t: TestConvex, cardId: Id<"docketCards">) {
  const deferredUntil = Date.now() + 2 * DOCKET_REBUILD_MS;
  await t.run((ctx) => ctx.db.patch(cardId, { deferredUntil }));
  return deferredUntil;
}
/** Runs the first preparation allowed at or after `earliest`. */
async function rebuild(t: TestConvex, earliest = 0) {
  const nextAllowed = (await state(t)).completedAt + DOCKET_REBUILD_MS;
  vi.setSystemTime(Math.max(earliest, nextAllowed));
  expect(await t.mutation(internal.docket.prepare, {})).toBe(true);
  await flush(t);
}
/** Selects a voice and lets preparation queue its narration. */
async function admitSecondVoice(t: TestConvex, cardId: Id<"docketCards">) {
  await selectVoice(t, SECOND_VOICE);
  await rebuild(t);
  const jobs = await mediaJobs(t);
  expect(jobs).toHaveLength(2);
  const job = jobs[1]!;
  expect(job.input).toMatchObject({ voiceId: SECOND_VOICE });
  return { job, deliveryId: await insertDelivery(t, cardId, job._id) };
}
async function expectUnchangedByRebuild(
  t: TestConvex,
  cardId: Id<"docketCards">,
) {
  const [card, jobs] = [await storedCard(t, cardId), await mediaJobs(t)];
  await rebuild(t);
  expect(await storedCard(t, cardId)).toEqual(card);
  expect(await mediaJobs(t)).toEqual(jobs);
  expect(generateLlmText).toHaveBeenCalledTimes(1);
  expect(
    await t.run((ctx) => ctx.db.query("listeningSessions").collect()),
  ).toHaveLength(0);
}

// The hash of this input is the job key: any difference pays for a second
// recording of every admitted card.
test("admission keeps the exact narration input and job key", async () => {
  const { card, job } = await narrationFixture();
  const input = mediaJobInputZ.parse({
    kind: "narrate",
    script: {
      paragraphs: [generated],
      chapters: [{ title: "Docket card", startParagraph: 0 }],
    },
    voiceId: FIRST_VOICE,
    promptVersion: `docket.v1:${card.contentHash}`,
    target: "spoken",
    title: "Review experiment",
    access: "private",
    refs: { docketCardId: card._id },
    assembleOnDone: false,
    rendererVersion: RENDERER_VERSION_FOR_JOBS,
  });
  expect(job.input).toStrictEqual(input);
  expect(job.dedupeKey).toBe(mediaJobDedupeKey(input));
});

test("a recording finished during deferral becomes playable after it expires", async () => {
  const { t, card, job, deliveryId } = await narrationFixture();
  const deferredUntil = await defer(t, card._id);
  await completeNarration(t, job, deliveryId);
  expect((await mediaJobs(t))[0]).toMatchObject({
    _id: job._id,
    status: "done",
  });
  expect(await t.run((ctx) => ctx.db.get(deliveryId))).toMatchObject({
    status: "ready",
  });
  await rebuild(t);
  expect(Date.now()).toBeLessThan(deferredUntil);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBeUndefined();
  expect(await playback(t, card._id)).toBeNull();

  await rebuild(t, deferredUntil);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBe(deliveryId);
  expect(await playback(t, card._id)).toEqual(expect.any(String));
  expect(await mediaJobs(t)).toHaveLength(1);
  await expectUnchangedByRebuild(t, card._id);
});

test("a new voice finished during deferral replaces the earlier recording", async () => {
  const { t, card, job, deliveryId } = await narrationFixture();
  await completeNarration(t, job, deliveryId);
  expect(await playback(t, card._id)).toEqual(expect.any(String));
  const second = await admitSecondVoice(t, card._id);
  const deferredUntil = await defer(t, card._id);
  await completeNarration(t, second.job, second.deliveryId);

  vi.setSystemTime(deferredUntil);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBe(deliveryId);
  expect(await playback(t, card._id)).toBeNull();

  await rebuild(t, deferredUntil);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBe(
    second.deliveryId,
  );
  expect(await playback(t, card._id)).toEqual(expect.any(String));
  expect(await mediaJobs(t)).toHaveLength(2);
  await expectUnchangedByRebuild(t, card._id);
});

test("returning to an earlier voice reuses the recording finished during deferral", async () => {
  const { t, card, job, deliveryId } = await narrationFixture();
  const second = await admitSecondVoice(t, card._id);
  const deferredUntil = await defer(t, card._id);
  await completeNarration(t, job, deliveryId);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBeUndefined();
  await selectVoice(t, FIRST_VOICE);
  expect(await admittedVersion(t, card._id)).toBe(
    JSON.stringify([card.contentHash, SECOND_VOICE]),
  );

  await rebuild(t, deferredUntil);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBe(deliveryId);
  expect(await admittedVersion(t, card._id)).toBe(
    JSON.stringify([card.contentHash, FIRST_VOICE]),
  );
  expect(await playback(t, card._id)).toEqual(expect.any(String));

  await completeNarration(t, second.job, second.deliveryId);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBe(deliveryId);
  expect(await mediaJobs(t)).toHaveLength(2);
  await expectUnchangedByRebuild(t, card._id);
});

test("returning to a voice still being narrated waits for its completion", async () => {
  const { t, card, job, deliveryId } = await narrationFixture();
  await admitSecondVoice(t, card._id);
  await selectVoice(t, FIRST_VOICE);
  await rebuild(t);
  expect((await storedCard(t, card._id)).blurbArtifactId).toBeUndefined();
  expect(await mediaJobs(t)).toHaveLength(2);
  await completeNarration(t, job, deliveryId);
  expect(await playback(t, card._id)).toEqual(expect.any(String));
});

type Finished = Fixture & { masterId: Id<"audioArtifacts"> };
const blindGroup = (artifactId: Id<"audioArtifacts">) => ({
  purpose: "voiceShootout" as const,
  members: [{ memberId: "A", artifactId, label: "Take A" }],
  requiredRatings: ["overall"],
  createdAt: 1,
});
async function rewriteInput(
  ctx: MutationCtx,
  job: Doc<"mediaJobs">,
  change: { title?: string; rendererVersion?: string },
) {
  const input = mediaJobInputZ.parse({ ...job.input, ...change });
  await ctx.db.patch(job._id, { input });
  return input;
}

test.each<{
  reason: string;
  change: (ctx: MutationCtx, finished: Finished) => Promise<unknown>;
  jobs: number;
}>([
  {
    reason: "text that changed",
    change: (ctx, { draftId }) =>
      ctx.db.patch(draftId, { summary: "Updated after completion" }),
    jobs: 2,
  },
  {
    reason: "a voice that changed",
    change: (ctx) => writeSetting(ctx, HOUSE_VOICE_KEY, SECOND_VOICE),
    jobs: 2,
  },
  {
    reason: "a resolved target",
    change: (ctx, { draftId }) => ctx.db.patch(draftId, { status: "rejected" }),
    jobs: 1,
  },
  {
    reason: "a member of an unrevealed blind group",
    change: (ctx, { deliveryId }) =>
      ctx.db.insert("blindGroups", blindGroup(deliveryId)),
    jobs: 1,
  },
  {
    reason: "a delivery that carries a blind group",
    change: async (ctx, { deliveryId }) =>
      ctx.db.patch(deliveryId, {
        blindGroupId: await ctx.db.insert(
          "blindGroups",
          blindGroup(deliveryId),
        ),
      }),
    jobs: 1,
  },
  {
    reason: "a pending delivery",
    change: (ctx, { deliveryId }) =>
      ctx.db.patch(deliveryId, { status: "pending" }),
    jobs: 1,
  },
  {
    reason: "a public delivery",
    change: (ctx, { deliveryId }) =>
      ctx.db.patch(deliveryId, { access: "feed" }),
    jobs: 1,
  },
  {
    reason: "another card's delivery",
    change: (ctx, { deliveryId, job }) =>
      ctx.db.patch(deliveryId, {
        refs: { docketCardId: "another card", mediaJobId: job._id },
      }),
    jobs: 1,
  },
  {
    reason: "a delivery without its job",
    change: (ctx, { deliveryId, card }) =>
      ctx.db.patch(deliveryId, { refs: { docketCardId: card._id } }),
    jobs: 1,
  },
  {
    reason: "a result that names only the master",
    change: (ctx, { job, masterId }) =>
      ctx.db.patch(job._id, { resultArtifactIds: [masterId] }),
    jobs: 1,
  },
  {
    reason: "a different input under the same key",
    change: (ctx, { job }) => rewriteInput(ctx, job, { title: "Other title" }),
    jobs: 1,
  },
  {
    reason: "an earlier renderer's recording",
    change: async (ctx, { job }) => {
      const input = await rewriteInput(ctx, job, { rendererVersion: "0.0.1" });
      await ctx.db.patch(job._id, { dedupeKey: mediaJobDedupeKey(input) });
    },
    jobs: 1,
  },
])(
  "preparation after deferral withholds $reason",
  async ({ change, jobs: expectedJobs }) => {
    const warn = vi.spyOn(console, "warn");
    const fixture = await narrationFixture();
    const { t, card, job, deliveryId } = fixture;
    const deferredUntil = await defer(t, card._id);
    const masterId = await completeNarration(t, job, deliveryId);
    await t.run((ctx) => change(ctx, { ...fixture, masterId }));

    await rebuild(t, deferredUntil);
    expect((await storedCard(t, card._id)).blurbArtifactId).toBeUndefined();
    expect(await playback(t, card._id)).toBeNull();
    expect(await mediaJobs(t)).toHaveLength(expectedJobs);
    expect(warn).not.toHaveBeenCalled();
  },
);

test.each(["queued", "parked"] as const)(
  "preparation neither attaches nor replaces a %s job",
  async (status) => {
    const { t, card, job } = await narrationFixture();
    if (status === "parked")
      await t.run((ctx) =>
        ctx.db.patch(job._id, { status, attempts: MAX_ATTEMPTS }),
      );
    const deferredUntil = await defer(t, card._id);
    const admitted = await admittedVersion(t, card._id);
    await rebuild(t, deferredUntil);
    expect((await storedCard(t, card._id)).blurbArtifactId).toBeUndefined();
    expect(await admittedVersion(t, card._id)).toBe(admitted);
    expect(await mediaJobs(t)).toEqual([
      expect.objectContaining({ _id: job._id, status }),
    ]);
    expect(generateLlmText).toHaveBeenCalledTimes(1);
  },
);
