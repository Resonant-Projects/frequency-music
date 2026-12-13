# Plan 034: Show recorded Source mentions in the atlas

> **Completed.** [#321](https://github.com/Resonant-Projects/frequency-music/pull/321) shipped the relationship queries and Atlas changes on main. Use the checks below to verify a suspected regression.
>
> **Drift check.** Run `git diff --stat d673fafa..HEAD -- convex/atlasMentionRelations.ts convex/atlasVisibility.ts convex/shared/atlasMentions.ts convex/dashboard.ts convex/graph.ts web/src/lib/atlas-discoveries.ts web/src/lib/knowledge-atlas.ts web/src/routes/zodiac-3d.tsx` before comparing current behavior with this record.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Rechecked at**: commit `d673fafa`, 2026-12-13. Excerpts use this revision.
- **Status**: DONE, 2026-12-13. Verified locally against the merged code.

## Why this matters

At the audit revision, a Source with recorded mentions but no topics could appear in a concept's sector without a link to the concept. Readers can now follow recorded links, including concepts outside the initial sample. Spatial grouping alone supplies no evidence of a relationship.

## Current state

`convex/dashboard.ts:583-596` supplies concept names for placement and a separate visibility flag for links. The Atlas keeps recorded mentions distinct from topic tags.

`web/src/lib/knowledge-atlas.ts:126-131`

```ts
      permittedMentionNames: source.canShowMentions
        ? (source.conceptNames ?? [])
        : [],
    });
    if (source.canShowMentions) tags(id, source.conceptNames, "mentions");
    tags(id, source.topics, "tagged with");
```

For a selected Source, `convex/dashboard.ts:974-976` adds relationships from `convex/atlasMentionRelations.ts:6-46`. The helper checks access, reads up to 32 recorded mentions and resolves canonical names to concept IDs and titles. `convex/graph.ts:1015-1053` keeps separate labels for mentions and other links on the concept side. Concept detail scans at most 20 edges. Both limits live in `convex/shared/atlasMentions.ts`.

A bounded sample can leave a pair undecided. The route uses a live lookup for those pairs and clears discoveries and history when the user changes. See `web/src/routes/zodiac-3d.tsx:178-232` and `web/src/lib/knowledge-atlas.ts:180-221`. The lookup checks Source visibility and the exact edge identity.

`convex/dashboard.ts:1029-1033`

```ts
export const hasAtlasMention = query({
  args: { sourceId: v.id("sources"), conceptId: v.id("concepts") },
  returns: v.boolean(),
  handler: readMention,
});
```

## Commands you will need

Run the commands below from the repository root with the root and web packages installed. Both use local fixtures. No credentials, browser or deployment are required.

## Scope

Verification only. The separate CI change in 029 still needs to run the web suites automatically. Plan 030 covers the inspector Retry button. Plan 035 changes search and leaves the relationship queries in place.

## Git workflow

No implementation branch or commit is needed for 034. If a regression reproduces, record the failing revision and fixture before proposing a separate fix.

## Steps

### 1. Check access and query limits

Compare anonymous and signed-in concept details, sampled permissions and selected Source results. Deleting a mention must make the exact lookup return false. Keep the query in the deployment inventory.

**Verify.** `APP_ENV=test vp test harness/graph.harness.test.ts harness/dashboard.harness.test.ts scripts/lib/wave2-deployment-coverage.test.ts` passed 27 tests across three files.

### 2. Check the displayed relationships

Check Sources without topics, independent links, removed mentions and visibility changes. A pair outside the sample needs positive confirmation before its mention is shown.

**Verify.** `(cd web && APP_ENV=test vp test --environment node src/lib/knowledge-atlas.test.ts src/lib/item-sectors.test.ts)` passed 25 tests across two files.

## Test plan

The access fixtures start in `harness/graph.harness.test.ts:7-108`. The Atlas cases in `web/src/lib/knowledge-atlas.test.ts:303-398` exercise the graph helpers.

For [#324](https://github.com/Resonant-Projects/frequency-music/issues/324), an additional offline check selected a concept with a Source outside the sample. Pass both `mentions` and `linked research` through `atlasDiscoveries` and `refreshAtlasEdges`. Call `mergeAtlas` with the mention confirmed. Then refresh with only `linked research` and an empty confirmation set. The first result contained both links. The second retained only the independent link. This exercised the helpers directly. It did not exercise a browser session.

## Done criteria

- [x] A permitted recorded mention can connect a Source to a concept without a topic tag.
- [x] Selected Sources can resolve concepts outside the initial sample within the lookup limit.
- [x] Visibility and exact-pair checks govern discovered mentions. Independent evidence retains its own label.
- [x] The five local suites above passed on December 13. No deployment was performed for this check.

## STOP conditions

If a check fails, isolate the failing case before reopening the work. Do not infer a missing edge from a capped result or expose private links to make a fixture pass. Keep all verification offline.

## Maintenance notes

When changing the limits or relationship labels, rerun both groups. Keep exact-pair verification independent of the inspector's Retry signal.
