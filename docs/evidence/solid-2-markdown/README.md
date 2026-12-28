# Solid 1 Markdown comparison

The production builds compare baseline `bfa044aa` with the TanStack implementation at `a80abb70`. Both ran on loopback with the app's local auth bypass and a blocked Convex connection.

[Desktop, 1440 × 900](desktop.jpg) · [Mobile, 390 × 844](mobile.jpg)

Both screenshots show the same passage of [The Symmetry Tax](../../essays/the-symmetry-tax.md). The mobile comparison includes the last columns after horizontal scrolling within the table.

## Rendering

The browser suite rendered all 413 checked-in essay bodies through the mounted Solid component in Chromium, Firefox and WebKit. It covered 32 tables across 25 essays, all 404 internal link destinations and 573 literal citation markers across 40 essays. An offline comparison against the prior renderer found equal normalized prose outside the table passages and equal content across 778 inline and block code elements.

The Weekly Turn fixture covers both hard-break forms, soft breaks, nested lists, literal task markers, code, reference links, standalone autolinks, images, inert HTML and literal angle-bracket notation. The same mounted component also switches between real essays and empty content. The regression for [The Topology of Time](../../essays/the-topology-of-time.md) checks both tildes. The fixture also checks a long run of unmatched emphasis markers and unknown named character references.

The version-pinned Bun patch retains existing Markdown behavior where the published parser differs. It handles the syntax before Solid renders it. The test browser opens the actual essay and archive routes on both builds. Hosted sign-in, live Convex content and the wider Solid 2 migration were outside this verification.

## Size and reading time

| Measure | Baseline | TanStack |
| --- | ---: | ---: |
| Initial JavaScript, gzip bytes | 472,753 | 444,300 |
| Parser and renderer, gzip bytes | | 9,224 |

The initial JavaScript decreased by 6.0%. The parser and renderer landed at 9.01 KiB. That measurement uses a minified Vite library build of the Markdown component with the Solid runtime, the shared Panda CSS helper and shared focus styles externalized. It includes the parser patch and the renderer's style declarations. Both measurements use `gzip -9nc`.

| Browser | Cold essay, baseline | Cold essay, TanStack | Archive to essay, baseline | Archive to essay, TanStack |
| --- | ---: | ---: | ---: | ---: |
| Chromium | 217.1 ms | 201.3 ms | 57.1 ms | 34 ms |
| Firefox | 225 ms | 207 ms | 43 ms | 24 ms |
| WebKit | 244 ms | 202 ms | 39 ms | 26 ms |

These are local medians from 11 runs per build per engine. Runs alternate build order in fresh browser contexts at 1440 × 900. Cold time runs from navigation start to the rendered essay paragraph. Archive-to-essay time runs from the click on the first essay link to rendered prose. These timings cover reading on this machine. The 3D route was outside the change.

## Checks

- `APP_ENV=test vp run verify` passed.
- `vp run build` passed in `web/`.
- `APP_ENV=test vp test run src --environment node` passed all 40 web unit tests in `web/`.
- `vp exec playwright test --config tests/markdown/playwright.config.ts` passed all 12 Chromium, Firefox and WebKit cases in `web/`.
