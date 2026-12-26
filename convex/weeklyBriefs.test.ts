import { getFunctionName } from "convex/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import type { Doc } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  type BriefEditableContent,
  briefContentChanged,
  computeBriefEditCapture,
  generate,
  generateBriefCore,
  generateInternal,
  mergeBriefContent,
  parseBriefResponse,
  renderLoopReportForPrompt,
  selectBriefContent,
  selectRecentBriefInputs,
} from "./weeklyBriefs";

describe("weekly brief response parsing", () => {
  test("extracts todo items and prompt variants while stripping the JSON block", () => {
    const response = `# Week of March 26

Research summary.

\`\`\`json
{
  "todo": ["Try branch A", "Print comparison bounce"],
  "studioPrompts": {
    "tenMinuteMd": "Ten minute prompt",
    "thirtyMinuteMd": "Thirty minute prompt",
    "ninetyMinuteMd": "Ninety minute prompt"
  }
}
\`\`\``;

    const parsed = parseBriefResponse(response);

    expect(parsed.todo).toEqual(["Try branch A", "Print comparison bounce"]);
    expect(parsed.studioPrompts.tenMinuteMd).toBe("Ten minute prompt");
    expect(parsed.studioPrompts.thirtyMinuteMd).toBe("Thirty minute prompt");
    expect(parsed.studioPrompts.ninetyMinuteMd).toBe("Ninety minute prompt");
    expect(parsed.cleanBodyMd).toBe("# Week of March 26\n\nResearch summary.");
  });

  test("keeps list examples in the Turn and reads only its top-level footer", () => {
    const body = [
      "- Example:",
      "  ```json",
      '  {"todo":["example"]}',
      "  ```",
    ].join("\n");
    const defaults = parseBriefResponse("Plain Turn");
    expect(parseBriefResponse(body)).toEqual({
      ...defaults,
      cleanBodyMd: body,
    });
    const footer = [
      "```json",
      '{"todo":["real"],"studioPrompts":{"tenMinuteMd":"practice"}}',
      "```",
    ].join("\n");
    for (const prose of [
      body,
      "```example```",
      "- ```text\r\n  example\r\n  ```",
    ]) {
      const parsed = parseBriefResponse(prose + "\n\n" + footer);
      expect(parsed.cleanBodyMd).toBe(prose);
      expect(parsed.todo).toEqual(["real"]);
      expect(parsed.studioPrompts.tenMinuteMd).toBe("practice");
    }
  });

  test("filters hypotheses, recipes, and source ids to the recency window", () => {
    const recentSourceId = "source-recent" as Doc<"sources">["_id"];
    const oldSourceId = "source-old" as Doc<"sources">["_id"];
    const recentHypothesisId = "hyp-recent" as Doc<"hypotheses">["_id"];
    const oldHypothesisId = "hyp-old" as Doc<"hypotheses">["_id"];

    const result = selectRecentBriefInputs({
      cutoff: 100,
      hypotheses: [
        {
          _id: oldHypothesisId,
          sourceIds: [oldSourceId],
          createdAt: 50,
        } as Doc<"hypotheses">,
        {
          _id: recentHypothesisId,
          sourceIds: [recentSourceId],
          createdAt: 150,
        } as Doc<"hypotheses">,
      ],
      recipes: [
        {
          _id: "recipe-old",
          createdAt: 75,
        } as Doc<"recipes">,
        {
          _id: "recipe-recent",
          createdAt: 125,
        } as Doc<"recipes">,
      ],
    });

    expect(result.recentHypotheses.map((hypothesis) => hypothesis._id)).toEqual(
      [recentHypothesisId],
    );
    expect(result.recentRecipes.map((recipe) => recipe._id)).toEqual([
      "recipe-recent",
    ]);
    expect(result.sourceIds).toEqual([recentSourceId]);
  });

  test("fails brief generation when the scoped hypotheses are all stale", async () => {
    const now = Date.now();
    const oldCreatedAt = now - 14 * 24 * 60 * 60 * 1000;

    // generateBriefCore runs in an action context (no ctx.db); it reads all
    // DB-derived context via ctx.runQuery(loadBriefContext). Fake that boundary
    // with a stale-only context and assert the recency gate throws before any
    // AI call. (Previously this test passed a bare { db } — the buggy interface.)
    const ctx = {
      runQuery: async () => ({
        recommendationContext: {
          campaign: null,
          theses: [],
          hypotheses: [
            {
              _id: "hyp-old",
              sourceIds: [],
              createdAt: oldCreatedAt,
            } as unknown as Doc<"hypotheses">,
          ],
          recipes: [],
          actions: [],
          failureArchive: [],
        },
        extraActiveTheses: [],
        editorialSignals: { highYieldClusters: [], lowYieldClusters: [] },
      }),
      runAction: async () => ({ text: "" }),
    } as unknown as Partial<ActionCtx>;

    await expect(
      generateBriefCore(ctx as unknown as ActionCtx, {
        daysBack: 7,
      }),
    ).rejects.toThrow(
      "No recent hypotheses or recipes found. Generate some first.",
    );
  });

  test("threads the exact loop report through the prompt and persisted row", async () => {
    const loopReport = {
      correspondences: {
        newConjectures: 2,
        gainedEvidence: 3,
        contradicted: 1,
        autoRetired: 0,
        countsCapped: true,
        topMovers: [
          {
            correspondenceId:
              "correspondence-1" as Doc<"correspondences">["_id"],
            statement: "Fixture mover",
            status: "evidenced",
            evidenceDelta: 3,
          },
        ],
      },
      reviewQueue: {
        pendingDrafts: 3,
        cap: 3,
        agentBlocked: true,
        oldestPendingDays: 5,
      },
      experimentDebt: [],
      proposedFeeds: [],
    };
    let actionArgs: Record<string, unknown> | undefined;
    let mutationArgs: Record<string, unknown> | undefined;
    const scheduled: unknown[] = [];
    const ctx = {
      scheduler: {
        runAfter: async (delay: number, _ref: unknown, args: unknown) => {
          scheduled.push([delay, args]);
        },
      },
      runQuery: async () => ({
        recommendationContext: {
          campaign: null,
          theses: [],
          hypotheses: [
            {
              _id: "hypothesis-1",
              title: "Recent hypothesis",
              question: "Can the prompt carry fixed inputs?",
              hypothesis: "It can",
              whyThisMatters: "Honest synthesis",
              sourceIds: [],
              createdAt: Date.now(),
            } as unknown as Doc<"hypotheses">,
          ],
          recipes: [],
          actions: [],
          failureArchive: [],
        },
        extraActiveTheses: [],
        editorialSignals: { highYieldClusters: [], lowYieldClusters: [] },
        loopReport,
      }),
      runAction: async (_reference: unknown, args: Record<string, unknown>) => {
        actionArgs = args;
        return { text: "# Fixture brief" };
      },
      runMutation: async (
        _reference: unknown,
        args: Record<string, unknown>,
      ) => {
        mutationArgs = args;
        return "brief-1";
      },
    } as unknown as Partial<ActionCtx>;

    await generateBriefCore(ctx as unknown as ActionCtx, {});

    expect(actionArgs?.system).toContain("OPENING must explicitly say");
    expect(actionArgs?.prompt).toContain(renderLoopReportForPrompt(loopReport));
    expect(actionArgs?.prompt).toContain(
      "correspondence movement counts are capped lower bounds",
    );
    expect(actionArgs?.promptVersion).toBe("v2.loop-report");
    expect(mutationArgs?.loopReport).toEqual(loopReport);
    // Weekly Turns remain text-only, even after successful generation.
    expect(scheduled).toEqual([]);
  });

  test("generates a text brief without depending on the narration scheduler", async () => {
    const warnings: unknown[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const ctx = {
        scheduler: {
          runAfter: async () => {
            throw new Error("scheduler down");
          },
        },
        runQuery: async () => ({
          recommendationContext: {
            campaign: null,
            theses: [],
            hypotheses: [
              {
                _id: "hypothesis-1",
                title: "Recent hypothesis",
                question: "q",
                hypothesis: "h",
                whyThisMatters: "w",
                sourceIds: [],
                createdAt: Date.now(),
              } as unknown as Doc<"hypotheses">,
            ],
            recipes: [],
            actions: [],
            failureArchive: [],
          },
          extraActiveTheses: [],
          editorialSignals: { highYieldClusters: [], lowYieldClusters: [] },
          loopReport: {
            correspondences: {
              newConjectures: 0,
              gainedEvidence: 0,
              contradicted: 0,
              autoRetired: 0,
              countsCapped: false,
              topMovers: [],
            },
            reviewQueue: {
              pendingDrafts: 0,
              cap: 3,
              agentBlocked: false,
              oldestPendingDays: 0,
            },
            experimentDebt: [],
            proposedFeeds: [],
          },
        }),
        runAction: async () => ({ text: "# Fixture brief" }),
        runMutation: async () => "brief-1",
      } as unknown as Partial<ActionCtx>;

      const result = await generateBriefCore(ctx as unknown as ActionCtx, {});

      expect(result.briefId).toBe("brief-1");
      expect(warnings).toEqual([]);
    } finally {
      console.warn = originalWarn;
    }
  });
});

function baseBrief(): BriefEditableContent & {
  promptVersion: string;
  model: string;
} {
  return {
    bodyMd: "# Week of March 26\n\nOriginal body.",
    todo: ["Try branch A"],
    studioPrompts: {
      tenMinuteMd: "Ten minute prompt",
      thirtyMinuteMd: "Thirty minute prompt",
      ninetyMinuteMd: "Ninety minute prompt",
    },
    promptVersion: "v2.phase3",
    model: "anthropic/claude-sonnet-4-6",
  };
}

describe("weekly brief edit capture", () => {
  test("selectBriefContent picks only the editable fields", () => {
    const brief = baseBrief();
    expect(selectBriefContent(brief)).toEqual({
      bodyMd: brief.bodyMd,
      todo: brief.todo,
      studioPrompts: brief.studioPrompts,
    });
  });

  test("mergeBriefContent falls back to existing values for omitted fields", () => {
    const existing = selectBriefContent(baseBrief());
    const merged = mergeBriefContent(existing, { bodyMd: "# Edited body" });
    expect(merged.bodyMd).toBe("# Edited body");
    expect(merged.todo).toEqual(existing.todo);
    expect(merged.studioPrompts).toEqual(existing.studioPrompts);
  });

  test("briefContentChanged returns false for identical content and true when a field differs", () => {
    const content = selectBriefContent(baseBrief());
    expect(briefContentChanged(content, { ...content })).toBe(false);
    expect(
      briefContentChanged(content, { ...content, bodyMd: "Changed" }),
    ).toBe(true);
  });

  test("computeBriefEditCapture fires on AI-origin edit with content change", () => {
    const brief = baseBrief();
    const capture = computeBriefEditCapture(brief, {
      bodyMd: "# Human-edited body",
    });

    expect(capture).not.toBeNull();
    expect(capture?.promptVersion).toBe("v2.phase3");
    expect(capture?.model).toBe("anthropic/claude-sonnet-4-6");
    expect(capture?.generated.bodyMd).toBe(brief.bodyMd);
    expect(capture?.edited.bodyMd).toBe("# Human-edited body");
    // Untouched fields carry through unchanged on both sides.
    expect(capture?.generated.todo).toEqual(brief.todo);
    expect(capture?.edited.todo).toEqual(brief.todo);
  });

  test("computeBriefEditCapture does not fire when no fields are provided", () => {
    expect(computeBriefEditCapture(baseBrief(), {})).toBeNull();
  });

  test("computeBriefEditCapture does not fire when the provided value matches the stored value", () => {
    const brief = baseBrief();
    expect(computeBriefEditCapture(brief, { bodyMd: brief.bodyMd })).toBeNull();
  });

  test("computeBriefEditCapture fires on a todo-only edit even when bodyMd is untouched", () => {
    const brief = baseBrief();
    const capture = computeBriefEditCapture(brief, { todo: ["Try branch B"] });
    expect(capture).not.toBeNull();
    expect(capture?.edited.todo).toEqual(["Try branch B"]);
    expect(capture?.generated.todo).toEqual(["Try branch A"]);
  });

  // Note: weekly briefs have no `origin` field and no human-authored insert
  // path (`create` is an internalMutation only called from the AI generation
  // pipeline in generateBriefCore), so there is no "non-AI row" case to
  // cover for this entity -- every row qualifies.
});

/** Runs a Turn job as a signed-in writer; returns the runs it queued. */
async function queuedBy(job: typeof generate | typeof generateInternal) {
  const queued: unknown[] = [];
  const ctx = {
    auth: { getUserIdentity: async () => ({ subject: "writer" }) },
    runQuery: async (ref: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(ref) === "users:roleBySubject"
        ? "collaborator"
        : {
            recommendationContext: {
              campaign: null,
              theses: [],
              hypotheses: [
                {
                  _id: "h",
                  title: "t",
                  sourceIds: [],
                  createdAt: Date.now(),
                },
              ],
              recipes: [],
              actions: [],
              failureArchive: [],
            },
            extraActiveTheses: [],
            editorialSignals: { highYieldClusters: [], lowYieldClusters: [] },
            loopReport: {
              correspondences: {
                newConjectures: 0,
                gainedEvidence: 0,
                contradicted: 0,
                autoRetired: 0,
                topMovers: [],
              },
              reviewQueue: { pendingDrafts: 0, cap: 3, agentBlocked: false },
              experimentDebt: [],
              proposedFeeds: [],
            },
          },
    runAction: async () => ({ text: "# Fixture brief" }),
    runMutation: async (
      ref: Parameters<typeof getFunctionName>[0],
      args: unknown,
    ) => {
      if (getFunctionName(ref) === "weeklyBriefs:create") return "brief-1";
      queued.push([getFunctionName(ref), args]);
      return null;
    },
  };
  const { _handler } = job as unknown as {
    _handler: (ctx: unknown, args: object) => Promise<{ briefId: string }>;
  };
  expect((await _handler(ctx, {})).briefId).toBe("brief-1");
  return queued;
}

describe("Weekend Pick trigger", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test("the Friday job queues one run for its new Turn when the setting is on", async () => {
    vi.stubEnv("WEEKEND_PICK_ENABLED", "true");
    expect(await queuedBy(generateInternal)).toEqual([
      [
        "agentRuns:enqueue",
        { graphName: "weekly-brief", input: { briefId: "brief-1" } },
      ],
    ]);
  });

  test("the Friday job queues nothing when the setting is absent or false", async () => {
    for (const value of [undefined, "false"]) {
      vi.stubEnv("WEEKEND_PICK_ENABLED", value);
      expect(await queuedBy(generateInternal)).toEqual([]);
    }
  });

  test("the Generate button never queues a run", async () => {
    vi.stubEnv("WEEKEND_PICK_ENABLED", "true");
    expect(await queuedBy(generate)).toEqual([]);
  });
});
