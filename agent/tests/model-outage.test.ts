import { describe, expect, test, vi } from "vite-plus/test";
import * as miner from "../src/graphs/correspondence-miner/nodes";
import * as hunter from "../src/graphs/evidence-hunter/nodes";
import * as drafter from "../src/graphs/hypothesis-drafter/nodes";
import { finalizeRunFailed } from "../src/graphs/shared/audit";
import * as scout from "../src/graphs/source-scout/nodes";
import type { CorrespondenceMinerState } from "../src/state/correspondenceMinerState";
import type { EvidenceHunterState } from "../src/state/evidenceHunterState";
import type { HypothesisDrafterState } from "../src/state/hypothesisDrafterState";
import type { SourceScoutState } from "../src/state/sourceScoutState";

const REFUSAL =
  "400 Your credit balance is too low to access the Anthropic API";
const agentRunId = "run-1";
const resolveTraceUrl = async (traceUrl?: string) => traceUrl;

/** A judge that gives each answer in turn; `null` is a refused model call. */
function judgeWith<Verdict>(...answers: Array<Verdict | null>) {
  const invoke = vi.fn(async (): Promise<Verdict> => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error("unexpected model call");
    if (answer === null) throw new Error(REFUSAL);
    return answer;
  });
  return { invoke };
}

type Responses = Record<string, (args: Record<string, unknown>) => unknown>;

function toolsWith(responses: Responses = {}) {
  return vi.fn(async (name: string, args: Record<string, unknown>) =>
    name in responses ? responses[name]?.(args) : { ok: true },
  );
}

type Tools = ReturnType<typeof toolsWith>;

function terminalCalls(callTool: Tools) {
  return callTool.mock.calls.filter(([name]) =>
    name.startsWith("markAgentRun"),
  );
}

function expectFailed(callTool: Tools, summary: string, message?: string) {
  expect(terminalCalls(callTool)).toEqual([
    [
      "markAgentRunFailed",
      {
        runId: agentRunId,
        summary,
        error: { reason: "model_error", ...(message ? { message } : {}) },
      },
    ],
  ]);
}

function expectCompleted(callTool: Tools, summary: RegExp) {
  expect(terminalCalls(callTool)).toEqual([
    [
      "markAgentRunCompleted",
      { runId: agentRunId, summary: expect.stringMatching(summary) },
    ],
  ]);
}

describe("finalizeRunFailed", () => {
  test("marks the run failed with its summary, error and trace", async () => {
    const callTool = toolsWith();
    const events = await finalizeRunFailed(
      callTool,
      agentRunId,
      "miner failed",
      REFUSAL,
      "https://trace.example/run-1",
    );
    expect(events).toEqual([]);
    expect(callTool.mock.calls).toEqual([
      [
        "markAgentRunFailed",
        {
          runId: agentRunId,
          summary: "miner failed",
          error: { reason: "model_error", message: REFUSAL },
          traceUrl: "https://trace.example/run-1",
        },
      ],
    ]);
  });

  test("does nothing without a run id", async () => {
    const callTool = toolsWith();
    expect(
      await finalizeRunFailed(callTool, undefined, "miner failed", REFUSAL),
    ).toEqual([]);
    expect(callTool).not.toHaveBeenCalled();
  });

  test("keeps a failed write as a redacted error event", async () => {
    const callTool = toolsWith({
      markAgentRunFailed: () => {
        throw new Error("temporary token=private finalize failure");
      },
    });
    const events = await finalizeRunFailed(callTool, agentRunId, "failed");
    expect(events).toEqual([
      expect.objectContaining({
        kind: "error",
        message: "Failed to mark run failed",
        payload: { message: "temporary token=[REDACTED] finalize failure" },
      }),
    ]);
  });
});

const conceptA = {
  id: "concept-a",
  name: "modal spacing",
  displayName: "Modal spacing",
  domains: ["cymatics"],
};
const conceptB = {
  id: "concept-b",
  name: "auditory roughness",
  displayName: "Auditory roughness",
  domains: ["psychoacoustics"],
};

describe("correspondence miner", () => {
  const discard = {
    accept: false,
    statement: "",
    rationaleMd: "Generic link.",
    confidenceNote: "Discard: no mechanism.",
  };

  async function run(
    answers: Array<typeof discard | null>,
    existingPairs: string[] = [],
  ) {
    const callTool = toolsWith({
      getCorrespondence: ({ pairKey }) =>
        existingPairs.includes(String(pairKey)) ? { id: "existing" } : null,
    });
    const candidates = ["pair-1", "pair-2"].map((pairKey) => ({
      conceptAId: conceptA.id,
      conceptBId: conceptB.id,
      pairKey,
      similarityScore: 0.9,
      noveltyScore: 0.5,
      domainsA: conceptA.domains,
      domainsB: conceptB.domains,
      sampleClaimIds: { a: [], b: [] },
      sampleClaims: { a: [], b: [] },
      conceptA,
      conceptB,
    }));
    const judge = judgeWith(...answers);
    const judged = await miner.createJudgeLoopNode({
      judge,
      callTool,
      resolveTraceUrl,
    })({ agentRunId, traceUrl: undefined, limit: undefined, candidates });
    const written = await miner.createWriteOrDiscardNode(callTool)({
      agentRunId,
      decisions: judged.decisions as CorrespondenceMinerState["decisions"],
    });
    await miner.createSummarizeNode(callTool)({
      agentRunId,
      candidates,
      ...judged,
      ...written,
    } as CorrespondenceMinerState);
    expect(judge.invoke).toHaveBeenCalledTimes(answers.length);
    return callTool;
  }

  test("every call fails", async () => {
    expectFailed(
      await run([null, null]),
      "correspondence-miner failed: zero judgments; 2 judge errors discarded",
      REFUSAL,
    );
  });

  test("one pair exists already, every other call fails", async () => {
    expectFailed(
      await run([null], ["pair-1"]),
      "correspondence-miner failed: zero judgments; 1 judge errors discarded",
      REFUSAL,
    );
  });

  test("one call works, one fails", async () => {
    expectCompleted(
      await run([discard, null]),
      /^correspondence-miner completed: 0 accepted, 2 discarded/,
    );
  });

  test("every pair exists already", async () => {
    expectCompleted(
      await run([], ["pair-1", "pair-2"]),
      /^correspondence-miner completed: 0 accepted, 2 discarded/,
    );
  });
});

describe("evidence hunter", () => {
  const irrelevant = { stance: "irrelevant" as const, note: "Off topic." };

  async function run(answers: Array<typeof irrelevant | null>) {
    const callTool = toolsWith();
    const target = {
      correspondenceId: "correspondence-1",
      pairKey: "pair-1",
      statement: "Mode spacing predicts roughness.",
      rationaleMd: "A cross-domain prediction.",
      existingClaimIds: [],
      conceptA,
      conceptB,
    };
    const claims = ["claim-1", "claim-2"].map((claimId) => ({
      claimId,
      score: 0.9,
      text: claimId,
      sourceId: "source-1",
      sourceTitle: "Source",
      domains: ["psychoacoustics"],
    }));
    const judged = await hunter.createJudgeStanceNode({
      judge: judgeWith(...answers),
      callTool,
      resolveTraceUrl,
    })({ agentRunId, traceUrl: undefined, searches: [{ target, claims }] });
    const added = await hunter.createAddEvidenceNode(callTool)({
      agentRunId,
      judgments: judged.judgments as EvidenceHunterState["judgments"],
    });
    await hunter.createSummarizeNode(callTool)({
      agentRunId,
      targets: [target],
      ...judged,
      ...added,
    } as EvidenceHunterState);
    return callTool;
  }

  test("every call fails", async () => {
    expectFailed(
      await run([null, null]),
      "evidence-hunter failed: zero judgments; 2 judge errors discarded across 1 targets",
      REFUSAL,
    );
  });

  test("one of two calls fails", async () => {
    expectCompleted(
      await run([irrelevant, null]),
      /^evidence-hunter completed: .* 1 claims irrelevant, 1 discarded/,
    );
  });
});

describe("source scout", () => {
  const targetGap = "thin-domain:cymatics";
  const plan = {
    queries: [{ query: "plate modes", targetGap, rationale: "Thin domain." }],
  };
  const discard = {
    kind: "discard" as const,
    relevanceNote: "Off topic.",
    targetGap,
  };

  async function run(
    planned: typeof plan | null,
    answers: Array<typeof discard | null>,
    overrides: Partial<SourceScoutState> = {},
  ) {
    const callTool = toolsWith();
    const targets = {
      thinDomains: [
        { domain: "cymatics", onMissionConceptCount: 0, sourceCount: 0 },
      ],
      starvedConjectures: [],
    };
    const queries = await scout.createPlanQueriesNode({
      planner: judgeWith(planned),
      callTool,
    })({ agentRunId, targets });
    const searched = await scout.createSearchLoopNode(async () =>
      answers.map((_, index) => ({
        title: `Result ${index}`,
        url: `https://example.org/${index}`,
        snippet: "A result.",
      })),
    )({
      agentRunId,
      plannedQueries:
        queries.plannedQueries as SourceScoutState["plannedQueries"],
    });
    const judged = await scout.createJudgeResultsNode({
      judge: judgeWith(...answers),
      callTool,
      resolveTraceUrl,
    })({
      agentRunId,
      searchHits: searched.searchHits as SourceScoutState["searchHits"],
    });
    await scout.createSummarizeNode(callTool)({
      agentRunId,
      targets,
      sourceWrites: [],
      feedWrites: [],
      ...queries,
      ...judged,
      ...overrides,
    } as unknown as SourceScoutState);
    return callTool;
  }

  test("the planner fails and leaves no query", async () => {
    expectFailed(
      await run(null, [], { plannedQueries: [] }),
      "source-scout failed: query planning failed for 1 research gaps; no searches run (planner error)",
    );
  });

  test("the planner fails and the fallback finds nothing", async () => {
    expectFailed(
      await run(null, []),
      "source-scout failed: query planning failed for 1 research gaps; the fallback searches found nothing to judge (planner error)",
    );
  });

  test("every judgment fails", async () => {
    expectFailed(
      await run(plan, [null, null]),
      "source-scout failed: zero judgments; 2 judge errors discarded",
      REFUSAL,
    );
  });

  test("one of two judgments fails", async () => {
    expectCompleted(
      await run(plan, [discard, null]),
      /^source-scout completed: .* 1 judge errors/,
    );
  });

  test("the planner fails and a judgment works", async () => {
    expectCompleted(
      await run(null, [discard]),
      /^source-scout completed: .*; used foundational queries after planner error/,
    );
  });

  test("a good plan finds nothing", async () => {
    expectCompleted(
      await run(plan, []),
      /^source-scout completed: 0 sources ingested/,
    );
  });
});

describe("hypothesis drafter", () => {
  const target = {
    correspondenceId: "correspondence-1",
    pairKey: "pair-1",
    statement: "Modal spacing may predict auditory roughness.",
    rationaleMd: "Both systems expose measurable spacing.",
    status: "evidenced" as const,
    conceptA,
    conceptB,
    evidenceClaims: [],
  };
  const draft = {
    title: "Modal spacing micro-study",
    question: "Does reducing modal spacing increase roughness?",
    statement: "A 20% reduction in modal spacing increases roughness ratings.",
    rationale: "The correspondence reports the same direction.",
    whyThisMatters: "It gives one controllable studio variable.",
  };
  const check = (pass: boolean) => ({
    pass,
    testable: pass,
    oneVariable: pass,
    evidenceGrounded: pass,
    feedback: pass ? "Ready." : "The draft varies two things.",
  });

  /** Follows the edges of the real graph from `generate_draft`. */
  async function run(
    drafts: Array<typeof draft | null>,
    checks: Array<ReturnType<typeof check> | null>,
  ) {
    const callTool = toolsWith({
      createAgentReviewDraft: () => ({ draftId: "draft-1" }),
    });
    const draftNode = drafter.createDraftNode({
      judge: judgeWith(...drafts),
      callTool,
      resolveTraceUrl,
    });
    const selfCheckNode = drafter.createSelfCheckNode({
      judge: judgeWith(...checks),
      callTool,
    });
    let state = {
      agentRunId,
      target,
      context: {
        evidenceClaims: [],
        sources: [],
        priorHypotheses: [],
        failureArchive: [],
      },
      revisionCount: 0,
    } as unknown as HypothesisDrafterState;
    const apply = (update: object) => {
      state = { ...state, ...update };
    };
    let next: string;
    do {
      apply(await draftNode(state));
      apply(await selfCheckNode(state));
      next = drafter.routeAfterSelfCheck(state);
    } while (next === "draft");
    if (next === "write_draft") {
      apply(await drafter.createWriteDraftNode(callTool)(state));
    }
    apply(await drafter.createSummarizeNode(callTool)(state));
    return { callTool, summary: state.summary };
  }

  test("the draft call fails", async () => {
    const { callTool } = await run([null], []);
    expectFailed(
      callTool,
      `hypothesis-drafter failed: model error: ${REFUSAL}`,
      REFUSAL,
    );
  });

  test("the second self-check call fails", async () => {
    const { callTool } = await run([draft, draft], [check(false), null]);
    expectFailed(
      callTool,
      `hypothesis-drafter failed: model error: ${REFUSAL}`,
      REFUSAL,
    );
  });

  test("the self-check refuses the draft twice", async () => {
    const { callTool } = await run(
      [draft, draft],
      [check(false), check(false)],
    );
    expectCompleted(
      callTool,
      /^hypothesis-drafter completed: discarded after self-check: The draft varies/,
    );
  });

  test("the revision call fails but the first draft then passes", async () => {
    const { callTool, summary } = await run(
      [draft, null],
      [check(false), check(true)],
    );
    expect(terminalCalls(callTool).map(([name]) => name)).toEqual([
      "markAgentRunNeedsReview",
    ]);
    expect(summary).toBe(
      "hypothesis-drafter completed: draft draft-1 awaits human review",
    );
  });
});
