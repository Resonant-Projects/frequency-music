import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import {
  createCaptureTranscriptsNode,
  createSummarizeNode,
} from "../src/graphs/transcript-capture/nodes";
import type { TranscriptCaptureState } from "../src/state/transcriptCaptureState";
import {
  createYouTubeTranscriber,
  type TranscriptOutcome,
} from "../src/tools/youtubeTranscript";

const ytDlp = async (args: string[]) => {
  const template = args[args.indexOf("-o") + 1]!;
  await writeFile(`${dirname(template)}/vid.webm`, Buffer.from("audio"));
  return { code: 0, output: "[download] done" };
};
const transcribe = (fetchImpl: () => Promise<Response>) =>
  createYouTubeTranscriber({
    apiKey: "k",
    ytDlp,
    fetchImpl: vi.fn(fetchImpl),
  }).transcribe("dQw4w9WgXcQ");

test.each([
  [400, "failed"],
  [401, "service_down"],
  [403, "service_down"],
  [413, "failed"],
  [429, "rate_limited"],
  [500, "service_down"],
  [503, "service_down"],
])("Groq HTTP %i means %s", async (status, kind) => {
  expect(
    await transcribe(async () => new Response("{}", { status })),
  ).toMatchObject({ kind });
});

test("an unreachable Groq is not the video's fault", async () => {
  expect(
    await transcribe(async () => {
      throw new Error("connect ECONNREFUSED");
    }),
  ).toMatchObject({ kind: "service_down" });
});

/** Runs one batch and returns the outcome recorded for each video. */
async function batch(outcomes: TranscriptOutcome[]) {
  const callTool = vi.fn(async (name: string, _args?: unknown) =>
    name === "listTranscriptBacklog"
      ? {
          rows: outcomes.map((_, i) => ({ id: `s${i}`, videoId: `v${i}` })),
          isDone: true,
        }
      : { updated: true },
  );
  const pending = [...outcomes];
  const update = await createCaptureTranscriptsNode(
    callTool,
    { configured: true, transcribe: async () => pending.shift()! },
    async () => undefined,
  )({ agentRunId: "run-t" });
  const { summary } = await createSummarizeNode(callTool)({
    agentRunId: "run-t",
    ...update,
  } as TranscriptCaptureState);
  return {
    summary,
    recorded: callTool.mock.calls
      .filter(([name]) => name === "recordTranscriptCapture")
      .map(([, args]) => (args as { outcome: string }).outcome),
  };
}
const gone = { kind: "unavailable", detail: "Private video" } as const;

test("a failing service stops the batch without counting an attempt", async () => {
  const { recorded, summary } = await batch([
    { kind: "service_down", detail: "Groq: HTTP 503" },
    gone,
  ]);
  expect(recorded).toEqual(["rate_limited"]);
  expect(summary).toContain("the transcription service failed");
});

test("an upcoming stream does not count and does not stop the batch", async () => {
  const { recorded, summary } = await batch([
    { kind: "not_yet", detail: "Not yet available" },
    { kind: "failed", detail: "Groq: HTTP 400" },
    gone,
  ]);
  expect(recorded).toEqual(["rate_limited", "attempted", "unavailable"]);
  expect(summary).toContain("1 unavailable, 1 failed, 1 not yet available");
});
