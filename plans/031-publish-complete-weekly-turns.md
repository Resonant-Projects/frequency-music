# Plan 031: Publish a Weekly Turn of any normal length to Notion

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 145e46e4..HEAD -- convex/weeklyBriefs.ts convex/weeklyNotion.ts convex/ingest.ts convex/briefMarkdownExport.test.ts web/src/routes/weekly-brief-detail.tsx docs/notion-setup.md docs/feature-map/synthesis.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MEDIUM
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `145e46e4`, 2026-12-26. Replaces the version of 2026-12-12, which was larger. The maintainer approved this simpler form on 2026-12-26.

## Why this matters

Notion takes at most 100 blocks and 500,000 bytes in one request. A Weekly Turn above that is refused, so a long Turn cannot be published at all. This plan sends the page in parts. If a part fails, the unfinished page goes to Notion's trash and the person presses the button again.

## Current state

`convex/weeklyBriefs.ts`, action `publishToNotion`, sends one request and refuses the rest:

```ts
    if (
      children.length > NOTION_MAX_CHILDREN ||
      new TextEncoder().encode(requestBody).byteLength >
        NOTION_MAX_REQUEST_BYTES
    ) {
      throw new ConvexError({
```

`markdownToNotionBlocks` in `convex/weeklyNotion.ts` already returns the complete, ordered block list. `fetchWithTimeout` in `convex/ingest.ts` stops waiting after 30 seconds. The page shows one fixed text for every error.

Facts from Notion's API reference: `PATCH /v1/blocks/{page_id}/children` appends at the end and takes at most 100 blocks. `PATCH /v1/pages/{page_id}` with `{"in_trash": true}` moves a page to the trash, and the answer contains `in_trash`.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. Stop on install failure. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Focused tests | `APP_ENV=test vp test convex/briefMarkdownExport.test.ts convex/weeklyBriefs.test.ts` | All pass after the fix |
| Types | `vp run typecheck` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0; lint warnings already exist |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `convex/notionPage.ts`: create.
- `convex/weeklyBriefs.ts` (baselined; gets smaller) and `convex/weeklyNotion.ts` (one `export`).
- `convex/briefMarkdownExport.test.ts`.
- `web/src/routes/weekly-brief-detail.tsx` (baselined): one line.
- `docs/notion-setup.md` and `docs/feature-map/synthesis.md`: the text in step 3.

**Replaced assertions.** Three existing tests assert the refusal that this plan removes: "sends 100 blocks and refuses 101", "counts UTF-8 bytes, not characters" and "sends exactly 500,000 bytes and counts the page properties". Step 1 replaces only their `expectRefusal(...)` lines, which the maintainer approves before the push. Change no other assertion.

### Out of scope

No retries, waiting, saved progress, new table or field, and no change to how Markdown becomes blocks. Do not call Notion.

## Git workflow

Use the assigned branch or `advisor/031-publish-complete-weekly-turns`. One logical change with its tests, for example `fix(weekly): publish long Weekly Turns to Notion in parts`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Change the tests

`convex/briefMarkdownExport.test.ts`

```diff
@@ line 31 @@
   vi.unstubAllEnvs();
+  vi.restoreAllMocks();
   fetchMock.mockReset();
@@ line 77 @@

+interface NotionRequest {
+  method: string;
+  path: string;
+  body: string;
+}
+
+/** Fakes Notion. `answer` replaces the usual answer to a request. */
+function fakeNotion(answer: (path: string) => Response | undefined) {
+  const requests: NotionRequest[] = [];
+  fetchMock.mockImplementation(async (url, init) => {
+    const path = (url as string).replace("https://api.notion.com/v1/", "");
+    requests.push({ method: init!.method!, path, body: init!.body as string });
+    return (
+      answer(path) ??
+      Response.json({
+        id: "fake-page",
+        url: "https://notion.invalid/fake-page",
+        in_trash: path === "pages/fake-page",
+      })
+    );
+  });
+  return requests;
+}
+
+/** The blocks and size of each request that one publish sent. */
+async function publishParts(bodyMd: string, model?: string) {
+  const { read, send } = await setup(bodyMd, model);
+  const requests = fakeNotion(() => undefined);
+  expect((await send()).notionPageId).toBe("fake-page");
+  expect(await read()).toMatchObject({
+    visibility: "public",
+    notionPageId: "fake-page",
+  });
+  expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
+    "POST pages",
+    ...requests.slice(1).map(() => "PATCH blocks/fake-page/children"),
+  ]);
+  return requests.map(({ body }) => ({
+    bytes: Buffer.byteLength(body),
+    children: JSON.parse(body).children as Child[],
+  }));
+}
+
 async function expectRefusal(bodyMd: string, model?: string) {
@@ line 176 @@

-  test("sends 100 blocks and refuses 101", async () => {
+  test("sends 100 blocks at once and the 101st in a second request", async () => {
     const full = `${headings(97)}\n${examples}\n# Last`;
@@ line 188 @@
     ]);
-    await expectRefusal(over);
+    const parts = await publishParts(over);
+    expect(parts.map((part) => part.children.length)).toEqual([100, 1]);
+    expect(outline(parts.flatMap((part) => part.children))).toEqual(blocks);
+  });
+
+  test("sends a Turn of 250 blocks completely and in order", async () => {
+    const parts = await publishParts(headings(250));
+    expect(parts.map((part) => part.children.length)).toEqual([100, 100, 50]);
+    expect(parts.flatMap((part) => part.children)).toEqual(
+      convert(headings(250)),
+    );
   });
@@ line 209 @@
     expect(Buffer.byteLength(children)).toBeGreaterThan(500_000);
-    await expectRefusal(body);
+    const parts = await publishParts(body);
+    expect(parts).toHaveLength(2);
+    for (const part of parts) expect(part.bytes).toBeLessThanOrEqual(500_000);
+    expect(parts.flatMap((part) => part.children)).toEqual(convert(body));
   });
@@ line 218 @@
     expect((await publish(body, "m".repeat(1 + spare))).bytes).toBe(500_000);
-    await expectRefusal(body, "m".repeat(2 + spare));
+    const parts = await publishParts(body, "m".repeat(2 + spare));
+    expect(parts.map((part) => part.children.length)).toEqual([2, 1]);
+  });
+
+  test("refuses one paragraph that is too large for any request", async () => {
+    const body = "語".repeat(170_000);
+    expect(convert(body)).toHaveLength(1);
+    await expectRefusal(`Before\n\n${body}`);
+  });
+});
+
+const append = "blocks/fake-page/children";
+
+function lost(): Response {
+  throw new TypeError("connection lost");
+}
+
+function refuse(status: number) {
+  return () => Response.json({ object: "error", status }, { status });
+}
+
+/** Publishes a Turn of three parts that must fail and stay private. */
+async function failedPublish(answers: Record<string, () => Response>) {
+  vi.spyOn(console, "error").mockImplementation(() => undefined);
+  const { read, send } = await setup(headings(250));
+  const before = await read();
+  const requests = fakeNotion((path) => answers[path]?.());
+  const error = await send().then(
+    () => expect.unreachable("the publish must fail"),
+    (reason: unknown) => reason as Error,
+  );
+  expect(await read()).toEqual(before);
+  expect(before).not.toHaveProperty("notionPageId");
+  return {
+    message: error.message,
+    requests: requests.map(({ method, path }) => `${method} ${path}`),
+    lastBody: requests.at(-1)!.body,
+  };
+}
+
+describe("a Turn that does not arrive completely", () => {
+  test.each([
+    ["Notion refuses a part", refuse(400)],
+    ["Notion is busy", refuse(429)],
+    ["the answer to a part is lost", lost],
+  ])("moves the unfinished page to trash when %s", async (_name, answer) => {
+    const failed = await failedPublish({ [append]: answer });
+    // The failed part is not sent again, and no later part follows it.
+    expect(failed.requests).toEqual([
+      "POST pages",
+      `PATCH ${append}`,
+      "PATCH pages/fake-page",
+    ]);
+    expect(JSON.parse(failed.lastBody)).toEqual({ in_trash: true });
+    expect(failed.message).toContain("now in Notion's trash");
+    expect(failed.message).toContain("You can publish again");
+  });
+
+  test.each([
+    ["is refused", refuse(500)],
+    ["is lost", lost],
+    ["does not confirm it", () => Response.json({ in_trash: false })],
+  ])(
+    "gives the page address when the move to trash %s",
+    async (_name, answer) => {
+      const failed = await failedPublish({
+        [append]: refuse(400),
+        "pages/fake-page": answer,
+      });
+      expect(failed.requests).toHaveLength(3);
+      expect(failed.message).toContain("Delete the unfinished page");
+      expect(failed.message).toContain("https://notion.invalid/fake-page");
+    },
+  );
+
+  test.each([
+    ["refuses the new page", refuse(400)],
+    ["does not answer", lost],
+  ])("names the page to look for when Notion %s", async (_name, answer) => {
+    const failed = await failedPublish({ pages: answer });
+    expect(failed.requests).toEqual(["POST pages"]);
+    expect(failed.message).toContain("Weekly Brief — 2026-12-21");
+  });
+
+  test("can publish again after a failure", async () => {
+    vi.spyOn(console, "error").mockImplementation(() => undefined);
+    const { read, send } = await setup(headings(101));
+    fakeNotion((path) => (path === append ? refuse(503)() : undefined));
+    await expect(send()).rejects.toThrow("You can publish again");
+    const requests = fakeNotion(() => undefined);
+    expect((await send()).notionPageId).toBe("fake-page");
+    expect(requests).toHaveLength(2);
+    expect(await read()).toMatchObject({ notionPageId: "fake-page" });
   });
```

**Verify.** `APP_ENV=test vp test convex/briefMarkdownExport.test.ts` exits 1: 13 tests fail and 20 pass.

### 2. Add the sender

`convex/notionPage.ts` (new file)

```ts
import { ConvexError } from "convex/values";
import { fetchWithTimeout } from "./ingest";
import type { NotionBlock } from "./weeklyNotion";

// Notion's limits for one request.
const MAX_CHILDREN = 100;
const MAX_REQUEST_BYTES = 500_000;

type RequestBody = { children: NotionBlock[] };

interface NotionPage {
  id: string;
  url?: string;
}

function byteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

/** Bodies that send every block in order. The first one also makes the page. */
function requestBodies(page: object, blocks: NotionBlock[]): RequestBody[] {
  let body: RequestBody = { ...page, children: [] };
  // Each block adds a comma, except the first one.
  let bytes = byteLength(body) - 1;
  const bodies = [body];
  for (const block of blocks) {
    const blockBytes = byteLength(block) + 1;
    if (
      body.children.length === MAX_CHILDREN ||
      bytes + blockBytes > MAX_REQUEST_BYTES
    ) {
      body = { children: [] };
      bytes = byteLength(body) - 1;
      bodies.push(body);
    }
    if (bytes + blockBytes > MAX_REQUEST_BYTES) {
      throw new ConvexError({
        code: "LIMIT_EXCEEDED",
        message:
          "One paragraph of this Weekly Turn exceeds Notion's single-page request limits. Nothing was published.",
      });
    }
    body.children.push(block);
    bytes += blockBytes;
  }
  return bodies;
}

async function request(
  token: string,
  method: "POST" | "PATCH",
  path: string,
  body: object,
): Promise<unknown> {
  const response = await fetchWithTimeout(`https://api.notion.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `Notion API error ${response.status}: ${await response.text()}`,
    );
  }
  return await response.json();
}

async function moveToTrash(token: string, page: NotionPage) {
  try {
    const answer = await request(token, "PATCH", `pages/${page.id}`, {
      in_trash: true,
    });
    return (answer as { in_trash?: boolean }).in_trash === true;
  } catch (error) {
    console.error("Could not move an unfinished Notion page to trash", error);
    return false;
  }
}

function publishError(message: string) {
  return new ConvexError({ code: "NOTION_FAILED", message });
}

/**
 * Creates a complete page, in as many requests as Notion needs. A request that
 * fails may still have arrived, so none is sent twice: an unfinished page goes
 * to Notion's trash and the person publishes again.
 */
export async function createNotionPage(
  token: string,
  title: string,
  page: object,
  blocks: NotionBlock[],
): Promise<NotionPage> {
  const [first, ...rest] = requestBodies(page, blocks);
  let created: NotionPage;
  try {
    created = (await request(token, "POST", "pages", first!)) as NotionPage;
  } catch (error) {
    console.error("Notion did not confirm a new page", error);
    throw publishError(
      `Notion did not confirm the new page. If "${title}" is in the Notion database, delete it before you publish again.`,
    );
  }
  try {
    for (const body of rest)
      await request(token, "PATCH", `blocks/${created.id}/children`, body);
  } catch (error) {
    console.error("Notion did not accept a complete Weekly Turn", error);
    throw publishError(
      (await moveToTrash(token, created))
        ? "Only part of this Weekly Turn reached Notion. The unfinished page is now in Notion's trash. You can publish again."
        : `Only part of this Weekly Turn reached Notion. Delete the unfinished page there before you publish again: ${created.url ?? created.id}`,
    );
  }
  return created;
}
```

In `convex/weeklyNotion.ts`, change `interface NotionBlock {` to `export interface NotionBlock {`.

`convex/weeklyBriefs.ts`

```diff
@@ line 39 @@
 import { feedProposalZ } from "./shared/feedProposals";
+import { createNotionPage } from "./notionPage";
 import { markdownToNotionBlocks } from "./weeklyNotion";
@@ line 1004 @@

-const NOTION_MAX_CHILDREN = 100;
-const NOTION_MAX_REQUEST_BYTES = 500_000;
-
 export const setPublished = internalMutation({
@@ line 1052 @@

-    const children = markdownToNotionBlocks(brief.bodyMd);
-    const requestBody = JSON.stringify({
-      parent: { database_id: notionDbId },
-      properties: {
-        Name: {
-          title: [{ text: { content: `Weekly Brief — ${brief.weekOf}` } }],
-        },
-        "Week Of": { date: { start: brief.weekOf } },
-        Model: {
-          rich_text: [{ text: { content: brief.model } }],
+    const title = `Weekly Brief — ${brief.weekOf}`;
+    const page = await createNotionPage(
+      notionToken,
+      title,
+      {
+        parent: { database_id: notionDbId },
+        properties: {
+          Name: { title: [{ text: { content: title } }] },
+          "Week Of": { date: { start: brief.weekOf } },
+          Model: { rich_text: [{ text: { content: brief.model } }] },
         },
       },
-      children,
-    });
-    if (
-      children.length > NOTION_MAX_CHILDREN ||
-      new TextEncoder().encode(requestBody).byteLength >
-        NOTION_MAX_REQUEST_BYTES
-    ) {
-      throw new ConvexError({
-        code: "LIMIT_EXCEEDED",
-        message:
-          "This Weekly Turn exceeds Notion's single-page request limits. Nothing was published.",
-      });
-    }
-
-    const response = await fetch("https://api.notion.com/v1/pages", {
-      method: "POST",
-      headers: {
-        Authorization: `Bearer ${notionToken}`,
-        "Notion-Version": "2022-06-28",
-        "Content-Type": "application/json",
-      },
-      body: requestBody,
-    });
-
-    if (!response.ok) {
-      const body = await response.text();
-      throw new Error(`Notion API error ${response.status}: ${body}`);
-    }
-
-    const page = (await response.json()) as { id: string; url?: string };
+      markdownToNotionBlocks(brief.bodyMd),
+    );
     await ctx.runMutation(internal.weeklyBriefs.setPublished, {
```

**Verify.** The focused tests pass (33 in `briefMarkdownExport.test.ts`).

### 3. Show the reason

In `handlePublishToNotion` of `web/src/routes/weekly-brief-detail.tsx`, replace `setNoticeError("Publish failed. Please try again or contact support.");` with:

```ts
      setNoticeError(`Publish failed. ${describeError(error)}`);
```

`describeError` is already imported there. At the end of section 6 of `docs/notion-setup.md`, add this paragraph:

> A long Turn is sent in several requests. If one fails, the unfinished page moves to Notion's trash and the Turn itself does not change, so you can publish again. If the page cannot be moved, the message gives its address: delete it by hand first.

In row S08 of `docs/feature-map/synthesis.md`:

- Replace the sentence that starts "Notion export still drops everything" with: "Notion export keeps fenced examples and sends a long Turn in parts. If a part fails, the unfinished page moves to Notion's trash."
- Delete the sentence that starts "Not finished:" (plans 027 and 031).

**Verify.** `vp run typecheck` exits 0.

## Done criteria

- [ ] A Turn of 250 blocks sends 100, 100 and 50 blocks in order and becomes public after the last request.
- [ ] After any failed request the Turn is unchanged and no request was sent twice.
- [ ] One paragraph above 500,000 bytes is still refused before anything is sent.
- [ ] The focused suites pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0.
- [ ] `git status --short` shows no unrelated edits. `node scripts/check-file-tokens.mjs` and `git diff --cached --check` exit 0 on the staged candidate before any commit.
- [ ] The 031 status row in `plans/README.md` is updated unless the dispatcher maintains it. The required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) is complete unless it is assigned to the dispatcher. Without a complete, current review the work is not done: report it.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change, another existing assertion that must change, or a check that fails again after one reasonable correction. No real Notion calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

## Maintenance notes

Two cases still need a person. If the server stops in the middle of a publish, the unfinished page stays in Notion. Two simultaneous presses can make two pages, as today. This makes the saved-progress ideas in issues #315 and #331 unnecessary.
