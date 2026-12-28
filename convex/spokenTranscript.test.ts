import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { modules } from "../harness/modules";
import { api, internal } from "./_generated/api";
import { MODELS } from "./llm";
import schema from "./schema";
import { extractionInputHash } from "./shared/extractionPrompt";

const BYPASS = "operator-secret";
beforeEach(() => {
  vi.stubEnv("AUTH_BYPASS_ENABLED", "true");
  vi.stubEnv("AUTH_BYPASS_SECRET", BYPASS);
});
afterEach(() => void vi.unstubAllEnvs());

const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");

type Field = "transcript" | "rawText";

async function setup(type: "youtube" | "rss", text: string, field: Field) {
  const t = convexTest(schema, modules);
  const sourceId = await t.run((ctx) =>
    ctx.db.insert("sources", {
      type,
      title: type,
      [field]: text,
      status: "text_ready",
      dedupeKey: type,
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  return { t, sourceId, inputHash: await extractionInputHash(text) };
}

async function verdicts(
  type: "youtube" | "rss",
  text: string,
  field: Field = type === "youtube" ? "transcript" : "rawText",
) {
  const exported = await setup(type, text, field);
  const { page } = await exported.t.query(api.sources.operatorExtractionPage, {
    devBypassSecret: BYPASS,
  });
  const admitted = await setup(type, text, field);
  const admission = await admitted.t.mutation(
    internal.extractInternal.beginExtraction,
    { sourceId: admitted.sourceId, model: MODELS.sonnet },
  );
  const parked = await setup(type, text, field);
  const parking = await parked.t.mutation(
    internal.extractInternal.parkOperatorUnextractable,
    { sourceId: parked.sourceId, inputHash: parked.inputHash },
  );
  const stored = await setup(type, text, field);
  const storing = await stored.t.mutation(
    internal.extractInternal.storeOperatorExtraction,
    {
      sourceId: stored.sourceId,
      inputHash: stored.inputHash,
      model: MODELS.sonnet,
      summary: "Summary",
      claims: [],
      compositionParameters: [],
      topics: [],
      openQuestions: [],
    },
  );
  return {
    exportRefuses: page[0]?.unextractable !== undefined,
    admissionRefuses: admission.skipped === true,
    storeRefuses: "skipped" in storing,
    parks: parking.parked,
  };
}

const refused = {
  exportRefuses: true,
  admissionRefuses: true,
  storeRefuses: true,
  parks: true,
};
const accepted = {
  exportRefuses: false,
  admissionRefuses: false,
  storeRefuses: false,
  parks: false,
};

test.each(["...", "…", "&hellip;"])(
  "a speaker trailing off with %s is not a feed excerpt",
  async (ending) => {
    expect(await verdicts("youtube", words + ending)).toEqual(accepted);
    expect(await verdicts("rss", words + ending)).toEqual(refused);
  },
);

test("a video's cut-off description is still a feed excerpt", async () => {
  expect(await verdicts("youtube", `${words}...`, "rawText")).toEqual(refused);
});

test.each([`${words} [...]`, `${words}. Read more`, "word ".repeat(10)])(
  "a transcript still fails the other checks: %#",
  async (text) => {
    expect(await verdicts("youtube", text)).toEqual(refused);
  },
);
