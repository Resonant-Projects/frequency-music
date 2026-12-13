# Plan 034: Show recorded Source mentions in the atlas

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/dashboard.ts convex/graph.ts convex/atlasRelations.ts harness/atlasMentions.harness.test.ts web/src/lib/knowledge-atlas.ts web/src/lib/knowledge-atlas.test.ts web/src/lib/zodiac-types.ts web/src/routes/zodiac-3d.tsx plans/README.md` and `git status --short` first. Confirm 029 has landed in the checkout, not just in the ledger. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: [029](./029-run-web-unit-tests.md)
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

A Source can occupy a concept's sector yet show no connection to that concept. Placement and supported relationships have different meanings. A reader should be able to follow each loaded recorded mention, including a bounded selection of concepts outside the initial sample, without treating proximity or a classifier guess as evidence.

## Current state

`PRODUCT.md:19` says "Spatial grouping alone is not evidence of a relationship." `convex/dashboard.ts:581-604` returns up to 32 concept names per Source from actual `mentions` edges. These targets are canonical names, not document IDs. `web/src/lib/knowledge-atlas.ts` uses them indirectly for placement, but not for links:

`web/src/lib/knowledge-atlas.ts:117-124`

```ts
      recordId: source._id,
      title: source.title || "Untitled source",
      kind: "source",
      domain: itemSector(sourceTopics(source), conceptSectors),
      status: source.status,
    });
    tags(id, source.topics, "tagged with");
  }
```

`convex/dashboard.ts:942-949`

```ts
    for (const edge of [...edgesFrom, ...edgesTo]) {
      const isFrom =
        edge.fromType === args.itemType && edge.fromId === args.itemId;
      const otherId = isFrom ? edge.toId : edge.fromId;
      const otherType = isFrom ? edge.toType : edge.fromType;

      // Skip concept edges — those are shown via constellation
      if (otherType === "concept") continue;
```

`web/src/routes/zodiac-3d.tsx:172-246` merges newly visited nodes and edges into history. `convex/graph.ts:72-81` demonstrates resolving a name to an actual concept; `getConceptDetail` takes its document ID:

`convex/graph.ts:75-80`

```ts
    const normalized = args.name.toLowerCase().trim();
    const concept = await ctx.db
      .query("concepts")
      .withIndex("by_name", (q) => q.eq("name", normalized))
      .first();
    return concept ? leanConcept(concept) : null;
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test harness/atlasMentions.harness.test.ts harness/dashboard.harness.test.ts` | All named suites pass after the fix |
| Focused tests | `(cd web && APP_ENV=test vp test --environment node src/lib/knowledge-atlas.test.ts src/lib/item-sectors.test.ts)` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts && vp run typecheck:web` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/dashboard.ts`: existing, 31,248 bytes maximum at planning time.
- `convex/atlasRelations.ts`: create.
- `convex/graph.ts`: existing, 38,358 bytes maximum. Limit changes to concept-detail evidence and reuse the helper for grouping.
- `harness/atlasMentions.harness.test.ts`: create.
- `web/src/lib/knowledge-atlas.ts`: existing.
- `web/src/lib/knowledge-atlas.test.ts`: existing.
- `web/src/lib/zodiac-types.ts`: existing, add only the optional permission field.
- `web/src/routes/zodiac-3d.tsx`: existing, 25,027 bytes maximum at planning time.

### Out of scope and constraints

Require the web test gate in 029. Preserve existing `pipelineItems` fields and placement behavior, the two existing 30-edge reads for non-concept relationships, sector ordering, search, keyboard and non-WebGL navigation, selection history and every existing concept-detail field. Add only optional evidence to the linked Source rows. Do not create graph edges, fabricate IDs, load an entire domain, or expose embeddings. `dashboard.ts` has 35 spare bytes and the route has none. Extract cohesive code instead of raising limits.

## Git workflow

Use the assigned implementation branch or `advisor/034-show-recorded-atlas-mentions`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(web): show recorded Source mentions in the atlas`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Write both regressions

Add optional `canShowMentions` to `OrbitalSource` in `web/src/lib/zodiac-types.ts`. Extend `web/src/lib/knowledge-atlas.test.ts:245-264` with a sampled Tonnetz concept, `conceptNames: ["tonnetz"]`, `canShowMentions: true`, no Source topics and no sampled extraction. Assert a `mentions` edge and reverse reachability with `connectedIds`. In new `harness/atlasMentions.harness.test.ts` follow the seeds in `harness/dashboard.harness.test.ts:614-665`. As a signed-in reader, call `api.dashboard.itemRelations` for a private Source with a recorded mention, a concept row and unrelated edges. Require a concept result with the row ID and display name.

**Verify.** `APP_ENV=test vp test harness/atlasMentions.harness.test.ts harness/dashboard.harness.test.ts` and `(cd web && APP_ENV=test vp test --environment node src/lib/knowledge-atlas.test.ts src/lib/item-sectors.test.ts)`. Run both commands independently. Each new case fails on a missing relationship, not a missing module.

### 2. Render only recorded in-sample mentions

In `buildAtlas` call `tags(id, source.conceptNames, "mentions")` only when `source.canShowMentions === true`. Test false and missing permission. Keep existing explicit Source tags. Keep `sourceTopicNames` for placement only. Never turn the union of inferred or extraction topics into a Source mention. Add `mentions` and `mentioned by` to the existing forward and inverse label handling. Keep distinct explicit relationships distinct. Let `mergeAtlas` deduplicate identical directed triples.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src/lib/knowledge-atlas.test.ts src/lib/item-sectors.test.ts)` passes. Changing only a sector must not add a link.

### 3. Resolve off-sample targets for the selected Source

Move the `itemRelations` handler logic into an unregistered `convex/atlasRelations.ts` helper with typed database access. Keep the registered query and return validator in `dashboard.ts`. Share the existing 32-name bound and exact `by_source_concept_projection` lookup with `pipelineItems` by moving that lookup into the helper. Preserve its ordering and both manual and automatic mentions. Do not add a concept document read per sampled Source.

Apply the workbench rule in `convex/graph.ts:34-41,1053,1103-1110`. Read `ctx.auth.getUserIdentity()` once per query. A signed-in reader can follow private links. Anonymous readers may see new links only for a Source with `visibility === "public"`. Return this decision as `canShowMentions` on sampled Sources in `pipelineItems` and its validator. Use the rows already loaded. Preserve `conceptNames` for existing placement. Do not rely on the client flag to authorize a query.

In `itemRelations`, only in the new Source branch, normalize `itemId` for `sources`, load that Source and check the same rule before reading its mentions. An invalid, missing or inaccessible Source contributes no concept rows. For a visible Source resolve the bounded distinct names with `concepts.by_name`. Skip dangling targets. Return `{ type: "concept", id: concept._id, title: concept.displayName, relationship: "mentions" }` plus optional canonical name, domain and mention count fields populated for concept nodes. Extend the validator accordingly. Leave the generic edge loop's concept exclusion in place so it cannot leak a canonical name as a document ID. Keep old non-concept rows unchanged.

**Verify.** `APP_ENV=test vp test harness/atlasMentions.harness.test.ts harness/dashboard.harness.test.ts` and `vp run typecheck:scripts` exit 0. Assert no new concept result for anonymous private or follower-only reads, a matching result for anonymous public and signed-in private reads, and matching permissions in the sampled projection. Check invalid and deleted IDs. Test a mention after 30 unrelated edges and more than 32 mentions. Return no more than 32 concept results.

### 4. Make the inspector follow the resolved concept

Extract the route's relation-to-node conversion into a typed pure helper in `web/src/lib/knowledge-atlas.ts`. Use `atlasId`, `recordId`, `inferDisplaySectorFromDomain` and `mentions` count for resolved concepts. Keep real Source-to-concept direction. When combining the reverse concept-detail path's generic `linked research` entry with an explicit mention for the same pair, prefer the specific label once. Preserve other relationship labels and generic links without a recorded mention. Keep `untrack(selected)`, query version checks, Back history and the prerequisite retry behavior.

The current route adds links only when `additions.length` is positive. On each successful relations result for the active Source, replace that Source's cached outgoing `mentions` edges with its current set, even for an empty array. Do not treat loading, error or a skipped query as a successful removal. Hide links without current permission even if cached. Keep discovered nodes for Back and preserve unrelated edges. Keep the canonical concept name with the discovery, separate from its display title.

When merging, use the live `pipelineItems` projection for every sampled Source, even after selection changes. For #314, require both `canShowMentions === true` and the target's presence in the live normalized `conceptNames`. A missing or false permission invalidates cached mentions and generic Source-concept links in both directions, even when the names have not changed. Do not suppress an independently permitted generic link merely because the name left the mention list. Do not infer removal from the target being outside the sampled concepts.

For off-sample Sources, show these links only while a successful live result authorizes them. Require a matching current mention in the active Source's `itemRelations` or a matching Source in the active concept's filtered `linkedSources`. An empty result is not evidence of access. For off-sample generic links rely only on the active concept detail. Hide unsupported links on selection change, loss of live coverage, or a Source leaving the sample. Restore them from fresh permitted data on return. Invalidate on removal from a live result. Keep the nodes for Back, not a permanent permission grant. Clear private discoveries on sign-out or identity change.

For #311, retain evidence for an independent link before collapsing duplicates. In `convex/graph.ts:973-1059`, `readConceptDetail` currently groups all edge types into one Source ID. Move the existing grouping loop into `convex/atlasRelations.ts`. From the same bounded edges, mark IDs with support other than a Source-to-concept `mentions` edge. Return optional `hasIndependentLink` on each visible linked Source and extend the shared detail validator. Keep both visibility checks and caps. Do not add reads. Test a mention alone, a second relationship, a reversed edge and inaccessible Sources through both detail queries.

Replace each concept's cached evidence on every successful detail refresh, even an empty one. Prefer the specific mention label while present. If a mention disappears while access remains valid, restore the generic label only for an independently supported pair. No second visit is necessary. With only mention evidence, remove both directions. Treat a missing evidence flag as unknown, never affirmative. Preserve distinct explicit edges. Keep this logic in the pure helper. If another change has already added equivalent evidence, use it instead of adding a second field.

**Verify.** `APP_ENV=test vp test harness/atlasMentions.harness.test.ts harness/dashboard.harness.test.ts` and `(cd web && APP_ENV=test vp test --environment node src/lib/knowledge-atlas.test.ts src/lib/item-sectors.test.ts)`. `vp run typecheck:web` exits 0. Run `APP_ENV=test vp test harness/graph.harness.test.ts` too. `wc -c convex/dashboard.ts convex/graph.ts web/src/routes/zodiac-3d.tsx` stays at or below 31,248, 38,358 and 25,027 bytes respectively.

## Test plan

Add cases for manual and automatic edges, normalized names, unknown targets, duplicate edges, an off-sample concept discovered first via a Source, and the reverse visit. Assert the same `concept:<document ID>` is selectable, its label is directional, and a generic reverse result does not duplicate it. Feed the helper a successful off-sample mention followed by an empty result for that Source. Confirm the mention disappears while the node, other Sources' edges and Back history remain. Also select a different node, refresh the first sampled Source with an empty `conceptNames` list and assert `mergeAtlas` cannot restore its former mention.

Visit both endpoints before removal and assert neither `mentions` nor `linked research` survives when the mention was the only support. Repeat for a sampled Source with an independent edge visible only through concept detail. Leave the concept, remove the mention while the Source is selected and require one generic link without revisiting the concept. Refresh detail without that independent edge and require it to disappear.

As an anonymous reader, cache a sampled mention without opening its concept. Select another record and change only the Source's visibility to private. With unchanged names, neither direction may survive. Repeat off-sample while selected, after navigating away, and on Back. Require a fresh permission check before showing the link again. Verify unchanged topic tags and no invented mentions for shared sectors or extraction-only topics. Keep the existing dashboard cap and sector tests green.

## Done criteria

- [ ] An in-sample and off-sample recorded mention each resolve to a real concept ID. The two endpoints share one specific relationship and an unrelated sector adds none.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 034 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if recorded targets no longer use canonical names, a new public endpoint is needed, or a correct link requires unbounded reads. Do not substitute a concept name for a document ID or relax query access rules.

## Maintenance notes

The 32-name sample is a bound, not a complete archive count. Review any future change to graph reconciliation against both the base graph and selected-item projection. Avoid joining concept documents into the global sample.
