# Gemini Neon native audio Pre-Ear Critic via Antigravity CLI (`agy`)

This ADR amends `AGENTS.md`'s model policy with a narrow media-worker exception: research extraction, hypothesis synthesis, and **Experiment Blueprint** authoring remain on direct Anthropic, while the bounded **Pre-Ear QC** AI Critic runs **Gemini Neon** (`gemini-4-neon`) with native audio input on every render pass through the **Antigravity CLI (`agy`)** in headless print mode (`agy -p --model gemini-4-neon --output-format json --json-schema`). Sending all rendered **FLAC** arms together with the `media-dsp` QC JSON and Blueprint on every pass lets Gemini Neon literally hear clicks, stuck notes, aliasing, broken patches, muddied beating, and cross-arm contrast using Mac Pro's authenticated `agy` session rather than separate direct Gemini API calls.

## Considered Options

- **Direct Anthropic with visual spectrograms and numeric QC JSON only** — rejected: inspecting plots without hearing the rendered audio risks letting subtle audible artifacts or musical/patch flaws reach human ears.
- **Direct Gemini REST API via `GEMINI_API_KEY`** — rejected: requires separate media-side API billing and custom audio upload plumbing when `agy` already provides authenticated Gemini native audio reading and schema-enforced structured JSON output locally.
- **Gemini Helium default with escalation to Neon on retry** — rejected: prioritizing maximum acoustic and musical defect detection on pass #1 prevents borderline flaws from slipping through to human ears.

## Consequences

- Mac Pro's `LaunchAgent` environment requires an authenticated `agy` CLI session. To prevent prompt-injected Blueprint content from modifying files or running commands under the logged-in Mac Pro user session, the Critic runs inside `--sandbox` against a read-only staged copy of the render directory (`chmod -R a-w`) with an explicit `--settings` permission policy denying all write, shell, and network tools (allowing only read-only file inspection of the staged directory), alongside `--disable-slash-commands`, `--output-format json`, and `--json-schema`. It parses `.structured_output` strictly against the defect schema and fails closed with an **Operational Failure** alert if `agy` auth expires or quota exhausts.
- `AGENTS.md` documents this media-worker carve-out explicitly; because the Critic invokes `gemini-4-neon` through the local `agy` CLI rather than an HTTP API route in `convex/llm.ts`, it is validated against `agy`'s model catalog rather than registered in `MODELS` for `scripts/check-model-catalog.ts`.
- Technical defect reports return to the direct-Anthropic Experiment Designer Agent for at most two bounded self-repair passes (under a default $25/mo autonomous Experiment Designer spend cap) before parking. The Critic never alters the tested variable, optimizes for subjective prettiness, or writes human listening evidence.
