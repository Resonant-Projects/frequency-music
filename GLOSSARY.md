# Frequency Music

Research-to-composition pipeline: sources are ingested, distilled into claims, turned into testable musical hypotheses and experiment recipes, composed, listened to, and synthesized into weekly steering. This glossary is the canonical project language; architecture reviews and plans use these terms.

## Language

### Research pipeline

**Source**:
A research input (article, paper, video transcript, PDF) tracked from intake through triage.
_Avoid_: document, item, entry

**Source Intake**:
Any path by which a source enters the system — RSS cron polling, HTTP ingest routes, or manifest scripts. All intake paths share one dedupe contract.
_Avoid_: ingestion pipeline (ambiguous with extraction)

**Source Disposition**:
Where a source stands: its status and, when it is blocked or archived, the reason. An extraction's hold on a source is separate from its disposition, though a change of disposition can end it.
_Avoid_: source state, status (when the reason is meant too)

**Dedupe Key**:
The canonical identity of a source. Every intake path and the Source Scout compute it from one shared definition, so URLs that the definition recognizes as one work, such as a publisher page and its doi.org link, share a key. A Source Scout run spends at most one ingest slot on each key.
_Avoid_: unique key, hash

**Extraction**:
The AI-distilled structured reading of a source: claims, parameters, and topics.

**Claim**:
An addressable assertion with its own identity and provenance (which extraction produced it, from which source), carrying its own evidence level, truth confidence, and interest level. Claims are the knowledge atoms of the system — correspondences cite them as evidence. Not a fragment of an extraction; the extraction is the generative act, the claim is what it produced.
_Avoid_: fact, finding

**Passage**:
A verbatim span of a source's full text, addressable by its position within the source and retrievable by semantic search across the whole corpus. A passage is evidence prose — what the source actually says — as distinct from a Claim, which is an asserted distillation. Every passage carries provenance back to its source. Passages are never edited or curated; they change only when the source's text changes.
_Avoid_: chunk (storage mechanics, not domain language), snippet, excerpt

**Domain**:
A registry-governed discipline (microtuning, cymatics, psychoacoustics, sacred geometry, …) assigned to concepts; correspondences must cross domains. A concept may live in several domains. Registry maturity (known/provisional/experimental/deprecated) and mission relevance are separate axes from domain membership.

**Domain Triage**:
The standing human curation of the domain registry: promoting, merging, or rejecting provisional domains the classifier mints as new sources arrive. A recurring decision surface, not a one-off cleanup — provisional domains accumulate continuously, and untriaged domains degrade correspondence mining (which filters on domain membership).
_Avoid_: domain cleanup (implies one-off), registry review (too generic)

**On-Mission / Off-Mission**:
Whether a concept belongs to the research program or is incidental capture (e.g. ML-engineering vocabulary from arXiv feeds). Off-mission concepts remain in the graph but are excluded from correspondence mining.
_Avoid_: relevant/irrelevant (too generic), noise (off-mission capture may still be useful reference)

**Unreviewed Concept**:
A concept whose domain membership and mission relevance remain unresolved. It may be awaiting its first classification or human review of a completed classifier proposal.
_Avoid_: unclassified concept (does not distinguish an untried concept from a completed proposal needing review)

**Correspondence**:
An asserted link between two concepts from different domains. The concept pair is its identity (rediscovery strengthens the one row, never duplicates it); cited by literature **Claims** and empirical **Listening Experiment** verdicts as evidence. Lifecycle: conjectured → evidenced or contradicted → retired. A conjectured correspondence is resolved one of two ways — by found evidence (claims from sources) or by experiment (a hypothesis derived to test it). Same-domain links are ordinary edges, not correspondences.
_Avoid_: connection, link (ambiguous with edge); edge (graph plumbing — carries no review status, may be same-domain)

**Hypothesis**:
A testable musical question derived from extractions or correspondences, always carrying why-this-matters rationale.

**Recipe**:
The compositional plan that turns a **Hypothesis** into concrete constraints, parameters, DAW checklist, and study protocol.
_Avoid_: experiment (the recipe is the plan; a **Listening Experiment** is the comparative audio test, and a **Composition** is the produced musical work)

**Listening Experiment**:
A bounded, multi-arm comparative audio study derived from a **Hypothesis** or **Recipe** (baseline plus controlled variants, optionally an ABX reference), specified by an **Experiment Blueprint**, rendered through a declared **Render Rig**, screened by **Pre-Ear QC**, and judged blind in a **Listening Session**.
_Avoid_: render test, study family (group plumbing), bake-off

**Experiment Blueprint**:
A versioned, machine-executable specification for a **Listening Experiment** declaring the tested variable axis, locked constants across arms, and either a declarative multi-track score or sandboxed parameterized DSP/pattern code.
_Avoid_: render plan (legacy single-synth tuning-only schema), prompt

**Musical Archetype**:
A curated, studio-calibrated musical frame (register, voicing grammar, phrasing profile, and default **Render Rig**) that shapes how an **Experiment Blueprint** turns a **Hypothesis** into expressive, comparable music rather than sterile test tones.
_Avoid_: template, seed, preset

**Studio Takeover Bundle**:
The studio-ready handoff for promoting a winning **Listening Experiment** to a **Composition** — either the live native Ableton Live 12 `.als` session already rendered on Mac Pro (for DAW rigs) or an exported session, tuning files, MPE/MIDI, and stems (for pure DSP rigs) so studio work begins where the experiment left off.
_Avoid_: starter kit (derived from a prose **Recipe** before an experiment runs)

**Composition**:
A produced musical artifact, optionally a revision of a parent composition varying one variable.

**Micro-Study**:
The smallest composition artifact: a 30–90 second, one-variable study of a **Recipe**, rendered through a declared **Render Rig** (machine or studio) whose provenance tier and calibration status travel with the **Audio Artifact**.
_Avoid_: sketch, demo

**Starter Kit**:
The machine-derivable artifacts a recipe generates so composition starts at "make it sound good," not setup arithmetic: Scala tuning files from tuning parameters, a seed MIDI sketch honoring the recipe's constraints, and a parameter card.
_Avoid_: template, scaffold

**Weekend Pick**:
The one recipe that a Friday's Weekly Brief offers to make this weekend, with reasons taken from claims. The agent chooses it and a person answers it: "I will make this" or "Not this one". A recipe is picked at most once, and a Weekly Brief can have no pick.
_Avoid_: recommendation, recommended action

**Listening Session**:
Structured human listening judgment on a **Composition** or blind **Listening Experiment**; the embodied-evidence side of the loop.

**Weekly Brief**:
The Friday synthesis: narrative, persisted studio prompts, and recommended actions, steered by the active campaign.
_Avoid_: weekly turn (UI legacy name)

**Thesis**:
A broader research question that groups hypotheses.

**Campaign**:
The single active theme/chapter that steers weekly work.
_Avoid_: theme, chapter

**Generator**:
One of the four AI steps that produce pipeline rows from prompts: extraction, hypothesis, recipe, weekly brief. All generators share one LLM-call module.

**Source Scout**:
The need-directed discovery of new sources and feeds, driven by the graph's own gaps — under-represented on-mission domains and conjectured correspondences starving for evidence. Scouted individual sources direct-ingest with agent provenance (the source status pipeline is their review structure); scouted recurring feeds are proposals requiring human enablement, because a feed is a standing editorial commitment.
_Avoid_: crawler, discovery pipeline

**Failure Archive**:
The derived view of contradictions, retirements, and low-yield paths; negative results are first-class.

### Agent system

**Agent Run**:
A queued unit of agent work, atomically claimed by the worker and heartbeat-leased until a terminal status.

**Agent Draft**:
An agent-proposed hypothesis or recipe payload awaiting human review; the only door through which agent work enters the experimental pipeline. Graph enrichment (correspondences, edges, concepts) is agent-writable directly, provenance-stamped, without a review gate — human attention is spent at the point of irreversibility, not the point of creation.
_Avoid_: proposal, suggestion

**Draft Promotion**:
Human approval converting an agent draft into a real hypothesis or recipe, stamped with agent provenance and held to the same rigor as human creation. _Planned (plan 2026-07-07-07, not yet implemented):_ promotion may carry operator amendments — the reviewer edits the payload before approving, the original agent payload is preserved, and provenance records approved-with-edits plus the changed fields.

**Agent-Tool Surface**:
The secret-guarded HTTP interface through which external agents read project state and append audit events. Human decisions (approve/reject/supersede) are never part of it.

**Cross-Seam Contract**:
A shape (draft payload, event kind, status enum, timing constant) that both the Convex backend and the agent workspace must agree on. Defined once under `convex/shared/`; zod-first for payloads.

### Audio substrate

**Audio Artifact**:
One stored audio file with provenance, measurements, and role (raw master, normalized master, or delivery). Bytes live in Convex file storage; the row is the record. Machine analysis lives only here, never on a Listening Session.
_Avoid_: recording, clip, track (a Composition may have many artifacts)

**Media Job**:
A self-contained, leased unit of audio work pulled from Convex by a capability-matched media worker. Its input is a snapshot, its identity is the hash of that snapshot, and its completion is a typed result Convex validates and applies atomically.
_Avoid_: render task, queue item

**Render Rig**:
A named, control-disciplined audio generation setup — spanning precision DSP, studio plugin or DAW hosting, algorithmic patterns, or neural audio — carrying an explicit provenance tier and calibration status so listeners and evidence always track how an **Audio Artifact** was produced.
_Avoid_: synth, render engine (too narrow — a rig includes instrument, host, and control discipline)

**Pre-Ear QC**:
The automated technical, acoustic, and bounded critic check run on every rendered **Listening Experiment** arm before it enters the listening queue — rejecting broken or non-distinct renders and recording hidden objective measurements revealed only after blind rating.
_Avoid_: audio validation (ambiguous with human **Render Rig** calibration)

**Blind Group**:
An immutable set of audio artifacts served to a listener only through a projection that hides everything but opaque handles and labels until that listener's required ratings reveal them (per-listener reveal lets panels judge the same **Listening Experiment** independently).
_Avoid_: A/B test (that is one use of a blind group)

**House Voice**:
The TTS voice Keith chose by blind listening; stored in settings and used by every narration job until changed.

**Voice Shootout**:
One `shootout` media job: the Calibration Passage rendered by every configured candidate voice, each take a private Blind Group member, plus one feed Episode that plays the takes in a seeded order behind the Announcer Voice. Unconfigured voices are skipped and named in the result; fewer than two takes is not a shootout.
_Avoid_: bake-off, A/B test

**Voice Rating**:
One listener's scores for one shootout take (`voiceRatings`): five 0–5 fields (`naturalness`, `prosody`, `clean` where 5 is artifact-free, `clarity`, `overall`) plus notes. The last required rating and the reveal happen in one mutation (atomic reveal); a repeat submission returns the earlier result. Choosing the House Voice is a separate, explicit step.

**Narration Script**:
The spoken form of a source (`narration.v1` prompt): plain prose paragraphs separated by `[pause]`, followed by a `CHAPTERS` block of `{ title, startParagraph }`. Stored on the narration artifact's `scriptMd`; the media service turns paragraph render timings into chapter seconds.
_Avoid_: transcript (that is what a listener hears, not what was written to be spoken)

**Calibration Passage**:
The fixed ~90-second script every shootout renders, so takes across voices and dates stay comparable.

**Episode**:
An Audio Artifact the podcast feed lists: only rows with `access: "feed"`, `role: "delivery"`, and `kind: "episode"` appear; its WAV master and shootout takes never do. Weekly-brief episodes are titled `Weekly turn, week of <Monday>` and carry `refs.weeklyBriefId`; a shootout episode pairs with its Blind Group through `refs.mediaJobId`.

**Announcer Voice**:
The voice that speaks a shootout episode's intro and take labels. Never a candidate: a configured catalog voice outside the job's candidates when one exists, otherwise a dedicated `ANNOUNCER_VOICES` entry; only when neither is configured does a candidate announce, and then the intro says nothing about being a non-candidate. Recorded on the episode's `engine.params.announcerVoiceId`.

**Extraction Snapshot**:
The Source and instructions an Extraction began with. A completed reading of an older snapshot remains history; it does not replace a newer reading or reactivate an archived Source.

**Operational Failure**:
A recorded failure of capture, extraction, or media work, with its provenance, investigation, and recovery outcome. Independent work continues while steps that need the missing result wait.
_Avoid_: Failure Archive (which records research outcomes, not service failures)

**Recovery**:
A bounded attempt to finish a failed operation using retained inputs and completed outputs. Persistent failures receive an investigation; unsupported fixes remain for review.

## Decision intent

An immutable proposal to approve, reject, supersede, defer, enable a proposed
feed, or record human listening feedback. Convex assigns its code, captures the
target revision and payload digest, and expires it after 30 minutes. An agent
may propose it. Only an authenticated human or a verified platform signer can
apply or cancel it. A service bypass identity cannot confirm a decision.

## Webhook event

A receipt keyed by platform and event ID. It records the result of an intent
confirmation attempt so retries return the original result without repeating
its effects. Failed card or signer checks leave the proposal available to its
real signer.

## Docket card

One stored review or listening task per target. Eligibility comes from current
research state, independent of the weekly loop report's age cutoff. Confirmed
deferrals suppress a card for two weeks without changing research records.
Cards reference audio artifact IDs, never storage blobs.

## Docket delivery

A channel-specific receipt for one content version of a card. Atomic posting
admission suppresses unfinished attempts for 24 hours. A posted unchanged card
is suppressed for seven days. Changed content can post as an update.

## Target revision

A draft or feed write counter. New rows start at zero and every later row write,
including feed polling, increments it. Legacy absent revisions read as zero;
a bounded idempotent migration fills them without overwriting newer revisions.
Deletion makes the target unavailable. Confirmation compares the exact revision
captured by the proposal before applying a decision.
