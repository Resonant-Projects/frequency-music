# Upkeep receipt, 2026-12-22

[Feature map](../feature-map.md) · [Surfaces](surfaces.md) · [Gaps](gaps.md)

Source `8b1efb76` (main after #367). Everything here ran locally. Nothing contacted production Convex, a provider or a paid service. No feature status changed. Node 26.15.1, Bun 1.5.0 and Playwright 1.65.1 were used.

## Focused tests

These ran with `APP_ENV=test`.

| Command | Result | Rows |
| --- | --- | --- |
| `vp test convex/scoutRecapture.test.ts convex/scoutRecaptureOperator.test.ts convex/scoutWrites.test.ts convex/agentToolRegistry.test.ts convex/publicQueryAuth.test.ts scripts/workflow-hardening.test.ts` | exit 0; 6 files, 46 tests | R06, O03, O05, O07 |
| `(cd agent && vp test tests/source-scout.test.ts tests/source-scout-identity.test.ts tests/source-scout-recapture.test.ts tests/worker-graph-input.test.ts tests/worker-signal.test.ts)` | exit 0; 5 files, 73 tests | R06, O07 |
| `(cd web && vp test src/lib/rating.test.ts src/lib/query-args.test.ts src/integrations/convex/query.test.ts)` | exit 0; 3 files, 20 tests | M03, M06 |
| `(cd web && vp test)` | exit 0; 8 files, 49 tests | web |
| `python3 scripts/local-convex/test_control.py -v` | exit 0; `Ran 22 tests`, `OK` | skill |

## Aggregate checks

The steps of `vp run verify` ran as separate commands, and each exited 0.

| Step | Result |
| --- | --- |
| `format:check`, `lint:check`, `typecheck` | pass; existing warnings only |
| `vp test convex scripts` | 169 files, 1,853 tests |
| `test:harness` | 27 files, 234 tests |
| `test:agent` | 48 files, 494 tests |
| `test:media` | 21 files, 153 tests |
| Web build in `verification` mode | pass |

## Browser fixtures

The five suites ran in Chromium, one after another. The Firefox and WebKit projects in the Markdown config were not run.

| Suite | Result | Rows |
| --- | --- | --- |
| `playwright.ui.config.ts` | 24 passed | A02, A03, O01, O04, S03 |
| `tests/listen` | 3 passed | M06 |
| `tests/auth` | 6 passed | A01 |
| `tests/feedback` `feedback.spec.ts` | 14 passed | M07, O04, M10 |
| `tests/markdown`, `--project chromium` | 4 passed | A04, S08 |

## Guarded offline journeys

Run `upkeep-20261222`, through the [skill](../../.agents/skills/verify-frequency/SKILL.md) commands. Doctor passed before the drives. No page errors or external requests occurred, and cleanup confirmed that the server stopped. The archive and essay body screenshots were inspected; screenshots and traces stay local.

| Journey | Result | Rows |
| --- | --- | --- |
| `essays` | exit 0; 25 actions | A04 |
| `navigation` | exit 0; 9 actions | A02 |
| `search` | exit 0; 9 actions | A03 |

## Disposable local Convex

Each run used a fresh instance, and cleanup removed its container, volume, network and local credentials.

| Command | Result | Rows |
| --- | --- | --- |
| `python3 scripts/local-convex/control.py run upkeep-20261222` | exit 0; 4 journeys passed with independent table reads | R01, R04, R07, S01, S04, M01–M03 |
| `python3 scripts/local-convex/control.py run --role follower upkeep-20261222-f` | exit 0; 5 refusals passed | A01, O05 |

## Inventory

A script compared current source with [surfaces.md](surfaces.md) and [apis.md](apis.md).

- 47 public modules and 251 declarations. The one addition is `scoutRecapture.rearmScoutRecapture` (#367).
- 22 crons. The one addition is `enqueue-source-scout-recapture` (#367).
- 41 tables, 28 routes, nine worker graphs, five media job kinds and 413 essays, all unchanged.
- Every relative link in the map and the skill resolves.
- The 11 open `grilling` issues are #189, #191–#199 and #258. Each is linked from the index and the gap ledger, and none closed since 2026-12-15.

## Source findings

- #350 removed two unused validators and #363 made `convex/fabric.ts` import `fetchWithTimeout` from `convex/ingest.ts`. The map named none of the removed symbols.
- #359 removed the web app's own Convex action, auth, client, mutation and provider files. The map linked none of them. Its links to `query.ts` and the Clerk provider still resolve.
- The skill and the map had no pinned-Bun or Node-worker statement to correct. The current Bun and worker facts are now in O07.
- #367 does not change the operator recovery mutations in R07.
- [Plan 029](../../plans/029-run-web-unit-tests.md) is half shipped. CI runs the web unit tests since #352, and `verify` does not. `plans/README.md` still lists the plan as TODO.
- The [research anchors](research-anchors.md) moved out of `research.md`, which had 213 bytes left under the file-size limit.

## Not verified

- No scheduled or live recapture run was observed. The deployed backend and worker versions were not checked.
- The agent and media images were not built.
- Hosted sign-in, real providers, audio delivery and the open Markdown parser issues (#353, #354, #356, #358) were not exercised.
