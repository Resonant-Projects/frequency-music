# Upkeep receipt, 2026-12-15

[Feature map](../feature-map.md) · [Surfaces](surfaces.md) · [Gaps](gaps.md)

Source `0701052d` (main after #341). Everything here ran locally. Nothing contacted production Convex, a provider or a paid service. The browser and persisted local UI journeys were not rerun, so no feature status changed.

## Tests run in this pass

Root, harness and agent commands ran with `APP_ENV=test`.

| Command | Result | Rows |
| --- | --- | --- |
| `vp test convex/externalSourceText.test.ts convex/sourceTextWriters.test.ts convex/sourceTextPassages.test.ts convex/shared/sourceIdentity.test.ts convex/shared/passageSelection.test.ts convex/passageSearch.test.ts convex/weeklyBriefs.test.ts scripts/lib/convexClient.test.ts scripts/lib/convexClient.varlock.test.ts` | exit 0; 9 files, 85 tests | R01, R02, R05, R07, R14, S08 |
| `vp test harness/graph.harness.test.ts harness/dashboard.harness.test.ts harness/weeklyBriefs.harness.test.ts` | exit 0; 3 files, 13 tests | R11, S08 |
| `(cd agent && vp test tests/source-scout-identity.test.ts tests/search-tool-aliases.test.ts)` | exit 0; 2 files, 19 tests | R06 |
| `(cd web && vp test --environment node src/lib/knowledge-atlas.test.ts)` | exit 0; 1 file, 14 tests | R11 |
| `python3 scripts/local-convex/test_control.py -v` | exit 0; `Ran 22 tests`, `OK` | skill |

`test_control.py` prints JSON objects with `"status": "fail"`. They are the simulated Docker failures that its tests assert on.

## Skill commands

`--help` exits 0 for both helpers, and every subcommand in the [skill](../../.agents/skills/verify-frequency/SKILL.md) exists, so the skill is unchanged.

```text
.agents/skills/verify-frequency/scripts/control.py  {launch,doctor,drive,cleanup} run_id [{essays,navigation,search,ingest}]
scripts/local-convex/control.py                     [--role {admin,follower,none}] {start,deploy,exercise,stop,run} run_id
```

## Inventory

A script matched `export const … = (query|readerQuery|mutation|action)(` in non-test `convex/*.ts` files and compared the names with [apis.md](apis.md).

- 46 modules and 250 declarations, with no name differences. The earlier 249 predates `dashboard.hasAtlasMention` (#321).
- 41 tables, 28 routes, 21 crons, nine worker graphs and five media job kinds, all unchanged.
- `atlasMentionRelations`, `atlasVisibility`, `conceptProjection`, `externalSource` and `sourceTextStore` each have zero public or internal Convex function exports.

## Source findings

- The direct `ctx.db` patches and inserts on `sources` outside `sourceTextStore.ts` were listed and inspected. None writes `rawText`, `transcript` or `rawTextSha256`.
- `stripTrailingFencedBlock` and the 100-block slice are still in `convex/weeklyBriefs.ts`, so the export parts of plans 027 and 031 have not shipped.
- `startSingleSourceExtraction` starts `extractSourceWorkflow`, which still returns without extracting when the Source has no `rawText` or fewer than 100 characters of it (plan 028).
- The map and the skill do not describe operator-script environment setup, so #341 needed no operations edit.
