import { describe, expect, test, vi } from "vite-plus/test";
import { buildWeekendPickGraph } from "../src/graphs/weekend-pick";
import { checkPick, pickOutputSchema } from "../src/graphs/weekend-pick/nodes";
import {
  choosePickPrompt,
  shortlistPrompt,
} from "../src/graphs/weekend-pick/prompts";

const NOTE = "Too much setup before the first sound.";

function recipe(n: number) {
  return {
    recipeId: `recipe-${n}`,
    title: `Recipe ${n}`,
    question: `Question ${n}?`,
    hypothesis: `Hypothesis ${n}`,
    detailMd: `Detail text ${n}`,
    status: "draft",
    starterKitReady: true,
  };
}

function weekendContext(count: number, brief: object | null = {}) {
  return {
    brief: brief && {
      briefId: "brief-1",
      weekOf: "2026-12-21",
      campaignQuestion: "Can a scale carry tension without rhythm?",
      hasPick: false,
      ...brief,
    },
    history: [
      { title: "Beating drone", minutes: 30, state: "passed", noteMd: NOTE },
    ],
    candidates: Array.from({ length: count }, (_, index) => recipe(index + 1)),
  };
}

/** Recipe n has the claims claim-n-a and claim-n-b. */
function claimsFor(n: number) {
  return ["a", "b"].map((letter) => ({
    claimId: `claim-${n}-${letter}`,
    score: 0.8,
    text: `Claim text ${n}${letter}`,
    sourceId: "source-1",
    sourceTitle: "Source",
    domains: ["psychoacoustics"],
  }));
}

function choice(n: number, others: number[] = [], claimId = `claim-${n}-a`) {
  return {
    recipeId: `recipe-${n}`,
    minutes: 30 as const,
    changeMd: "Version B detunes the fifth by 14 cents.",
    listenForMd: "Does version B sound rougher?",
    reasons: [
      { claimId, textMd: "It predicts beating.", stance: "supports" as const },
    ],
    others: others.map((other) => ({
      recipeId: `recipe-${other}`,
      whyNotMd: "It needs more time.",
    })),
  };
}

type Setup = {
  context?: object;
  shortlist?: string[];
  answers?: (object | Error)[];
  claims?: (n: number) => object[];
  save?: () => object;
};

function setup({
  context = weekendContext(3),
  shortlist = [],
  answers = [],
  claims = claimsFor,
  save = () => ({ pickId: "pick-1", created: true }),
}: Setup) {
  const callTool = vi.fn(
    async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      if (name === "getWeekendPickContext") return context;
      if (name === "searchClaimsSemantic")
        return claims(Number(String(args.text).split(" ")[1]));
      if (name === "saveWeekendPick") return save();
      if (name === "appendAgentRunEvent") return { ok: true };
      throw new Error(`Unexpected tool ${name}`);
    },
  );
  const shortlistJudge = {
    invoke: vi.fn(async () => ({ recipeIds: shortlist })),
  };
  const pickJudge = { invoke: vi.fn() };
  for (const answer of answers) {
    if (answer instanceof Error) pickJudge.invoke.mockRejectedValueOnce(answer);
    // The real judge parses each answer with this schema.
    else
      pickJudge.invoke.mockImplementationOnce(async () =>
        pickOutputSchema.parse(answer),
      );
  }
  const graph = buildWeekendPickGraph({ callTool, shortlistJudge, pickJudge });
  return {
    callTool,
    shortlistJudge,
    pickJudge,
    run: () => graph.invoke({ agentRunId: "run-1" }),
    calls: (tool: string) =>
      callTool.mock.calls.filter(([name]) => name === tool).map(([, a]) => a),
    prompt: (call: number) => String(pickJudge.invoke.mock.calls[call]?.[0]),
  };
}

describe("weekend pick graph", () => {
  test("shortlists three of five recipes, chooses one and saves it", async () => {
    const context = weekendContext(5);
    context.candidates[3]!.title = "Septimal drone";
    const pick = choice(4, [2, 5]);
    const s = setup({
      context,
      shortlist: [
        "recipe-4",
        "gone",
        "recipe-2",
        "recipe-4",
        "recipe-5",
        "recipe-1",
      ],
      answers: [pick],
    });

    const result = await s.run();

    expect(s.shortlistJudge.invoke).toHaveBeenCalledTimes(1);
    expect(s.pickJudge.invoke).toHaveBeenCalledTimes(1);
    expect(s.calls("searchClaimsSemantic")).toEqual([
      { text: "Hypothesis 4", limit: 8 },
      { text: "Hypothesis 2", limit: 8 },
      { text: "Hypothesis 5", limit: 8 },
    ]);
    expect(s.calls("saveWeekendPick")).toEqual([{ agentRunId: "run-1", pick }]);
    expect(result.summary).toBe(
      'weekly-brief completed: picked "Septimal drone" for 30 minutes',
    );
    expect(
      s
        .calls("appendAgentRunEvent")
        .map(({ kind, payload }) => [kind, payload]),
    ).toEqual([
      ["tool_call", { candidates: 5, earlierPicks: 1 }],
      ["decision", { recipeIds: ["recipe-4", "recipe-2", "recipe-5"] }],
      ["tool_call", { recipes: 3, recipesWithClaims: 3, claims: 6 }],
      ["decision", { recipeId: "recipe-4", try: 1, problems: [] }],
      ["status", { pickId: "pick-1" }],
    ]);
  });

  test("keeps three candidates without a shortlist call", async () => {
    const s = setup({ answers: [choice(1, [2, 3])] });
    await s.run();
    expect(s.shortlistJudge.invoke).not.toHaveBeenCalled();
    expect(s.calls("searchClaimsSemantic")).toHaveLength(3);
    expect(s.calls("saveWeekendPick")).toHaveLength(1);
  });

  test.each<[string, Setup, number, string]>([
    [
      "no Weekly Turn",
      { context: { brief: null, history: [], candidates: [] } },
      0,
      "no pick, because this run names no Weekly Turn",
    ],
    [
      "a Turn with a pick",
      { context: weekendContext(5, { hasPick: true }) },
      0,
      "this Weekly Turn already has a pick",
    ],
    [
      "no open recipe",
      { context: weekendContext(0) },
      0,
      "no pick, because no recipe is open",
    ],
    [
      "a shortlist of unknown ids",
      { context: weekendContext(5), shortlist: ["gone", "lost"] },
      1,
      "no pick, because the shortlist has no open recipe",
    ],
    [
      "no claims",
      { claims: () => [] },
      0,
      "no pick, because no claim was found for a recipe on the shortlist",
    ],
  ])(
    "ends without a pick: %s",
    async (_name, options, shortlistCalls, reason) => {
      const s = setup(options);
      const result = await s.run();
      expect(result.summary).toBe(`weekly-brief completed: ${reason}`);
      expect(s.shortlistJudge.invoke).toHaveBeenCalledTimes(shortlistCalls);
      expect(s.pickJudge.invoke).not.toHaveBeenCalled();
      expect(s.calls("saveWeekendPick")).toEqual([]);
    },
  );

  test("does not offer a recipe without claims", async () => {
    const s = setup({
      claims: (n) => (n === 2 ? [] : claimsFor(n)),
      answers: [choice(1, [3])],
    });
    await s.run();
    expect(s.prompt(0)).toContain("recipe-1");
    expect(s.prompt(0)).toContain("recipe-3");
    expect(s.prompt(0)).not.toContain("recipe-2");
    expect(s.calls("saveWeekendPick")).toHaveLength(1);
  });

  test("refuses a claim that was not read and saves the corrected answer", async () => {
    const problem =
      "reasons: claim claim-2-a is not in the claims of recipe recipe-1";
    const corrected = choice(1, [2, 3]);
    const s = setup({
      answers: [choice(1, [2, 3], "claim-2-a"), corrected],
    });
    await s.run();
    expect(s.prompt(0)).not.toContain("Your last answer was refused");
    expect(s.prompt(1)).toContain(problem);
    expect(s.calls("saveWeekendPick")).toEqual([
      { agentRunId: "run-1", pick: corrected },
    ]);
  });

  test("names wrong minutes in the second prompt and saves the corrected answer", async () => {
    const corrected = choice(1, [2, 3]);
    const s = setup({ answers: [{ ...corrected, minutes: 20 }, corrected] });
    await s.run();
    expect(s.prompt(1)).toContain(
      "- minutes: the allowed values are 10, 30 and 90",
    );
    expect(s.calls("saveWeekendPick")).toEqual([
      { agentRunId: "run-1", pick: corrected },
    ]);
  });

  test("ends normally after two refused choices", async () => {
    const s = setup({ answers: [choice(9), choice(9)] });
    const result = await s.run();
    expect(result.summary).toContain(
      "no pick, because the choice failed its check twice: recipeId: recipe recipe-9 is not on the shortlist",
    );
    expect(s.pickJudge.invoke).toHaveBeenCalledTimes(2);
    expect(s.calls("saveWeekendPick")).toEqual([]);
  });

  const declined = { ...choice(1), reasons: [] };
  test.each<[string, object[]]>([
    ["first", [declined]],
    ["second", [choice(9), declined]],
  ])(
    "ends without a pick when the %s answer has no reasons",
    async (_name, answers) => {
      const s = setup({ answers });
      const result = await s.run();
      expect(result.summary).toBe(
        "weekly-brief completed: no pick, because no claim says enough about a recipe on the shortlist",
      );
      expect(s.pickJudge.invoke).toHaveBeenCalledTimes(answers.length);
      expect(s.calls("saveWeekendPick")).toEqual([]);
      expect(s.calls("appendAgentRunEvent").at(-1)).toMatchObject({
        kind: "decision",
        message: "Found no good Weekend Pick",
        payload: { try: answers.length },
      });
    },
  );

  test("tries again after a model error", async () => {
    const s = setup({ answers: [new Error("overloaded"), choice(1)] });
    await s.run();
    expect(s.calls("saveWeekendPick")).toHaveLength(1);
  });

  test("does not count a model error as a failed check", async () => {
    const s = setup({ answers: [new Error("overloaded"), choice(9)] });
    const result = await s.run();
    expect(result.summary).toContain("the choice failed its check: ");
    expect(s.calls("saveWeekendPick")).toEqual([]);
  });

  test.each<[string, object | Error]>([
    ["a model error", new Error("overloaded")],
    ["a refused choice", choice(9)],
  ])(
    "fails when the second try is a model error after %s",
    async (_name, first) => {
      const s = setup({ answers: [first, new Error("still overloaded")] });
      await expect(s.run()).rejects.toThrow("still overloaded");
      expect(s.pickJudge.invoke).toHaveBeenCalledTimes(2);
      expect(s.calls("saveWeekendPick")).toEqual([]);
    },
  );

  test("fails when the save is refused", async () => {
    const s = setup({
      answers: [choice(1)],
      save: () => {
        throw new Error("The recipe is not open for a Weekend Pick");
      },
    });
    await expect(s.run()).rejects.toThrow("not open for a Weekend Pick");
  });

  test("reports the pick that another run saved first", async () => {
    const s = setup({
      answers: [choice(1)],
      save: () => ({ pickId: "pick-0", created: false }),
    });
    expect((await s.run()).summary).toBe(
      "weekly-brief completed: this Weekly Turn already has a pick",
    );
  });
});

describe("checkPick", () => {
  const shortlist = weekendContext(3).candidates as never;
  const claims = {
    "recipe-1": claimsFor(1),
    "recipe-2": claimsFor(2),
  } as never;
  const good = choice(1, [2, 3]);
  const [reason] = good.reasons;
  const [other] = good.others;

  test("accepts a pick that keeps every rule", () => {
    expect(checkPick(good, shortlist, claims)).toEqual({ pick: good });
  });

  test.each([
    ["a long text", { changeMd: "x".repeat(601) }, "changeMd: "],
    ["an empty text", { listenForMd: " " }, "listenForMd: "],
    ["no reason", { reasons: [] }, "reasons: "],
    [
      "other minutes",
      { minutes: 20 },
      "minutes: the allowed values are 10, 30 and 90",
    ],
    [
      "another stance",
      { reasons: [{ ...reason!, stance: "neutral" }] },
      'reasons.0.stance: Invalid option: expected one of "supports"|"contradicts"',
    ],
    [
      "a claim of another recipe",
      { reasons: [{ ...reason!, claimId: "claim-2-a" }] },
      "reasons: claim claim-2-a is not in the claims of recipe recipe-1",
    ],
    [
      "a claim twice",
      { reasons: [reason!, reason!] },
      "reasons: claim claim-1-a is there more than once",
    ],
    [
      "an other recipe that is not on the shortlist",
      { others: [{ ...other!, recipeId: "recipe-9" }] },
      "others: recipe recipe-9 is not on the shortlist",
    ],
    [
      "the pick as an other recipe",
      { others: [{ ...other!, recipeId: "recipe-1" }] },
      "others: recipe recipe-1 is the pick itself",
    ],
    [
      "an other recipe twice",
      { others: [other!, other!] },
      "others: recipe recipe-2 is there more than once",
    ],
  ])("refuses %s", (_name, change, problem) => {
    const { problems } = checkPick({ ...good, ...change }, shortlist, claims);
    expect(problems).toEqual([expect.stringContaining(problem)]);
  });

  test("collects every problem", () => {
    const { problems } = checkPick(
      { ...choice(9), changeMd: "" },
      shortlist,
      claims,
    );
    expect(problems).toEqual([
      expect.stringContaining("changeMd: "),
      "recipeId: recipe recipe-9 is not on the shortlist",
      "reasons: claim claim-9-a is not in the claims of recipe recipe-9",
    ]);
  });
});

test("the prompts give the recipe text only for the shortlist", () => {
  const context = weekendContext(5) as never;
  const shortlist = [recipe(2), recipe(4)] as never;
  const first = shortlistPrompt(context);
  const second = choosePickPrompt(context, shortlist, {});

  expect(first).toContain("recipe-5");
  expect(first).not.toContain("Detail text");
  expect(second.match(/Detail text \d/g)).toEqual([
    "Detail text 2",
    "Detail text 4",
  ]);
  for (const prompt of [first, second]) expect(prompt).toContain(NOTE);
});

test("the choice prompt names an empty reasons list as the way to decline", () => {
  const context = weekendContext(1) as never;
  const prompt = choosePickPrompt(context, [recipe(1)] as never, {});
  expect(prompt).toContain("Then answer with an empty reasons list.");
  expect(prompt).toContain(
    "- reasons: one to 5, or an empty list when there is no good pick.",
  );
});
