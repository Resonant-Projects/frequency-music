import { describe, expect, test, vi } from "vite-plus/test";
import { AGENT_TOOL_MANIFEST } from "../../convex/shared/agentToolManifest";
import { agentToolModelJsonSchema } from "../../convex/shared/agentToolModelSchema";
import { z } from "zod";
import { createOpenRouterAnthropicModel } from "../src/models/index.js";
import {
  agentModelSchema,
  bindAgentRunContext,
  convexTools,
} from "../src/tools/convexTools.js";

function toSnake(name: string): string {
  return name.replaceAll(
    /[A-Z]/g,
    (character) => `_${character.toLowerCase()}`,
  );
}

describe("convexTools derive from the manifest", () => {
  test("exposes exactly the langchain tools in manifest order", () => {
    const expected = AGENT_TOOL_MANIFEST.filter(
      (definition) => definition.langchain,
    ).map((definition) => toSnake(definition.name));

    expect(convexTools.map((toolDefinition) => toolDefinition.name)).toEqual(
      expected,
    );
  });

  test("represents registered Convex IDs as strings without a second conversion", () => {
    const definition = AGENT_TOOL_MANIFEST.find(
      (candidate) => candidate.name === "getExtraction",
    );
    if (!definition) throw new Error("getExtraction is missing");
    const schema = agentToolModelJsonSchema(agentModelSchema(definition));
    expect(schema.properties?.id).toEqual({ type: "string" });
    expect(schema).not.toHaveProperty("~standard");
    expect(() => agentModelSchema(definition).parse({ id: 123 })).toThrow();
  });

  test("sends Convex IDs to Anthropic as strings", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
    vi.stubEnv("ANTHROPIC_API_URL", undefined);
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("WEEKLY_BRIEF_AGENT_MODEL", undefined);
    vi.stubEnv("LANGSMITH_TRACING", "false");
    vi.stubEnv("LANGCHAIN_TRACING_V2", "false");
    const bodies: { tools: unknown[] }[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        if (request.url !== "https://api.anthropic.com/v1/messages")
          throw new Error(`Unexpected external request: ${request.url}`);
        bodies.push(await request.json());
        return Response.json({
          id: "msg_convex_tools_test",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "text", text: "Done." }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        });
      },
    );
    try {
      await createOpenRouterAnthropicModel()
        .bindTools(convexTools)
        .invoke("Read one extraction.");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.tools).toContainEqual(
      expect.objectContaining({
        name: "get_extraction",
        input_schema: expect.objectContaining({
          properties: { id: { type: "string" } },
        }),
      }),
    );
  });

  test("rejects arbitrary custom validators instead of widening their model schema", () => {
    expect(() =>
      agentToolModelJsonSchema(z.object({ value: z.custom() })),
    ).toThrow(/Only Convex ID custom schemas/);
  });

  test("keeps queue claiming worker-only", () => {
    expect(
      convexTools.some(
        (toolDefinition) => toolDefinition.name === "claim_next_pending_run",
      ),
    ).toBe(false);
  });

  test("exposes the binding source-scout read name in snake case", () => {
    expect(
      convexTools.some(
        (toolDefinition) => toolDefinition.name === "get_scout_targets",
      ),
    ).toBe(true);
  });

  test("binds research-write provenance from run context, not model args", () => {
    const definition = AGENT_TOOL_MANIFEST.find(
      (candidate) => candidate.name === "upsertCorrespondence",
    );
    if (!definition) throw new Error("upsertCorrespondence is missing");
    expect(Object.keys(definition.args.shape)).toContain("agentRunId");
    expect(Object.keys(agentModelSchema(definition).shape)).not.toContain(
      "agentRunId",
    );
    expect(() => bindAgentRunContext(definition, {}, undefined)).toThrow(
      /requires agentRunId in run context/,
    );
    expect(
      bindAgentRunContext(
        definition,
        { statement: "test", agentRunId: "model-controlled" },
        { agentRunId: "run-context", traceUrl: "https://trace.example/run" },
      ),
    ).toMatchObject({
      statement: "test",
      agentRunId: "run-context",
      traceUrl: "https://trace.example/run",
    });
  });

  test("keeps crawler capture arguments out of the model-visible schema", () => {
    const definition = AGENT_TOOL_MANIFEST.find(
      (candidate) => candidate.name === "ingestScoutedSource",
    );
    if (!definition) throw new Error("ingestScoutedSource is missing");
    expect(Object.keys(definition.args.shape)).toEqual(
      expect.arrayContaining(["rawText", "contentProvider"]),
    );
    const modelKeys = Object.keys(agentModelSchema(definition).shape);
    expect(modelKeys).not.toContain("rawText");
    expect(modelKeys).not.toContain("contentProvider");
    expect(modelKeys).toContain("url");
  });

  test("keeps source-scout write provenance out of model-controlled args", () => {
    for (const name of ["ingestScoutedSource", "proposeFeed"] as const) {
      const definition = AGENT_TOOL_MANIFEST.find(
        (candidate) => candidate.name === name,
      );
      if (!definition) throw new Error(`${name} is missing`);
      expect(Object.keys(definition.args.shape)).toContain("agentRunId");
      expect(Object.keys(agentModelSchema(definition).shape)).not.toContain(
        "agentRunId",
      );
    }
  });
});
