import { convexTest } from "convex-test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { modules } from "../harness/modules";
import { api } from "./_generated/api";
import schema from "./schema";
import { markdownToNotionBlocks } from "./weeklyNotion";

type RichText = { text: { content: string } }[];
type Child = { type: string } & Record<string, { rich_text: RichText }>;

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("NOTION_API_KEY", "inert-notion-key");
  vi.stubEnv("NOTION_WEEKLY_BRIEFS_DB", "inert-database");
  fetchMock.mockImplementation(async () =>
    Response.json({ id: "fake-page", url: "https://notion.invalid/fake-page" }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

/** Sends one edited private Turn through the action, with Notion faked. */
async function setup(bodyMd: string, model = "test-model") {
  const t = convexTest(schema, modules);
  const id = await t.run((ctx) =>
    ctx.db.insert("weeklyBriefs", {
      weekOf: "2026-12-21",
      model,
      promptVersion: "test",
      bodyMd,
      sourceIds: [],
      recommendedHypothesisIds: [],
      recommendedRecipeIds: [],
      visibility: "private",
      createdBy: "system",
      createdAt: 1,
    }),
  );
  const read = () => t.run((ctx) => ctx.db.get("weeklyBriefs", id));
  const send = () =>
    t
      .withIdentity({ subject: "system" })
      .action(api.weeklyBriefs.publishToNotion, { id });
  return { read, send };
}

async function publish(bodyMd: string, model?: string) {
  const { read, send } = await setup(bodyMd, model);
  fetchMock.mockClear();
  expect((await send()).notionPageId).toBe("fake-page");
  expect(await read()).toMatchObject({
    visibility: "public",
    notionPageId: "fake-page",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, request] = fetchMock.mock.calls[0]!;
  expect(url).toBe("https://api.notion.com/v1/pages");
  const body = request?.body as string;
  return {
    bytes: Buffer.byteLength(body),
    children: JSON.parse(body).children as Child[],
  };
}

interface NotionRequest {
  method: string;
  path: string;
  body: string;
}

/** Fakes Notion. `answer` replaces the usual answer to a request. */
function fakeNotion(answer: (path: string) => Response | undefined) {
  const requests: NotionRequest[] = [];
  fetchMock.mockImplementation(async (url, init) => {
    const path = (url as string).replace("https://api.notion.com/v1/", "");
    requests.push({ method: init!.method!, path, body: init!.body as string });
    return (
      answer(path) ??
      Response.json({
        id: "fake-page",
        url: "https://notion.invalid/fake-page",
        in_trash: path === "pages/fake-page",
      })
    );
  });
  return requests;
}

/** The blocks and size of each request that one publish sent. */
async function publishParts(bodyMd: string, model?: string) {
  const { read, send } = await setup(bodyMd, model);
  const requests = fakeNotion(() => undefined);
  expect((await send()).notionPageId).toBe("fake-page");
  expect(await read()).toMatchObject({
    visibility: "public",
    notionPageId: "fake-page",
  });
  expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST pages",
    ...requests.slice(1).map(() => "PATCH blocks/fake-page/children"),
  ]);
  return requests.map(({ body }) => ({
    bytes: Buffer.byteLength(body),
    children: JSON.parse(body).children as Child[],
  }));
}

async function expectRefusal(bodyMd: string, model?: string) {
  const { read, send } = await setup(bodyMd, model);
  const before = await read();
  fetchMock.mockClear();
  await expect(send()).rejects.toThrow("single-page request limits");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await read()).toEqual(before);
  expect(before).toMatchObject({ visibility: "private" });
  expect(before).not.toHaveProperty("publishedAt");
  expect(before).not.toHaveProperty("notionPageId");
}

function convert(bodyMd: string) {
  return markdownToNotionBlocks(bodyMd) as unknown as Child[];
}

function pieces(child: Child) {
  return child[child.type]!.rich_text.map((piece) => piece.text.content);
}

/** One [type, text] pair for each block, in order. */
function outline(children: Child[]) {
  return children.map((child) => [child.type, pieces(child).join("")]);
}

function headings(count: number, text = "Heading") {
  return Array.from({ length: count }, (_, i) => `# ${text} ${i}`).join("\n");
}

const rhythm = [
  "```text",
  "# Set the tempo",
  "",
  "- beat",
  "* accent",
  "```",
].join("\n");

describe("Weekly Turn export to Notion", () => {
  test("keeps a terminal fenced example", async () => {
    const { children } = await publish(`# Week\n\n${rhythm}`);
    expect(outline(children)).toEqual([
      ["heading_1", "Week"],
      ["paragraph", rhythm],
    ]);
  });

  test("keeps two examples, the prose between them and saved JSON", async () => {
    const todo = '```json\n{ "todo": ["Listen again"] }\n```';
    const { children } = await publish(
      `# Week\n\n${rhythm}\n\n## Listening result\n\nThe rhythm changed.\n\n${todo}`,
    );
    expect(outline(children)).toEqual([
      ["heading_1", "Week"],
      ["paragraph", rhythm],
      ["heading_2", "Listening result"],
      ["paragraph", "The rhythm changed."],
      ["paragraph", todo],
    ]);
  });

  test("keeps the indentation of an example inside a list item", async () => {
    const example = ["```", "# Set the tempo", "", "- beat", "```"]
      .map((line) => line && `    ${line}`)
      .join("\n");
    const { children } = await publish(
      `- item\n${example}\n# After\n- plain\n* star`,
    );
    expect(outline(children)).toEqual([
      ["bulleted_list_item", "item"],
      ["paragraph", example],
      ["heading_1", "After"],
      ["bulleted_list_item", "plain"],
      ["bulleted_list_item", "star"],
    ]);
  });

  test("splits a long example without losing or breaking a character", async () => {
    // The opening fence is 4 characters, so an emoji sits on the 2,000 cut.
    for (const text of ["a".repeat(200_001), `${"a".repeat(1995)}😀end`]) {
      const example = `\`\`\`\n${text}\n\`\`\``;
      const { children } = await publish(`Before\n\n${example}\n\nAfter`);
      const paragraphs = children.slice(1, -1).map(pieces);
      expect(paragraphs.flat().join("")).toBe(example);
      expect(paragraphs).toHaveLength(text.length > 200_000 ? 2 : 1);
      for (const paragraph of paragraphs) {
        expect(paragraph.length).toBeLessThanOrEqual(100);
        for (const piece of paragraph) {
          expect(piece.length).toBeLessThanOrEqual(2000);
          expect(piece.isWellFormed()).toBe(true);
        }
      }
    }
  });
});

describe("Notion request limits", () => {
  const examples = "```\none\n```\n```\ntwo\n```";

  test("sends 100 blocks at once and the 101st in a second request", async () => {
    const full = `${headings(97)}\n${examples}\n# Last`;
    expect((await publish(full)).children).toHaveLength(100);

    const over = `${headings(98)}\n${examples}\n# Last`;
    const blocks = outline(convert(over));
    expect(blocks).toHaveLength(101);
    expect(blocks.slice(-3)).toEqual([
      ["paragraph", "```\none\n```"],
      ["paragraph", "```\ntwo\n```"],
      ["heading_1", "Last"],
    ]);
    const parts = await publishParts(over);
    expect(parts.map((part) => part.children.length)).toEqual([100, 1]);
    expect(outline(parts.flatMap((part) => part.children))).toEqual(blocks);
  });

  test("sends a Turn of 250 blocks completely and in order", async () => {
    const parts = await publishParts(headings(250));
    expect(parts.map((part) => part.children.length)).toEqual([100, 100, 50]);
    expect(parts.flatMap((part) => part.children)).toEqual(
      convert(headings(250)),
    );
  });

  test.each([
    ["paragraph", ""],
    ["bulleted_list_item", "- "],
    ["heading_2", "## "],
  ])("puts at most 100 rich text pieces in a %s", (type, marker) => {
    const text = "a".repeat(200_001);
    const blocks = convert(`${marker}${text}`);
    expect(blocks.map((block) => block.type)).toEqual([type, type]);
    expect(blocks.map((block) => pieces(block).length)).toEqual([100, 1]);
    expect(blocks.flatMap(pieces).join("")).toBe(text);
  });

  test("counts UTF-8 bytes, not characters", async () => {
    const body = headings(90, "😀".repeat(1500));
    const children = JSON.stringify(convert(body));
    expect(convert(body)).toHaveLength(90);
    expect(children.length).toBeLessThan(500_000);
    expect(Buffer.byteLength(children)).toBeGreaterThan(500_000);
    const parts = await publishParts(body);
    expect(parts).toHaveLength(2);
    for (const part of parts) expect(part.bytes).toBeLessThanOrEqual(500_000);
    expect(parts.flatMap((part) => part.children)).toEqual(convert(body));
  });

  test("sends exactly 500,000 bytes and counts the page properties", async () => {
    const body = `\`\`\`\n${"a".repeat(489_000)}\n\`\`\``;
    const spare = 500_000 - (await publish(body, "m")).bytes;
    expect(spare).toBeGreaterThan(0);
    expect(spare).toBeLessThan(2000);
    expect((await publish(body, "m".repeat(1 + spare))).bytes).toBe(500_000);
    const parts = await publishParts(body, "m".repeat(2 + spare));
    expect(parts.map((part) => part.children.length)).toEqual([2, 1]);
  });

  test("refuses one paragraph that is too large for any request", async () => {
    const body = "語".repeat(170_000);
    expect(convert(body)).toHaveLength(1);
    await expectRefusal(`Before\n\n${body}`);
  });
});

const append = "blocks/fake-page/children";

function lost(): Response {
  throw new TypeError("connection lost");
}

function refuse(status: number) {
  return () => Response.json({ object: "error", status }, { status });
}

/** Publishes a Turn of three parts that must fail and stay private. */
async function failedPublish(answers: Record<string, () => Response>) {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { read, send } = await setup(headings(250));
  const before = await read();
  const requests = fakeNotion((path) => answers[path]?.());
  const error = await send().then(
    () => expect.unreachable("the publish must fail"),
    (reason: unknown) => reason as Error,
  );
  expect(await read()).toEqual(before);
  expect(before).not.toHaveProperty("notionPageId");
  return {
    message: error.message,
    requests: requests.map(({ method, path }) => `${method} ${path}`),
    lastBody: requests.at(-1)!.body,
  };
}

describe("a Turn that does not arrive completely", () => {
  test.each([
    ["Notion refuses a part", refuse(400)],
    ["Notion is busy", refuse(429)],
    ["the answer to a part is lost", lost],
  ])("moves the unfinished page to trash when %s", async (_name, answer) => {
    const failed = await failedPublish({ [append]: answer });
    // The failed part is not sent again, and no later part follows it.
    expect(failed.requests).toEqual([
      "POST pages",
      `PATCH ${append}`,
      "PATCH pages/fake-page",
    ]);
    expect(JSON.parse(failed.lastBody)).toEqual({ in_trash: true });
    expect(failed.message).toContain("now in Notion's trash");
    expect(failed.message).toContain("You can publish again");
  });

  test.each([
    ["is refused", refuse(500)],
    ["is lost", lost],
    ["does not confirm it", () => Response.json({ in_trash: false })],
  ])(
    "gives the page address when the move to trash %s",
    async (_name, answer) => {
      const failed = await failedPublish({
        [append]: refuse(400),
        "pages/fake-page": answer,
      });
      expect(failed.requests).toHaveLength(3);
      expect(failed.message).toContain("Delete the unfinished page");
      expect(failed.message).toContain("https://notion.invalid/fake-page");
    },
  );

  test.each([
    ["refuses the new page", refuse(400)],
    ["does not answer", lost],
  ])("names the page to look for when Notion %s", async (_name, answer) => {
    const failed = await failedPublish({ pages: answer });
    expect(failed.requests).toEqual(["POST pages"]);
    expect(failed.message).toContain("Weekly Brief — 2026-12-21");
    expect(failed.message).toContain("Keep older pages");
  });

  test("can publish again after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { read, send } = await setup(headings(101));
    fakeNotion((path) => (path === append ? refuse(503)() : undefined));
    await expect(send()).rejects.toThrow("You can publish again");
    const requests = fakeNotion(() => undefined);
    expect((await send()).notionPageId).toBe("fake-page");
    expect(requests).toHaveLength(2);
    expect(await read()).toMatchObject({ notionPageId: "fake-page" });
  });
});

describe("example boundaries", () => {
  test.each([
    ["CRLF line endings", "```text\r\n# one\r\n\r\n- two  \r\n```", "\r\n"],
    ["tilde fences", "~~~\n# one\n```\n~~~", "\n"],
    ["a longer closing run", "```\n# one\n`````  \t", "\n"],
    ["shorter literal runs", "`````\n# one\n```\n- two\n`````", "\n"],
    ["a quoted example", "> ```\n> # one\n>\n> - two\n> ```  ", "\n"],
    ["a fence on the item's marker line", "- ```\n  # one\n  ```", "\n"],
    ["a nested item", "    ```\n    # one\n    ```", "\n", "- a\n  - b\n"],
    [
      "a CRLF list item",
      "  ```\r\n  # one\r\n\r\n  - two\r\n  ```",
      "\r\n",
      "- a\r\n\r\n",
    ],
    [
      "a repeated link definition",
      "```\n# one\n```",
      "\n",
      "[a]: https://a.invalid\n\n[a]:\nhttps://b.invalid\n\n",
    ],
  ])("keeps %s exact", (_name, example, eol, before = "") => {
    const blocks = outline(
      convert(`${before}${example}${eol}# After${eol}- plain`),
    );
    expect(blocks.slice(-3)).toEqual([
      ["paragraph", example],
      ["heading_1", "After"],
      ["bulleted_list_item", "plain"],
    ]);
  });

  test("keeps an unterminated example to the end of the Turn", () => {
    const example = "```text\n# one\n\n- two  ";
    expect(outline(convert(`## Before\n${example}`))).toEqual([
      ["heading_2", "Before"],
      ["paragraph", example],
    ]);
  });

  test("ends an unterminated example with its list item", () => {
    expect(
      outline(convert("- a\n  ```\n  # one\n  tap\nThe rhythm changed.\n- b")),
    ).toEqual([
      ["bulleted_list_item", "a"],
      ["paragraph", "  ```\n  # one\n  tap"],
      ["paragraph", "The rhythm changed."],
      ["bulleted_list_item", "b"],
    ]);
  });

  test("leaves inline backticks and ordinary formatting alone", () => {
    const body =
      "```a``` opens the line\n# One\n## Two\n### Three\n\nfirst\nsecond\n- b\nafter\n## Last  ";
    expect(outline(convert(body))).toEqual([
      ["paragraph", "```a``` opens the line"],
      ["heading_1", "One"],
      ["heading_2", "Two"],
      ["heading_3", "Three"],
      ["paragraph", "first\nsecond"],
      ["bulleted_list_item", "b"],
      ["paragraph", "after"],
      ["heading_2", "Last"],
    ]);
  });
});
