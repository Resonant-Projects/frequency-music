# n8n Workflows — Concrete Node-by-Node Plan

## Shared setup

- Store these as n8n credentials/env vars:
  - `CONVEX_INGEST_BASE_URL`
  - `CONVEX_INGEST_SECRET`
  - `NOTION_API_KEY`
  - `NOTION_DB_ID_NOTES`
- Maintain a “cursor” (last sync time) using n8n static data or a small KV store.

---

## Workflow 1: Notion → Convex (Scheduled)

Trigger:

- Cron: every 30 minutes

Nodes:

1. **Function: Load cursor**
   - read `lastEditedAfter` (ms epoch); default = now - 7 days on first run

2. **Notion: Query database**
   - Database: Notes
   - Filter:
     - Tags contains `ResonantProjects` (or whatever you name it)
     - last_edited_time > cursor
   - Sort by last_edited_time ascending

3. **Split In Batches** (batch size 10)

4. **Notion: Retrieve page content**
   - For each page: fetch blocks
   - Convert rich text → plain text (use a Function node to flatten)

5. **HTTP Request: POST /ingest/notion**
   - JSON body includes:
     - secret
     - notionPageId
     - title
     - tags
     - lastEditedAt
     - contentText
     - sourceUrl (if you store one)

6. **Function: Update cursor**
   - set cursor to max(lastEditedAt) processed

7. **No-op / Logging**
   - write summary to n8n execution log

Failure handling:

- If a page fails, continue; log pageId and error.
- Next run will pick it up again because cursor moves only after success.

---

## Workflow 2: RSS → Convex (Scheduled)

Trigger:

- Cron: every 6 hours

Nodes:

1. RSS Read (for each feed URL) OR multiple RSS nodes
2. Merge results
3. Filter new items
   - Maintain a per-feed GUID cache (static data)
4. HTTP POST /ingest/rssItem
5. Update per-feed GUID cache

Optional add-on:

- If you want n8n to also fetch readability text:
  - add HTTP fetch page → HTML → readability node (or custom function)
  - pass `summaryText` to Convex with `textKind: "full"`

### `textKind`: abstract or full text

`summaryText` can hold a feed's abstract or a readability body. The optional
`textKind` says which: `"summary"` or `"full"`. Omit the field when you do not
know; any other value, including `null`, returns HTTP 400 and writes nothing.

`textKind` matters only when an item names an arXiv paper that already has text.
Every feed, cross-list and URL delivery of one paper shares a Source, so an
abstract could otherwise replace the full paper:

| `textKind` | arXiv Source with text | arXiv Source without text |
| --- | --- | --- |
| omitted or `"summary"` | keeps its text; title and feed fields still update | stores `summaryText` |
| `"full"` | `summaryText` replaces it | stores `summaryText` |

First deliveries and feeds that are not arXiv work as before, with or without
the field. When the stored text is kept, the response has
`contentChanged: false`. Send `"full"` only for the whole article, never for an
abstract.

An abstract (`secret` left out of both examples):

```json
{
  "feedUrl": "https://arxiv.org/rss/cs.SD",
  "guid": "oai:arXiv.org:2601.00001v1",
  "link": "https://arxiv.org/abs/2601.00001",
  "title": "An invented paper about interval ratios",
  "summaryText": "We describe an invented study of interval ratios.",
  "textKind": "summary"
}
```

A readability body:

```json
{
  "feedUrl": "https://arxiv.org/rss/cs.SD",
  "guid": "oai:arXiv.org:2601.00001v1",
  "link": "https://arxiv.org/abs/2601.00001",
  "title": "An invented paper about interval ratios",
  "summaryText": "1. Introduction. This invented article compares ... 5. Conclusion ...",
  "textKind": "full"
}
```

**Before you deploy this change:** a workflow that sends full text without
`textKind` stops replacing the text of arXiv Sources that already have some. Add
`"textKind": "full"` to that workflow first. The older endpoint ignores the
field, so the workflow can change before the deployment.

---

## Workflow 3: “Manual Drop” (Webhook) — Optional

If you want to send yourself items quickly:

- n8n webhook that accepts { url } or { youtubeUrl }
- then calls Convex /ingest/url
  This lets you drop links from phone/shortcuts without opening the app.
