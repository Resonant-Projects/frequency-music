import { describe, expect, test, vi } from "vite-plus/test";
import { graph as correspondenceMinerGraph } from "../src/graphs/correspondence-miner";
import { graph as evidenceHunterGraph } from "../src/graphs/evidence-hunter";
import { graph as hypothesisDrafterGraph } from "../src/graphs/hypothesis-drafter";
import { graph as researchPipelineGraph } from "../src/graphs/research-pipeline";
import { graph as sourceScoutGraph } from "../src/graphs/source-scout";

describe("production graph compilation", () => {
  test("imports every registered LangGraph without state-channel collisions", () => {
    expect(correspondenceMinerGraph).toBeDefined();
    expect(evidenceHunterGraph).toBeDefined();
    expect(hypothesisDrafterGraph).toBeDefined();
    expect(researchPipelineGraph).toBeDefined();
    expect(sourceScoutGraph).toBeDefined();
  });

  test("runs the weekly-brief graph with schema-bound Anthropic calls", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
    vi.stubEnv("ANTHROPIC_API_URL", undefined);
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("WEEKLY_BRIEF_AGENT_MODEL", undefined);
    vi.stubEnv("LANGSMITH_TRACING", "false");
    vi.stubEnv("LANGCHAIN_TRACING_V2", "false");
    const candidates = [1, 2, 3, 4].map((n) => ({
      recipeId: `recipe-${n}`,
      title: `Recipe ${n}`,
      question: `Question ${n}?`,
      hypothesis: `Hypothesis ${n}`,
      detailMd: `Detail ${n}`,
      status: "draft",
      starterKitReady: true,
    }));
    const pick = {
      recipeId: "recipe-2",
      minutes: 10,
      changeMd: "Version B detunes the fifth by 14 cents.",
      listenForMd: "Does version B sound rougher?",
      reasons: [
        {
          claimId: "claim-1",
          textMd: "It predicts beating.",
          stance: "supports",
        },
      ],
      others: [],
    };
    const answers: unknown[] = [{ recipeIds: ["recipe-2"] }, pick];
    const outputProperties: string[][] = [];
    const callTool = vi.fn(async (name: string) => {
      if (name === "getWeekendPickContext")
        return {
          brief: { briefId: "brief-1", weekOf: "2026-12-21", hasPick: false },
          history: [],
          candidates,
        };
      if (name === "searchClaimsSemantic")
        return [
          {
            claimId: "claim-1",
            score: 0.8,
            text: "Mistuned fifths beat.",
            sourceId: "source-1",
            sourceTitle: "Source",
            domains: ["psychoacoustics"],
          },
        ];
      return { pickId: "pick-1", created: true };
    });
    const fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url !== "https://api.anthropic.com/v1/messages") {
          throw new Error(`Unexpected external request: ${url}`);
        }
        const request =
          input instanceof Request ? input : new Request(input, init);
        const body = await request.clone().json();
        const { format } = body.output_config;
        expect(format.type).toBe("json_schema");
        outputProperties.push(Object.keys(format.schema.properties));
        return Response.json({
          id: "msg_dependency_upgrade_test",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "text", text: JSON.stringify(answers.shift()) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        });
      },
    );
    vi.stubGlobal("fetch", fetch);
    try {
      const { buildWeekendPickGraph } = await import(
        "../src/graphs/weekend-pick"
      );
      expect(fetch).not.toHaveBeenCalled();
      await buildWeekendPickGraph({ callTool }).invoke({ agentRunId: "run-1" });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(outputProperties).toEqual([["recipeIds"], Object.keys(pick)]);
      expect(callTool).toHaveBeenCalledWith("saveWeekendPick", {
        agentRunId: "run-1",
        pick,
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
