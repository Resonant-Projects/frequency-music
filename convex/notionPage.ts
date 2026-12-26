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
      `Notion did not confirm the new page. If the Notion database has a page "${title}" that was created just now, delete it before you publish again. Keep older pages with the same title.`,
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
