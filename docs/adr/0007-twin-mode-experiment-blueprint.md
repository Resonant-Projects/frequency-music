# Twin-mode Experiment Blueprint with structural single-variable control

We replace the single-synth, octave-only `renderPlan` v1 schema with a versioned **Experiment Blueprint** that separates the declared variable axis and locked constants from how sound is authored, supporting two modes under one control contract: a rich declarative multi-track score (default, compiling to both Tier 1 DSP and Tier 2 Mac Pro studio hosts) and sandboxed parameterized code-as-score (SuperCollider, Faust, Strudel, or Python DSP invoked with an injected per-arm config object so the same program renders every arm). This unlocks non-octave formal periods, cross-cardinality tuning comparisons, Sethares partial-spectrum studies, voicing/harmony, polyrhythm/microtiming, and spatial/binaural/RIR experiments while preserving single-variable rigor structurally.

## Considered Options

- **Strictly declarative JSON only** — rejected: cannot express arbitrary spectral/inharmonicity models, adaptive tunings, binaural/RIR acoustics, or algorithmic polyrhythms without endlessly expanding a brittle DSL.
- **Pure freeform code-as-score** — rejected: weakens structural enforcement that non-variable parameters stay identical across arms and prevents compiling the same blueprint cleanly into both headless studio plugins and DAW takeover sessions.

## Consequences

- Declarative blueprints compile to both Precision DSP and Mac Pro studio plugin/DAW hosts using curated **Musical Archetypes** and LLM-composed multi-voice scores frozen identically across arms.
- Code-as-score blueprints run inside a strict local execution sandbox (no network, isolated temp dir, hard CPU/RAM/duration caps) and are verified for cross-arm distinctiveness and technical integrity by **Pre-Ear QC**.
- The existing octave-only, same-cardinality `renderPlan` v1 contract becomes a subset of declarative blueprint v2 rather than a permanent ceiling.
