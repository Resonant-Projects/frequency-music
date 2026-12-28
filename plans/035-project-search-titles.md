# Plan 035: Use title projections for global search

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is not a final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md`, unless the dispatcher owns it.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- convex/searchTitles.ts convex/_generated/api.d.ts harness/modules.ts harness/searchTitles.harness.test.ts web/src/components/site-search-results.tsx web/src/lib/search-titles.ts web/src/lib/search-titles.test.ts web/tests/ui/search-fixture.tsx web/tests/ui/search.spec.ts scripts/lib/wave2-deployment-coverage.ts plans/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: MED
- **Depends on**: none. CI already runs the web unit tests. Land [029](./029-run-web-unit-tests.md) first if both are open, so the local gate runs them too
- **Category**: perf
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `1aeaac7a`, 2026-12-25. Excerpts use this revision.
- **Initial status**: TODO. The index tracks execution.

## Why this matters

After two characters the global palette subscribes to an atlas query and a full composition list. A cold search away from the atlas can incur up to 200 Source edge-range lookups for placement data that never decides a title match. A smaller result removes these lookups and sends fewer bytes to the browser. It still reads the underlying Source documents.

## Current state

`web/src/components/site-search-results.tsx` debounces indexed concepts separately. It subscribes to the following datasets once search is active:

`web/src/components/site-search-results.tsx:24-36`

```tsx
  const active = () => query().length >= 2;
  const concepts = createQueryWithStatus(api.graph.searchConcepts, () => {
    const debounced = term();
    return debounced.length >= 2 && debounced === query()
      ? { query: debounced, limit: 20 }
      : "skip";
  });
  const pipeline = createQueryWithStatus(api.dashboard.pipelineItems, () =>
    active() ? {} : "skip",
  );
  const compositions = createQueryWithStatus(api.compositions.list, () =>
    active() ? { limit: 100 } : "skip",
  );
```

`convex/dashboard.ts:578-583`

```ts
    const [sources, extractions, hypotheses, recipes] = await Promise.all([
      ctx.db.query("sources").order("desc").take(200),
      listCurrentExtractions(ctx.db, 100),
      ctx.db.query("hypotheses").order("desc").take(100),
      ctx.db.query("recipes").order("desc").take(100),
    ]);
```

`convex/dashboard.ts:584-587` calls `sourceMentionNames` for every sampled Source. The indexed edge lookup now lives in `convex/atlasMentionRelations.ts:6-17`. `convex/compositions.ts:43-56` returns full records newest first. Preserve the exact extraction title fallback in `web/src/lib/knowledge-atlas.ts`:

`web/src/lib/knowledge-atlas.ts:133-141`

```ts
  for (const extraction of pipeline?.extractions ?? []) {
    const id = atlasId("extraction", extraction._id);
    const source = nodes.get(atlasId("source", extraction.sourceId));
    nodes.set(id, {
      id,
      recordId: extraction._id,
      title: `Extraction: ${source?.title ?? (extraction.topics.slice(0, 2).join(", ") || "research claims")}`,
      kind: "extraction",
      domain: itemSector(extraction.topics, conceptSectors),
```

`AuthGate` wraps the shell that renders `SiteSearch` (`web/src/router.tsx:131-180`). Use the gated query convention in `convex/readerQuery.ts:23-30` for that path. In developer and verification builds with `VITE_AUTH_BYPASS=1`, `web/src/main.tsx:40-55` mounts no Clerk adapter. The current queries work without a token. New reader queries with empty arguments would reject that caller. Keep the existing search path in that mode.

`web/src/routes/zodiac-3d.tsx:390-396` retains the selected node when it falls outside the sample. Its domain matters to the domain filter at lines 243-251. The current palette calls `buildAtlas` with an empty sector map, so it uses the topic fallback in `web/src/lib/item-sectors.ts`. A Source can get its only placement clue from a recorded concept.

The typed API and offline module map both need an entry for a new registered module. Match the existing pattern:

`convex/_generated/api.d.ts:42`

```ts
import type * as dashboard from "../dashboard.js";
```

`convex/_generated/api.d.ts:161`

```ts
  dashboard: typeof dashboard;
```

`harness/modules.ts:39`

```ts
  "./dashboard.ts": () => import("../convex/dashboard"),
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test harness/searchTitles.harness.test.ts convex/publicQueryAuth.test.ts` | All suites pass |
| Focused tests | `(cd web && APP_ENV=test vp test src/lib/search-titles.test.ts)` | Same |
| Browser test | `(cd web && vpx playwright test -c playwright.ui.config.ts search --workers=1)` | Passes after the fix. CI runs it in the `web` job |
| Typecheck | `vp run typecheck:scripts && vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

The browser test needs generated styles and Chromium. Run `(cd web && vpx panda codegen && vpx panda cssgen && vpx playwright install chromium)` once. `APP_ENV=test vp run verify` does not run this test.

## Scope

Only modify the files below and your status row in `plans/README.md`. Keep new files under 20,000 bytes. Never raise or bypass the size baseline.

- `convex/searchTitles.ts`: create.
- `convex/_generated/api.d.ts`: existing.
- `harness/modules.ts`: existing.
- `harness/searchTitles.harness.test.ts`: create.
- `web/src/components/site-search-results.tsx`: existing.
- `web/src/lib/search-titles.ts`: create.
- `web/src/lib/search-titles.test.ts`: create.
- `web/tests/ui/search-fixture.tsx`, `web/tests/ui/search.spec.ts`: existing.
- `docs/feature-map/apis.md`: a row for the new module and the counts on line 7. Match the counts in `docs/feature-map.md` and `docs/feature-map/surfaces.md`, and correct the A03 row in `docs/feature-map/access.md`.
- `scripts/lib/wave2-deployment-coverage.ts` and its test: only the registration in step 3.

### Out of scope and constraints

Do not add `--environment node` to a web test command: it selects the server build of Solid. Do not modify `pipelineItems`, `compositions.list`, the atlas, indexing, auth policy or query allowlist. Preserve each result group's limit, sorting, distinct IDs, keyboard navigation, selection and status messages. Avoid combining independent composition and research failures. No new dependencies, generated runtime changes or live codegen.

## Git workflow

Use the assigned branch or `advisor/035-project-search-titles`. If asked to commit, use a subject such as `perf(web): use title projections for global search`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Pin the current title and navigation rules

Create `web/src/lib/search-titles.test.ts` using the fixture pattern in `web/src/lib/knowledge-atlas.test.ts:17-45`. Include `canShowMentions` in sampled Source fixtures for the current Atlas contract. Omit that flag from search results. Build the expected records with the existing `buildAtlas`, including the static domain nodes, and assert explicit IDs, title strings, kinds, statuses and order. Cover a missing Source, an untitled sampled Source and a title containing punctuation. Pin the empty-topic fallback `Extraction: research claims` and the sampled untitled fallback `Extraction: Untitled source`. Test a term shared by a domain and a concept, a concept returned without a title match, and duplicate titles with distinct IDs. Keep all returned concepts and only title matches for other kinds. Sort title matches first, preserving input order within ties, then cap at 40. Check that the domain still appears before a matching concept, even when the research subscription has not resolved.

The match filter, the sort and the cap are not in `buildAtlas`. They are in the component (`web/src/components/site-search-results.tsx:46-60`). Repeat those three operations in a small function inside the test for now. In step 3, move them to `web/src/lib/search-titles.ts` and point the test at that export.

**Verify.** `(cd web && APP_ENV=test vp test src/lib/search-titles.test.ts)` passes against the existing graph builder without importing UI or starting WebGL.

### 2. Add two title queries and one selected Source lookup

Create `convex/searchTitles.ts` with `readerQuery` exports `research` and `compositions`, each with empty caller args and explicit `v` return validators. Add the `searchTitles` type import and module-property entry in `convex/_generated/api.d.ts` and the matching loader in `harness/modules.ts` by hand. Do not modify `api.js`.

For research use the same four ordered inputs as the dashboard snippet. Reuse `listCurrentExtractions(ctx.db, 100)` from `convex/extractions.ts:72-127` rather than a table scan or an unfiltered latest sample. Return IDs, titles and existing status where used. Keep Source topics, extraction Source IDs and topics, and hypothesis concepts for placement. Only the first two extraction topics contribute to title fallback. For compositions keep the separate newest 100 rows and return only `_id` and title. Neither list reads edges or returns bodies, linked concept names, embeddings, claims or recipe parameters. Put the read logic in ordinary typed functions taking a database reader so tests can count table accesses. Use `harness/searchTitles.harness.test.ts` with signed-in fixtures based on `harness/dashboard.harness.test.ts:366-404` and a rejecting anonymous call.

In the same module add a separate `readerQuery` named `sourcePlacement` for one `v.id("sources")`. Load the Source and apply the same visibility rule as `sourceMentionRelations` in `convex/atlasMentionRelations.ts:20-25`. Return `null` for a missing Source or when `canReadAtlasRecord(await resolveWorkbenchScope(ctx), source)` is false. In either case, stop before reading edges. Import both checks from `convex/atlasVisibility.ts`. Only then call `sourceMentionNames(ctx, source._id)` and return the ordered names, capped at 32. Validate the result with `v.union(v.null(), v.array(v.string()))`. An empty array means an accessible Source has no recorded names. Never call this query while listing results or use placement data to grant link access.

Test the scope distinction with real local identities. A signed-in workbench reader can see private mentions under the existing Atlas policy. A service caller with an inert test secret and no signed-in identity passes the reader gate but has public Atlas scope. For that caller require names on a public Source and `null` on a private Source. Require the same `null` for a deleted Source. Count zero edge reads on both refusals. An anonymous caller without a secret must fail at the reader gate.

**Verify.** `APP_ENV=test vp test harness/searchTitles.harness.test.ts convex/publicQueryAuth.test.ts` and `vp run typecheck:scripts` exit 0. Assert exact returned keys, current-only extractions, ordering and caps. `rg -n 'pipelineItems|query\("edges"\)|\.collect\(' convex/searchTitles.ts` finds no matches.

### 3. Switch signed-in search and preserve selection

Put everything that needs a test in `web/src/lib/search-titles.ts`, without JSX: the mapping, the filter, sort and cap, the choice of query pair from a `bypass` boolean, and a function that activates a Source. That function takes its dependencies as arguments (`readPlacement`, `select`, `close`, `navigate` and `isCurrent`), so the web unit suite can test it with fakes and without a DOM. The component only connects them.

In that file, map the small research results to `AtlasNode` objects using `atlasId`, `recordId`, kind, title and optional status. Start with `SECTORS` from `web/src/lib/zodiac-data.ts` in their declared order. For each domain use `atlasId("domain", domain.id)`, its ID for both `recordId` and `domain`, its label for `title` and `kind: "domain"`. Follow those nodes with concepts and then the projected research records. Build the Source-title map with the same fallback as `buildAtlas`. Keep indexed concepts' real IDs, display names, canonical `conceptName: row.name`, mention counts and sectors. Map the existing concept query rows with `atlasId("concept", row._id)` and the same domain mapping as `buildAtlas`.

Use `itemSector` with an empty map for extraction topics and hypothesis concepts. Recipes keep no domain. For a Source use `sourceTopicNames` with the sampled extractions, the Source topics and the selected Source's ordered names, in that order. Pass the resulting names to `itemSector` with the same empty map.

On ordinary signed-in Source activation only, capture the selected row and its placement inputs, prevent the default same-tab navigation and read `sourcePlacement` once through `useConvexClient()` from `web/src/integrations/convex`. Compute the final domain before calling `navigation.select(node)`, closing the palette and navigating to `/`. Keep modified clicks and the link destination intact. Enter uses the same activation path. Ignore a late result after dismissal or a newer selection. Show a retryable error on lookup failure and the same unavailable message for either null result. Do not navigate on null. An empty array still permits navigation using the available topics. Do not wait on an extra lookup for other kinds.

Choose the query pair using the same build flag as `web/src/main.tsx`. Under `VITE_AUTH_BYPASS=1` keep `api.dashboard.pipelineItems`, `api.compositions.list`, `buildAtlas` and the existing synchronous selection. Skip all new reads. Never send a service secret. In the normal build use only `api.searchTitles.research` and `api.searchTitles.compositions` for the lists. Keep two stable `{}` subscriptions gated at two trimmed characters. Do not send the typed term with either. Preserve the 180 ms concept debounce, exclusion of stale concept results, page and essay groups, 40 research and 12 composition results, option IDs, highlighting, `navigation.select(node)` and composition detail link. Retain independent loading, partial results and failure messages.

The browser test asserts the exact queries, so it must change with them. In `web/tests/ui/search.spec.ts:39-43`, the expected calls become:

```ts
  const expected = [
    { name: "searchTitles:research", args: {} },
    { name: "searchTitles:compositions", args: {} },
    { name: "graph:searchConcepts", args: { query: "ab", limit: 20 } },
  ];
```

In `web/tests/ui/search-fixture.tsx:28`, return the empty research object for `searchTitles:research` in place of `dashboard:pipelineItems`. That build does not set `VITE_AUTH_BYPASS`, so it takes the signed-in path.

The deployment coverage test fails on a web call to a query that is neither deployed nor registered. Follow the `atlas-mentions` entries: after them add a `search-titles-035` group with the three queries, its ID in the test's group list, an assertion that the three calls are missing, and the calls in `candidateCalls`. Remove or change no existing assertion.

**Verify.** Both focused test commands, the browser test and `APP_ENV=test vp test scripts/lib/wave2-deployment-coverage.test.ts` pass. `vp run typecheck:web` exits 0. Use fake query and navigation clients in the web suite to assert that exactly one pair of list queries runs for each build mode. Under bypass, require composition and research results without a Clerk token and no calls to the new endpoints. A rejected normal read must never switch to the bypass path.

### 4. Prove the cost change and release order

Add a fixture with large unused body and composition fields. Compare serialized projection bytes with the existing results for exactly those inputs and assert fewer bytes. Instrument a test database adapter for the projection helpers and assert zero accesses to `edges` while listing titles. Count the single bounded lookup on Source activation separately. Measure the signed-in path only. Write in the 035 row of `plans/README.md` that the operator must release the registered backend queries before the web bundle switches. Do not deploy either here.

**Verify.** Both focused test commands pass. `APP_ENV=test vp test harness/dashboard.harness.test.ts` passes unchanged.

## Test plan

With a Source whose only placement clue is the concept name `resonance`, select it, remove it from the sample and verify the discovered node still appears under `wave`. Check competing topics, no placement, Enter, cancellation, retry and a newer selection during the lookup. Open a concept outside the sample with different canonical and display names. Require the existing sampled Source mention to remain visible after navigation.

With no research data, check a domain match, its `search-result-${encodeURIComponent("node:" + node.id)}` option ID and the full domain node passed to `navigation.select`. Keep the link to `/`. Cover case-insensitive matches, status and ID parity, empty input and group limits. Exercise 201 Sources and 101 compositions, reject anonymous calls to all three new queries and ensure none returns full rows.

## Done criteria

- [ ] The signed-in list queries perform zero edge reads in the fixture and return fewer bytes. Matching, ordering, limits and navigation IDs agree with the previous palette.
- [ ] All focused suites pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts.
- [ ] `git status --short` shows no unrelated edits. The staged size and whitespace checks exit 0.
- [ ] Update the 035 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the frozen-candidate `codex-first` review (`~/.agents/skills/codex-first`) unless the dispatcher does it. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if bypass search loses existing results, a selected record loses essential metadata, or module registration requires live code generation. Do not add an anonymous exception, ship a browser secret or fall back to the expensive query on every error.

## Maintenance notes

Review palette parity whenever atlas title rules or current-extraction semantics change. The result remains a bounded recent sample, not full-text archive search. Verify actual latency separately if the operator authorizes measurement.
