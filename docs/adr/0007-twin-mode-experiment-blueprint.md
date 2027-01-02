# Twin-mode Experiment Blueprint with structural single-variable control

We replace the implemented `renderPlan` v1 contract (`sc-litmus`, octave-only in `convex/shared/renderPlan.ts`, same-cardinality variants only) with a versioned **Experiment Blueprint** that separates the declared variable axis and locked constants from how sound is authored, supporting two modes under one control contract: a rich declarative multi-track score (default, compiling to both Tier 1 DSP and Tier 2 Mac Pro studio hosts) and sandboxed parameterized code-as-score (SuperCollider, Faust, or Strudel invoked with an injected per-arm config object and fixed per-experiment PRNG seed so the same program renders every arm deterministically). This unlocks non-octave formal periods, cross-cardinality tuning comparisons, Sethares partial-spectrum studies, voicing/harmony, polyrhythm/microtiming, and Phase 1 offline **Stereo** and headphone-ready **Binaural/RIR** experiments while preserving single-variable rigor structurally (real-time multichannel Atmos and hardware signal chains stay deferred to Phase 2 Studio Desk Mode).

## Considered Options

- **Strictly declarative JSON only** — rejected: cannot express arbitrary spectral/inharmonicity models, adaptive tunings, binaural/RIR acoustics, or algorithmic polyrhythms without endlessly expanding a brittle DSL.
- **Pure freeform code-as-score** — rejected: weakens structural enforcement that non-variable parameters stay identical across arms and prevents compiling the same blueprint cleanly into both headless studio plugins and DAW takeover sessions.

## Consequences

- Declarative blueprints compile to both Precision DSP and Mac Pro studio plugin/DAW hosts using curated **Musical Archetypes** and LLM-composed multi-voice scores; every score element and rig parameter outside the declared variable axis is frozen identically across arms, with only the tested dimension varying per arm.
- Code-as-score blueprints run inside a strict local execution sandbox (no network, isolated temp dir, hard CPU/RAM/duration caps) with an injected per-experiment random seed (forbidding unseeded/wall-clock randomness), and **Pre-Ear QC** verifies both cross-arm distinctiveness and invariance of non-variable timing/level properties; any code-mode run whose non-variable controls cannot be verified is tagged exploratory rather than admitted as controlled experimental evidence.
- The implemented `renderPlan` v1 contract (octave-only and same-cardinality in `convex/shared/renderPlan.ts`, despite the earlier render-ladder draft sketching general formal periods) becomes a subset of declarative Blueprint v2 rather than a permanent ceiling.
