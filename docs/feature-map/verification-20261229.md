# Upkeep receipt, 2026-12-29

[Feature map](../feature-map.md) · [Surfaces](surfaces.md) · [Gaps](gaps.md)

Source `6587e262` (main after #445). Everything here ran locally. Nothing contacted production Convex, a provider or a paid service. Node 26.15.1, Bun 1.5.0, Playwright 1.66.1 and vite-plus 1.12.0 were used.

## Checks

These ran with `APP_ENV=test`. The steps of `vp run verify` first ran as separate commands, and each exited 0. The complete `vp run verify` and `vp run check:file-tokens --all` then ran on the committed documentation and exited 0. The pull request records the same two checks on the submitted commit.

| Step | Result |
| --- | --- |
| `format:check`, `lint:check`, `typecheck` | pass |
| `vp test convex scripts` | 188 files, 2,106 tests |
| `test:harness` | 28 files, 244 tests |
| `test:agent` | 48 files, 523 tests |
| `test:media` | 21 files, 153 tests |
| `(cd web && vp test)` | 9 files, 77 tests |
| `(cd web && vp test src/lib/rating.test.ts src/lib/query-args.test.ts src/integrations/convex/query.test.ts)` | 3 files, 22 tests |
| Web build in `verification` mode | pass, see [Command failures](#command-failures) |
| `python3 scripts/local-convex/test_control.py -v` | `Ran 22 tests`, `OK` |

The map rows that name a test file for 12-29 refer to these runs.

## Browser fixtures

The five suites ran in Chromium, one after another. The Firefox and WebKit projects in the Markdown config were not run.

| Suite | Result | Rows |
| --- | --- | --- |
| `playwright.ui.config.ts` | 54 passed: 14 Weekend Pick, 11 forms, 10 agent runs, 7 draft review, 5 intent binding, 4 intent review, 3 search | S12, S07, O01, S03, O04, A03 |
| `tests/listen` | 3 passed | M06 |
| `tests/auth` | 6 passed | A01 |
| `tests/feedback` `feedback.spec.ts` | 14 passed | M07, O04, M10 |
| `tests/markdown`, `--project chromium` | 4 passed | A04, S08 |

The UI suite had 24 tests in 5 files at `8b1efb76`, as the [12-22 receipt](verification-20261222.md) says. Playwright listed them again from that commit. Nine come from one `test(` call in a loop over the graph names; the other 15 are single calls.

## Command failures

Two commands in the skill had stopped working as written. Both put `--` between a `vp run` task and its options. Vite+ passes that `--` to the script, and `vp dev` and `vp build` then ignore what follows. The same commands passed on 12-22 with vite-plus 1.10; that the update to 1.12 ([#423](https://github.com/Resonant-Projects/frequency-music/pull/423)) caused it is an inference.

- **Guarded launch.** The helper runs `vp run dev -- --host 127.0.0.1 --port 51101 …`. The server started on port 4173, and Doctor waited for port 51101 until it was stopped. The helper is not fixed.
- **Web build.** `vp run build -- --mode verification` exits 0 without applying the mode. An added `--outDir` was ignored with the `--` and applied without it. The skill now omits the `--`. CI still has it.

A third problem depends on the order of the commands. `vp run verify` failed at `format:check` after the guarded journeys below: Biome followed the `.agents/skills/verify-frequency-music` symlink into the ignored evidence folder and reported six JSON files. It did not report them before those journeys. After the evidence was moved out of the checkout, the complete command exited 0. The skill now says to run `verify` first.

## Guarded offline journeys

Run `upkeep-20261229-shim` used a temporary `vp` wrapper that removes only the stray `--`. Doctor passed before the drives. Each driver result lists empty `pageErrors` and `externalRequests`, and cleanup confirmed that the server stopped. The archive and essay body screenshots were inspected; screenshots and traces stay local.

| Journey | Result | Rows |
| --- | --- | --- |
| `essays` | exit 0; 25 actions | A04 |
| `navigation` | exit 0; 9 actions | A02 |
| `search` | exit 0; 9 actions | A03 |

## Disposable local Convex

Each run used a fresh instance, and cleanup removed its container, volume, network and local credentials.

| Command after `python3 scripts/local-convex/control.py` | Result | Rows |
| --- | --- | --- |
| `run upkeep-20261229` | exit 0; 4 journeys passed with independent table reads | R01, R04, R07, S01, S04, M01–M03 |
| `run --role follower upkeep-20261229-f` | exit 0; 5 refusals passed | A01, O05 |
| `run --role none upkeep-20261229-n` | exit 0; 5 refusals passed | A01, O05 |
| `start`, `deploy`, `exercise`, `stop upkeep-20261229-s` | each exit 0; 4 journeys passed | same as the first run |

In both refusal runs the Ingest URL alert was again outside the viewport ([#421](https://github.com/Resonant-Projects/frequency-music/issues/421)).

## Inventory

A script compared current source with [surfaces.md](surfaces.md) and [apis.md](apis.md).

- 42 tables, 50 public modules, 255 declarations, 22 crons, 28 routes, nine worker graphs, five media job kinds and 413 essays. The counts and the per-module declarations match the map.
- Eight internal support modules were missing from the surface index and are now listed.
- Every relative link in the map and the skill resolves.
- The 11 open `grilling` issues are #189, #191–#199 and #258. Each is linked.

## Corrections carried over

- The 12-22 count of 24 UI tests is right and stays.
- R06 said that only failed recapture runs count toward the limit. The count is per Source, and an attempt that yields no text counts even when its run completes.
- The S08 text on Notion export was already replaced by [#402](https://github.com/Resonant-Projects/frequency-music/pull/402) and [#412](https://github.com/Resonant-Projects/frequency-music/pull/412). It was checked against `convex/weeklyNotion.ts` and `convex/notionPage.ts` and made more exact.

## Not verified

- No Weekend Pick run with a real model, and no answer saved from a browser. The production setting and run in the [plan ledger](../../plans/README.md) were not checked.
- No page was sent to Notion.
- The deployed backend and worker versions were not checked, and the agent and media images were not built.
- Hosted sign-in, real providers, audio delivery and `scripts/settle-stranded-failures.ts` were not exercised.
