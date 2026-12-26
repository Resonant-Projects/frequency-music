import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { AGENT_RUN_EVENT_KINDS } from "./agentContract";
import { agentToolArgs } from "./agentToolArgs";
import { AGENT_TOOL_MANIFEST, AGENT_TOOL_NAMES } from "./agentToolManifest";

describe("agent tool manifest", () => {
  test("covers all 65 current tools with unique names and schemas", () => {
    expect(AGENT_TOOL_MANIFEST).toHaveLength(65);
    expect(new Set(AGENT_TOOL_NAMES).size).toBe(65);
    for (const entry of AGENT_TOOL_MANIFEST) {
      expect(entry.description.length).toBeGreaterThan(10);
      expect(entry.context.length).toBeGreaterThan(10);
      expect(entry.backing).toContain(":");
      expect(entry.args).toBeInstanceOf(z.ZodObject);
      expect(entry.args).toBe(agentToolArgs[entry.name]);
    }
  });

  test("agentSecret remains transport-owned", () => {
    for (const entry of AGENT_TOOL_MANIFEST) {
      expect(Object.keys(entry.args.shape)).not.toContain("agentSecret");
    }
  });

  test("only worker lifecycle and capture tools are hidden from LangChain", () => {
    expect(
      AGENT_TOOL_MANIFEST.filter((tool) => !tool.langchain).map(
        (tool) => tool.name,
      ),
    ).toEqual([
      "reportCaptureFailure",
      "getFailureInvestigation",
      "submitFailureDiagnosis",
      "getCaptureRecovery",
      "finishCaptureRecovery",
      // Bounded document text; graphs call it explicitly until a model needs it.
      "searchSourcePassages",
      // Deterministic transcript-capture plumbing, never a model's choice.
      "listTranscriptBacklog",
      "recordTranscriptCapture",
      "claimNextPendingRun",
      "claimNextMediaJob",
      "renewMediaJobLease",
      "generateAudioUploadUrl",
      "attachAudioStorage",
      "completeMediaJob",
      "failMediaJob",
      "listDocket",
      "getDocketCard",
      "proposeDecision",
      "proposeListening",
      "recordDocketDelivery",
      // Hypothesis tournament: lease, archive and draft plumbing, graph-only.
      "beginTournamentRun",
      "completeTournamentRun",
      "recordHypothesisCandidates",
      "submitTournamentDraft",
      "listTournamentSeeds",
      "hydrateClaims",
      "searchTournamentEvidence",
      "embedTournamentStatement",
      "findTournamentNeighbors",
      "finalizeTournamentRun",
      "requestTournamentRun",
      // Weekend Pick: graph-only.
      "getWeekendPickContext",
      "saveWeekendPick",
    ]);
  });

  test("media lifecycle tools are media_write and never research writes", () => {
    const media = AGENT_TOOL_MANIFEST.filter(
      (tool) => tool.kind === "media_write",
    );
    expect(media.map((tool) => tool.name)).toEqual([
      "claimNextMediaJob",
      "renewMediaJobLease",
      "generateAudioUploadUrl",
      "attachAudioStorage",
      "completeMediaJob",
      "failMediaJob",
    ]);
    for (const tool of media) {
      expect(tool.langchain).toBe(false);
      expect(tool.backing.startsWith("internal.media")).toBe(true);
    }
  });

  test("human decision mutations never enter the surface", () => {
    for (const forbidden of ["approve", "reject", "supersede"]) {
      expect(
        AGENT_TOOL_NAMES.some((name) => name.toLowerCase().includes(forbidden)),
      ).toBe(false);
    }
  });

  test("appendAgentRunEvent kinds match the shared contract", () => {
    expect(agentToolArgs.appendAgentRunEvent.shape.kind.options).toEqual([
      ...AGENT_RUN_EVENT_KINDS,
    ]);
  });
});
