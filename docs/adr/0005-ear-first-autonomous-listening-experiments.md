# Ear-first autonomous listening experiments and unified blind judging

We introduce **Listening Experiment** as a first-class domain entity and move the default human review gate from pre-render text approval to post-render blind ear judgment. Agents may autonomously take high-signal **Sources** and **Correspondences** through hypothesis drafting, protocol/recipe specification, render-spec authoring, Mac Pro rendering, and **Pre-Ear QC** into a WIP-capped listening queue, while human ear verdicts remain the sole gate into validated evidence, **Hypothesis** resolution, and **Compositions**. Judging a blind **Listening Experiment** on `/listen` (with mobile podcast and voice-note capture) writes canonical **Listening Session** rows directly upon atomic reveal and offers one-click loop-closure and follow-up actions, ending the split between dead-end `audioRatings` and player-less `/feedback` sessions.

## Considered Options

- **Keep strict text-gates-first (approve Hypothesis and Recipe drafts before any render)** — rejected: the pre-render text queue processed zero drafts in 90 days; reading prose before hearing sound starves embodied inquiry. Human text review remains available when steering upstream, just no longer mandatory before auditioning.
- **Throwaway "Audition" sidecar outside the canonical pipeline** — rejected: splits provenance and forces listeners to re-enter or re-link winning ideas manually.
- **Two-tier judging (`audioRatings` triage first, manual promotion to `Composition` + `Listening Session`)** — rejected: creates double listening debt and leaves `/listen` judgments invisible to the **Failure Archive**, Weekly Briefs, and **Hypotheses**.

## Consequences

- Upstream synthesis paths (direct Monday cron, Thursday draft door, passage retrieval, and hypothesis tournament) converge on bounded **Listening Experiment** candidates rather than stalling in text-only review queues.
- `studyFamily` blind groups are promoted into the unified `/listen` judging flow (with A/B/(C/D) and optional ABX), and rating/revealing an experiment records canonical **Listening Session** evidence directly instead of writing isolated `audioRatings`.
- Autonomous experiment generation is capped at **five active autonomous slots** — reserved atomically at admission across both in-flight renders and unjudged Ready-to-Judge **Listening Experiments** so overnight backlogs cannot overshoot five — alongside a configurable monthly autonomous spend cap (default `$25/mo`), keeping the queue curated rather than flooding human attention.
- An explicit **"Audition Now"** trigger on any **Source**, **Correspondence**, **Hypothesis**, or **Recipe** queues a targeted **Listening Experiment** directly on demand, bypassing scheduled throttling so manual inquiry is never stuck behind autonomous work.
