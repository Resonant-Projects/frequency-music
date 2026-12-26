import { expect, test } from "vite-plus/test";
import { renderSignerCard } from "./decisionSignerDelivery";
import {
  SIGNER_ACTION_LABELS,
  signerPayloadSummary,
} from "./decisionSignerDisplay";

const proposal = (transcript: string) => ({
  channel: "discord",
  conversationId: "1",
  messageRef: "1",
  transcript,
});
const listening = (transcript: string) =>
  signerPayloadSummary(
    {
      action: "createListeningSession",
      payload: {
        conditions: { listeningMethod: "car", timeOfDay: "morning" },
        ratings: {},
      },
      proposal: proposal(transcript),
    },
    {},
  );
const render = (payloadSummary: string) =>
  renderSignerCard("discord", {
    intentId: "intent",
    code: "D-17",
    actionLabel: SIGNER_ACTION_LABELS.createListeningSession,
    targetTitle: "Composition",
    note: "",
    payloadSummary,
    payloadDigest: "0123abcd".repeat(8),
  });

test("a listening card shows the words that will be stored", () => {
  const summary = listening("The low fifth felt warm.");
  expect(summary).toContain("goosebumps: Not given");
  expect(summary).toContain("Transcript: The low fifth felt warm.");
  expect(JSON.stringify(render(summary))).toContain("The low fifth felt warm.");
});

test("a transcript that does not fit gets no card instead of a cut one", () => {
  expect(() => render(listening("word ".repeat(200)))).not.toThrow();
  expect(() => render(listening("word ".repeat(400)))).toThrow();
});

test("other actions do not repeat the proposal text", () => {
  expect(
    signerPayloadSummary(
      {
        action: "reject",
        payload: { note: "Unsupported premise" },
        proposal: proposal("Reject unsupported premise"),
      },
      {},
    ),
  ).toBe("No additional payload.");
});
