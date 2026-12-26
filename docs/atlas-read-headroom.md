# How close is the home atlas to its read limit?

Written 2026-12-25. **The production numbers are still missing.** Keith fills them in with the two queries below. Nothing was checked in the dashboard or on the production server.

## The answer

Convex stops a query that reads more than 16 MiB (16,777,216 bytes). Two queries behind the home page read whole rows. Each one fails for everybody at once when it passes the limit.

- **Concepts** (`graph.getConceptsForDomain`, once per sector) fail at about **1,140 concepts with an embedding** in one sector. That sector then disappears. `general` concepts count in every sector, so too many of those break all six.
- **Sources** (`dashboard.pipelineItems`, the 200 newest) fail at an average of about **54 KB** per Source with 6 MB of Extractions and concept links added, and at about 84 KB with nothing added. The query's 100 Hypotheses and 100 recipes also count but were not measured, so it can fail earlier. The page and the site search then lose all Sources, Extractions, Hypotheses and recipes.

## The numbers

1 KB is 1,000 bytes and 1 MB is 1,000,000 bytes. `convex/atlasReadHeadroom.test.ts` measures made-up rows with Convex's own size function and fails if these sizes change.

| Row | Size | Rows that fit in 16 MiB |
|---|---|---|
| Classified concept with an embedding | 14,682 bytes | 1,142 |
| Classified concept without an embedding | 807 bytes | 20,789 |
| Source with 100,000 characters of text | 100,494 bytes | 166 |
| YouTube Source with a 400,000-character transcript | 400,529 bytes | 41 |

Convex also stops a query after 32,000 rows. That comes first only if rows average under 524 bytes.

The next table shows 200 Sources alone, then with 6 MB added: up to about 4 MB of Extractions (the budget in `convex/extractions.ts`) and 2 MB of links to concepts (the estimate in `convex/dashboard.ts`). Hypotheses and recipes are not included: each 1 KB that those 200 rows average adds 0.2 MB, about 1% of the limit.

| Average Source | 200 Sources | Share of limit | With 6 MB added | Share of limit |
|---|---|---|---|---|
| 10 KB | 2.0 MB | 12% | 8.0 MB | 48% |
| 25 KB | 5.0 MB | 30% | 11.0 MB | 66% |
| 50 KB | 10.0 MB | 60% | 16.0 MB | 95% |
| 84 KB | 16.8 MB | 100%, fails | 22.8 MB | 136%, fails |
| 100 KB | 20.0 MB | 119%, fails | 26.0 MB | 155%, fails |

The limits come from the [Convex limits page](https://docs.convex.dev/production/state/limits), read 2026-12-25. The backend release this repository records for production has [the same defaults](https://github.com/convex/convex-backend/blob/d1fcbeaf939502a23a0f4b7e9095a12e84866294/crates/common/src/knobs.rs#L640-L658). A server setting can change them; that was not checked.

## Steps for Keith

Both queries only read. They were tried with convex-test on made-up rows, not in the dashboard.

1. Open the dashboard's Data page, the `⋮` menu, then "Custom query" ([Convex docs](https://docs.convex.dev/dashboard/deployments/data#writing-custom-queries)).
2. In the template, replace only the lines inside `handler: async (ctx) => { ... }` with a query. Keep the rest. Red underlining should not stop the run.
3. Click "Run Custom Query". For the next run, put the returned `next` value into `cursor`, in quotes.

**Query 1: size of the 200 newest Sources.** 20 runs; stop earlier if `rows` is below 10.

```js
const cursor = null;
const page = await ctx.db
  .query("sources")
  .order("desc")
  .paginate({ numItems: 10, cursor });
const sizes = page.page.map((row) => JSON.stringify(row).length);
return {
  rows: sizes.length,
  total: sizes.reduce((a, b) => a + b, 0),
  largest: Math.max(0, ...sizes),
  next: page.continueCursor,
};
```

Add up `total`. Once the sum passes **2.4 MB** you can stop: with 6 MB added, that is over half the limit. `total` counts characters, not bytes. The real size can be higher: a little for English text, at most about three times.

**Query 2: concepts per domain.** Repeat until `done` is `true`: about 22 runs for the 5,444 concepts of July 2026, more now.

```js
const cursor = null;
const page = await ctx.db
  .query("concepts")
  .paginate({ numItems: 250, cursor });
const domains = {};
for (const row of page.page) {
  const count = (domains[row.domain ?? "none"] ??= [0, 0]);
  count[0]++;
  if (row.embedding) count[1]++;
}
return { domains, done: page.isDone, next: page.continueCursor };
```

Each run counts only its own page and shows `[rows, rows with an embedding]` for each domain. Add up both numbers of each domain over all runs. The size is about 14,682 bytes for each row with an embedding plus 807 for each row without. If all domains together stay under 8.4 MB, every sector is under half the limit.

For a sector, add its domains and `general`. The `conceptDomains` table shows a domain's sector in `sectorMapping`.

- **No `sectorMapping`:** add the domain to every sector. That can only make a total too high. If only this puts a sector over half the limit, look up the real sector in `inferDisplaySectorFromDomain` (`convex/shared/domainMappings.ts`).
- **Not in the table:** leave the domain out, because the query does not read it. The exceptions are `mathematics`, `acoustics`, `tuning`, `theory`, `psychoacoustics`, `geometry`, `production` and `instrument`: add those to every sector too.

| Result | Bytes | Share of 16 MiB | Date |
|---|---|---|---|
| Query 1, plus 6 MB | _missing_ | _missing_ | |
| Query 2, largest sector with `general` | _missing_ | _missing_ | |

The [Health page](https://docs.convex.dev/dashboard/deployments/health) can also list functions that read too many bytes (not checked for a self-hosted dashboard).

## What to do with the result

- **Both under 50%:** record the numbers here and check again in three months.
- **Either over 50%:** write a fix plan now. For Sources, 50% is an average of only 12 KB.
- **Sources between 40% and 50%:** treat as over 50%, because `total` can be too low.

Possible fixes. All but the last need room in `convex/schema.ts`, which has 9 free bytes under the file size check.

- **Concepts, new index** on domain and mention count: the query reads only the 24 rows per domain it may show. Cost: one more index.
- **Concepts, embeddings in their own table.** Cost: a data migration, and changes to vector search and all embedding code.
- **Sources, a small table for the atlas.** Cost: every Source change must update it, plus a backfill.
- **Sources, a byte budget in the loop,** as `listCurrentExtractions` has. Cost: fewer than 200 Sources when texts are long.
