# Per-listener blind panels and empirical Correspondence evidence

Blind reveal state for **Listening Experiments** moves from a single global timestamp on `blindGroups` to per-listener completion state, allowing multiple panel members (`self`, `wife`, `colleague`) to rate the same immutable arm set independently without the first listener's reveal spoiling blindness for later listeners. Two-arm subtle comparisons use blind A/B with an optional ABX discrimination trial, while 3–4 arm studies use blind A/B/C/D with forced ranking and per-arm scales. Upon reveal, human judgments write canonical **Listening Session** rows directly, and `correspondences.evidence` widens from literature `claimId` references alone to also accept empirical **Listening Experiment** verdicts so conjectured correspondences can genuinely resolve by experiment.

## Considered Options

- **Keep global `blindGroups.revealedAt` with single-listener reveal** — rejected: blocks multi-listener panels once the first person reveals, forcing duplicate renders or unblinded second opinions.
- **Keep `correspondences.evidence` literature-only and auto-resolve Hypotheses from numeric thresholds** — rejected: literature-only evidence leaves embodied listening disconnected from the knowledge graph, while auto-resolving Hypotheses violates the human-only epistemic decision doctrine.

## Consequences

- Blind projection queries resolve reveal state for `(blindGroupId, listenerId)` rather than the group alone; listeners see immutable opaque handles and labels (`A`/`B` or `A`–`D`) to rate and rank, while the mapping from those visible labels to actual arm identities, tested variables, and provenance remains hidden until that listener submits.
- Post-reveal UI on `/listen` exposes one-click human actions — **Resolve Hypothesis**, **Mutate Single Variable** (spawning a linked child experiment with `parentExperimentId` and `mutationDiff`), and **Promote to Studio Composition** (emitting a **Studio Takeover Bundle**) — none of which auto-apply without explicit human action.
