import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";

afterEach(() => void vi.unstubAllEnvs());

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      clerkUserId: "reader",
      role: "follower",
      createdAt: 1,
      updatedAt: 1,
    });
    const shared = {
      visibility: "private" as const,
      createdBy: "system" as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const hypothesis = await ctx.db.insert("hypotheses", {
      ...shared,
      title: "h",
      question: "q",
      hypothesis: "h",
      rationaleMd: "r",
      sourceIds: [],
      status: "draft",
    });
    const recipe = await ctx.db.insert("recipes", {
      ...shared,
      hypothesisId: hypothesis,
      title: "r",
      bodyMd: "b",
      parameters: [],
      dawChecklist: [],
      status: "draft",
    });
    const composition = await ctx.db.insert("compositions", {
      ...shared,
      recipeId: recipe,
      title: "c",
      artifactType: "microStudy",
      version: "1",
      status: "idea",
    });
    const brief = await ctx.db.insert("weeklyBriefs", {
      weekOf: "2026-01-05",
      model: "m",
      promptVersion: "p",
      bodyMd: "b",
      sourceIds: [],
      recommendedHypothesisIds: [],
      recommendedRecipeIds: [],
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
    });
    return { hypothesis, composition, brief };
  });
  return { t, ids };
}

type Caller = Pick<Awaited<ReturnType<typeof setup>>["t"], "query">;
type Ids = Awaited<ReturnType<typeof setup>>["ids"];
type Secret = { devBypassSecret?: string };

const reads: [string, (t: Caller, ids: Ids, s: Secret) => Promise<unknown>][] =
  [
    [
      "hypotheses.get",
      (t, ids, s) => t.query(api.hypotheses.get, { id: ids.hypothesis, ...s }),
    ],
    [
      "compositions.get",
      (t, ids, s) =>
        t.query(api.compositions.get, { id: ids.composition, ...s }),
    ],
    [
      "compositions.getLineage",
      (t, ids, s) =>
        t.query(api.compositions.getLineage, { id: ids.composition, ...s }),
    ],
    [
      "weeklyBriefs.get",
      (t, ids, s) => t.query(api.weeklyBriefs.get, { id: ids.brief, ...s }),
    ],
    ["weeklyBriefs.list", (t, _ids, s) => t.query(api.weeklyBriefs.list, s)],
    [
      "weeklyBriefs.getLatest",
      (t, _ids, s) => t.query(api.weeklyBriefs.getLatest, s),
    ],
  ];

test.each(reads)("%s needs a reader or the service", async (_name, read) => {
  vi.stubEnv("AUTH_BYPASS_ENABLED", "true");
  vi.stubEnv("AUTH_BYPASS_SECRET", "test-bypass-secret");
  const { t, ids } = await setup();
  await expect(read(t, ids, {})).rejects.toThrow();
  const signedIn = t.withIdentity({ subject: "reader" });
  await expect(read(signedIn, ids, {})).resolves.toBeDefined();
  await expect(
    read(t, ids, { devBypassSecret: "test-bypass-secret" }),
  ).resolves.toBeDefined();
});
