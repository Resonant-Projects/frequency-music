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

  test("sends 100 blocks and refuses 101", async () => {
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
    await expectRefusal(over);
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
    await expectRefusal(body);
  });

  test("sends exactly 500,000 bytes and counts the page properties", async () => {
    const body = `\`\`\`\n${"a".repeat(489_000)}\n\`\`\``;
    const spare = 500_000 - (await publish(body, "m")).bytes;
    expect(spare).toBeGreaterThan(0);
    expect(spare).toBeLessThan(2000);
    expect((await publish(body, "m".repeat(1 + spare))).bytes).toBe(500_000);
    await expectRefusal(body, "m".repeat(2 + spare));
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
