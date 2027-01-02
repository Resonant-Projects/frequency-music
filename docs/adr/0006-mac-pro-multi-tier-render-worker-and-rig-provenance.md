# Mac Pro multi-tier studio render worker, per-rig provenance, and pre-ear QC

We replace the headless-Linux-only `sc-litmus` render architecture and Plan 11's global `renderValidation` kill-switch with capability-routed media workers, a four-tier **Render Rig** contract, per-rig provenance tiers, and automated **Pre-Ear QC**. Mac Pro runs a standing native macOS `launchd` pull-worker alongside `ai-5090-02` using the existing outbound HTTPS lease/upload contract, routing studio AU/VST3/CLAP/DAW and DSP jobs to Mac Pro while `ai-5090-02` continues serving 24/7 TTS, transcription, and GPU neural audio. Every rendered arm passes deterministic DSP guardrails (pitch, loudness, silence/clipping, and cross-arm distinctiveness), stores hidden psychoacoustic measurements revealed only after blind rating, and may run a bounded AI Critic self-repair pass before entering the listening queue.

## Considered Options

- **Headless-Linux-only rendering (`render-ladder` §8)** — rejected: permanently excluded owned macOS studio instruments, AU/VST3 plugins, DAWs, and physical models even though Mac Pro already lives in the lab and natively passes SuperCollider verification.
- **Keep Plan 11's global `renderValidation = "go"` kill-switch** — rejected: gating all multi-arm experiments on validating a deliberately sterile four-partial sine synth against a manual studio bounce conflates one synth's timbral poverty with every rig's control integrity. Blind human-vs-machine studio comparisons remain available as per-rig calibration audits rather than a global wall.
- **On-demand Mac Pro CLI only (no background worker)** — rejected: forces manual intervention at the desk to render queued studies; pull-based `launchd` workers require zero inbound ports, degrade cleanly when Mac Pro sleeps, and can still emit DAW-session handoff bundles for interactive studio takeover.

## Consequences

- `mediaJobs` gains capability matching so workers claim only jobs whose **Render Rig** tier and tools they advertise.
- The render contract expands beyond the implemented `renderPlan` v1 (`sc-litmus`, octave-only, `temperament`/`referenceHz`) across four tiers: (1) Expanded Precision DSP, (2) Mac Pro Studio Plugin/DAW Offline Hosting, (3) Algorithmic & Multi-Track Composition, and (4) Generative / Hybrid AI Audio (explicitly tagged non-microtonal-precise).
- Every experiment render **Audio Artifact** (and its parent **Listening Experiment**) carries its **Render Rig** identity, provenance tier (`dsp-litmus`, `studio-automated`, `human-studio`, `neural-hybrid`), calibration status, and **Pre-Ear QC** receipt so evidence always reflects how the sound was produced, leaving spoken narration, shootout, episode, and voice-note artifacts unaffected.
