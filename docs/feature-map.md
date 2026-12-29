# Frequency Music feature map

Audit baseline: **2026-10-22**, `a9b72846`. **V26** is the [2026-10-26 local verification][v26] at `ca495094` in [PR #229][p229]. **V10** is the [2026-11-10 checkpoint][v10] at `c323b26c` after [#254][p254]/[#255][p255]. **12-22** is the [local receipt][v1222] at `8b1efb76`; **12-29** is the [latest][v1229] at `6587e262`. Evidence is local except [11-26][v1126] CI runs and read-only prod reads.

The intended loop is **source → extraction/claims → correspondence/hypothesis → recipe → composition/render → listening → accumulated learning/editorial**. Intent is grounded in schema, APIs, route/component calls, job registries, stop paths and plans, apart from aspirational prose.

## Read this map

- **done**: evidence covers the feature as scoped, including its mapped UI journey; one local save does not settle the whole boundary.
- **partial**: some implementation/proof exists, but an intended UI seam, persistence, integration, or acceptance remains unproved or gated.
- **missing**: the named intended stage is absent, even if neighboring backend APIs exist.
- **V** = local checks/backend/worker tests; **U1–U3** = fixture browsers; **B1–B4** = guarded frontend journeys/refusal; **F1** = feedback-fixture blocker. See [commands and output](evidence/feature-map-20261022/README.md). N1 = navigation follow-up; A1 = graph-filter fixture; L1–L4 = real local persistence journeys. [Follow-up commands/output](evidence/feature-map-gap-fixes-20261022/README.md). Passes do not prove provider quality or deployed behavior.

Stage matrices own intent, contracts, UI entry points, acceptance and anchors; the gap ledger owns decision scope. This index holds a short summary per row, so add detail to the stage file, not here.

**Audit PR:** [audit PR][audit] · **Reproduce:** [verify-frequency skill](../.agents/skills/verify-frequency/SKILL.md) · **Build/run and blockers:** [evidence](evidence/feature-map-20261022/README.md) · **Classified gaps:** [gap ledger](feature-map/gaps.md) · **Route/API/table/job index:** [surfaces](feature-map/surfaces.md)

## Feature status index

| Stage / feature and intended outcome | Backend / UI summary | Status | Evidence / remaining step | Linked PR / issue |
| --- | --- | --- | --- | --- |
| [A01 — Authentication and authorization](feature-map/access.md#a01) | Sign-in and writer roles / all routes | **partial** | V10: auth fixtures, role/read tests, admin saves; [11-26][v1126]: follower/no-row writes refused, inline alert. UI ignores role ([G15](feature-map/gaps.md)). | [#255][p255] · [#198][i198] · [#258][i258] |
| [A02 — Grouped navigation and route reachability](feature-map/access.md#a02) | 28 routes / grouped menu | **partial** | V10: 9 guarded navigation actions; destination workflows partial. | [fix #200][p200] |
| [A03 — Site search: pages, essays, concepts, research](feature-map/access.md#a03) | Page, essay and research search / Ctrl+K, Meta+K | **partial** | V10: 9 guarded local search actions; backend research unproved. | [audit][audit] · [#352][p352] |
| [A04 — Essay archive and reading](feature-map/access.md#a04) | 413 Markdown essays / Library → Essays | **done** | V10: 25 isolated actions, archive/body PNG inspection, clean teardown; [12-22][v1222]: rerun passes on Solid 2 and the TanStack renderer. | [audit][audit] · [#355][p355] · [#359][p359] |
| [R01 — URL intake and deduplication](feature-map/research.md#r01) | URL admission and dedupe / /ingest | **partial — local save verified** | V10: local admission/dedupe and backend DOI/resubmit tests; capture/migration unproved. | [#254][p254] · [#255][p255] · [#340][p340] · [#339][p339] |
| [R02 — YouTube intake and transcript capture](feature-map/research.md#r02) | YouTube transcripts / /ingest | **partial** | V: transcriptCapture/sourceRecovery; [G05](feature-map/gaps.md) | [audit][audit] · [#340][p340] |
| [R03 — PDF URL/upload capture](feature-map/research.md#r03) | PDF URL and upload / /ingest | **partial** | V: pdfCapture/pdfCaptureNode and shared PDF contracts; [G05; G12](feature-map/gaps.md) | [#254][p254] · [docs #202][p202] |
| [R04 — RSS/Atom feed management and proposals](feature-map/research.md#r04) | Feeds and RSS ingress / /ingest | **partial — local save verified** | V10: both local workflows persist feed create/disable/reload; polling unproved. | [local proof][plocal] |
| [R05 — Notion inbound notes](feature-map/research.md#r05) | Notion POST ingress / no UI | **partial** | Source/HTTP implementation inspected; [G06](feature-map/gaps.md) | [#191][i191] · [#340][p340] |
| [R06 — Source Scout discovery and capture](feature-map/research.md#r06) | Scout graph / results in /display, /agent-runs | **partial** | 12 census tests (11-24); [11-26][v1126] prod read: still pre-#264 census; [12-22][v1222]: recapture tests. | [#264][p264] · [#254][p254] · [#191][i191] · [#339][p339] · [#367][p367] |
| [R07 — Missing-text recovery and archive](feature-map/research.md#r07) | Versioned recovery / /display | **partial — local save verified** | V10: both local workflows persist text/provenance; archive/stale UI unproved. | [local proof][plocal] · [#340][p340] |
| [R08 — Extraction, attempt history and operator import](feature-map/research.md#r08) | Durable extraction / /display | **partial** | V: extract/operatorExtraction/extractions, completion/settlement harness; [G05](feature-map/gaps.md) | [docs #202][p202] |
| [R09 — Inbox triage and visibility promotion](feature-map/research.md#r09) | Inbox and visibility / /display | **partial** | V10: read gate/cap tests; triage/promote UI unproved. | [#255][p255] |
| [R10 — First-class claims, parameters and correction](feature-map/research.md#r10) | Cited claims / /display | **partial** | V: claims harness, editCaptures and extraction completion/settlement; [G05](feature-map/gaps.md) | [audit][audit] |
| [R11 — 3D atlas, concept detail and relationships](feature-map/research.md#r11) | Atlas projections / Home | **partial** | V: dashboard/graph/sourceProjection harness + domain mapping tests; [G05](feature-map/gaps.md) | [audit][audit] · [#321][p321] |
| [R12 — Vocabulary triage and classification](feature-map/research.md#r12) | Vocabulary decisions / /vocabulary-triage | **partial** | V: vocabulary and conceptClassifier harness; [G05](feature-map/gaps.md) | [audit][audit] |
| [R13 — Cross-domain correspondences and evidence](feature-map/research.md#r13) | Correspondence lifecycle / /correspondences | **partial** | V10: backend/agent suites; browser lifecycle unproved. | [#255][p255] |
| [R14 — Embeddings and source-passage retrieval](feature-map/research.md#r14) | Vectors and passage search / no UI; agent tool | **partial** | V: passages/shared passages, embeddings harness; [G07](feature-map/gaps.md) | [#192][i192] · [#335][p335] · [#340][p340] |
| [S01 — Manual hypotheses and lifecycle](feature-map/synthesis.md#s01) | Hypothesis lifecycle / /hypotheses | **partial — local save verified** | V26: manual hypothesis/source link persisted; full lifecycle UI unproved. | [local proof][plocal] |
| [S02 — Generated hypotheses and bounded drafting](feature-map/synthesis.md#s02) | Generation and drafter / /agent-drafts | **partial** | V10: backend/agent tests + retry flags inspected; paid generation unproved. | [#255][p255] · [#192][i192] |
| [S03 — Agent draft review, amendment and promotion](feature-map/synthesis.md#s03) | Draft decisions / /agent-drafts | **partial** | V26: 4 draft-route fixtures; complete persisted promotion UI unproved. | [audit][audit] |
| [S04 — Manual and generated recipe creation](feature-map/synthesis.md#s04) | Recipe create and generate / /recipes | **partial — local save verified** | V26: manual recipe/parameters persisted; generation/closure unproved. | [local proof][plocal] · [#189][i189] |
| [S05 — Recipe loop closure and promoted recipe editing](feature-map/synthesis.md#s05) | Update APIs only / query-only detail | **missing** | Static absence in hypotheses/agentDrafts/recipe-detail; [G02](feature-map/gaps.md) | [#189][i189] |
| [S06 — Theses and accumulated research](feature-map/synthesis.md#s06) | Thesis records / /theses | **partial** | Source inspected; V: related phase4/campaign cases; [G05](feature-map/gaps.md) | [audit][audit] |
| [S07 — Campaigns and recommended next actions](feature-map/synthesis.md#s07) | Campaign records / /weekly-turns | **partial** | V: campaigns tests; [G05](feature-map/gaps.md) | [audit][audit] |
| [S08 — Weekly Turns, brief editing and publication](feature-map/synthesis.md#s08) | Synthesis, publish, Notion export / /weekly-turns | **partial** | [12-29][v1229]: window and Notion export tests; [G05; G10](feature-map/gaps.md) | [#195][i195] · [#321][p321] |
| [S09 — Editorial drafting, approval and static export](feature-map/synthesis.md#s09) | Editorial artifacts / /editorial | **partial** | V: phase4 + script tests; [G05](feature-map/gaps.md) | [audit][audit] |
| [S10 — Negative-results failure archive](feature-map/synthesis.md#s10) | Failure read model / /failures | **partial** | V: failures tests and phase4 lineage; [G05](feature-map/gaps.md) | [audit][audit] |
| [S11 — Hypothesis tournament](feature-map/synthesis.md#s11) | Tournament runs / results in /agent-runs, /agent-drafts | **partial** | V: tournament core/worker tests and hypothesisTournament harness; [G09](feature-map/gaps.md) | [#194][i194] |
| [S12 — Weekend Pick](feature-map/synthesis.md#s12) | Friday pick and answer / /weekly-turns/$briefId | **partial** | [12-29][v1229]: backend, agent and 14 card fixtures; no live run or persisted answer. | [#414][p414] · [#416][p416] |
| [M01 — Composition lifecycle and revisions](feature-map/music.md#m01) | Composition records / /compositions | **partial — local save verified** | V26: create/rendered status persisted; revision/delete UI unproved. | [local proof][plocal] |
| [M02 — Lineage and provenance inspection](feature-map/music.md#m02) | Lineage query / composition detail | **partial — local save verified** | V26: lineage readback; historical/full-graph cases unproved. | [local proof][plocal] |
| [M03 — Subjective and embodied listening sessions](feature-map/music.md#m03) | Listening sessions / /feedback | **partial — local save verified** | V10: ratings/owner/reload persist; fixes source-inspected, 12 unit checks; visibility save unproved. | [#255][p255] |
| [M04 — Composition starter kits](feature-map/music.md#m04) | Kit generator / no UI; CLI | **partial** | V: generate-starter-kit, seedMidi and tuning tests write local kits/cards. No live CLI run.; [G08](feature-map/gaps.md) | [#193][i193] |
| [M05 — Typed litmus render ladder](feature-map/music.md#m05) | Leased litmus renders / backend request; output on recipe, /listen | **partial** | V10: 153 media tests, including 6 real-SC renders, zero skips; human gates remain. | [#194][i194] · [#196][i196] · [229][p229] |
| [M06 — Recipe/composition target audio](feature-map/music.md#m06) | Target playback / recipe, composition detail | **partial** | 3/3 fixtures (11-24); [11-26][v1126]: 6 main pool CI runs 3/3; audio unproved. | [#255][p255] · [#260][p260] |
| [M07 — Audio ratings and Docket deferral](feature-map/music.md#m07) | Rating queues / /listen, /docket | **partial** | V10: 13 feedback/Docket fixtures pass; #188 merged; audio persistence unproved. | [fix #188][p188] |
| [M08 — Human studio versus machine blind comparison](feature-map/music.md#m08) | Blind studio pairs / /listen | **partial** | V: studioComparisons tests pass; [G03; G09](feature-map/gaps.md) | [#194][i194] |
| [M09 — Blind voice shootouts and house voice](feature-map/music.md#m09) | Voice shootouts / /listen | **partial** | V26: provider/shootout suites with injected services; no live voice call. | [#195][i195] · [229][p229] |
| [M10 — Essay/brief episodes and private podcast subscription](feature-map/music.md#m10) | Episodes and private feed / /listen | **partial** | V26: narration/episode/podcast suites; no real TTS or feed access. | [#195][i195] · [229][p229] |
| [M11 — Render analysis and later comparison stages](feature-map/music.md#m11) | Spec only / no UI | **missing** | Static job/handler/spec comparison only; [G11](feature-map/gaps.md) | [#196][i196] |
| [O01 — Agent run history, events and queue health](feature-map/operations.md#o01) | Run history, nine graphs / /agent-runs | **partial** | V26: 10 graph-filter fixtures; [11-26][v1126]: live #261 trace URLs resolve via API. | [fix #201][p201] · [229][p229] · [#261][p261] |
| [O02 — Automatic failure investigation and recovery](feature-map/operations.md#o02) | Failure recovery / /agent-runs detail | **partial** | V26: recovery/lease suites; integrated operational UI unproved. | [PR #229][p229] |
| [O03 — Scheduled intake/synthesis/maintenance](feature-map/operations.md#o03) | 22 crons / no cron UI | **partial** | V10: backend/agent suites; no scheduler/service run. | [#255][p255] · [#367][p367] · [#191][i191] |
| [O04 — Docket, signed decisions, MCP and channel delivery](feature-map/operations.md#o04) | Cards and signed decisions / /docket | **partial** | V26: 9 intent and 13 feedback fixtures; live signers remain gated. | [#194][i194] |
| [O05 — Admin, service auth and bounded tool surface](feature-map/operations.md#o05) | Admin and tool contracts / /admin | **partial** | V10: role/read/manifest tests; [11-26][v1126]: /admin refusal local; hosted grants unproved. | [#255][p255] · [#191][i191] · [#258][i258] |
| [O06 — Edit captures, golden evals and generator policy](feature-map/operations.md#o06) | Edit captures, evals / no steering UI | **partial** | V: editCaptures/langsmith/llm/llmNode tests; [G02; G07](feature-map/gaps.md) | [#192][i192] |
| [O07 — Research-pipeline specialist stop paths and deployment tooling](feature-map/operations.md#o07) | Specialist stops, CI, deploy / drafts in /agent-drafts | **partial** | V10: verify 10/10; workflow/size tests; no deployment/hosted publish run. | [#255][p255] · [#245][p245] · [#233][p233] · [#352][p352] · [#365][p365] · [#191][i191] · [#197][i197] |

## Coverage and limits

The index covers 48 feature rows, 28 web routes, 42 schema tables, 50 public Convex modules / 255 declarations (with `readerQuery`), nine worker graphs, five media job handlers and 22 crons. The [surface index](feature-map/surfaces.md) records the mechanical inventory and limits: an API declaration or URL does not prove a usable UI.

A throwaway local Docker Convex supplies real persistence for L1–L4 with independent table reads, synthetic identity and owned teardown. [G05's environment issue][i190] is closed by [the local workflow PR][plocal]. The default hosted-auth E2E suite remains unrun. Hosted Clerk/JWTs, generators, automatic capture/extraction, media, signers and unexercised controls remain unproved. Local saves do not complete those broader feature rows.

V10 rechecks local commands, both persisted lifecycle variants, auth fixtures and native rendering, including an initial concurrent offline failure and isolated rerun. [Commands/output][v10commands] separate executed proof from source findings; raw logs stay local. Rows marked **11-24** cite focused reruns at `170bcfc2`; they are not a new checkpoint.

## Scope decisions preserved

Recipe loop closure is already planned but gated by eval acceptance; render validation, signers, docket preparation, tournament enablement and passage/generator follow-ons retain their documented gates. CLI-first starter kits, external ingestion and operational tools are not assumed to require new product UI. Proposed UI exposure is classified **needs-decision** when the repository does not settle it. Social aspirations are recorded in [#198][i198]; deferred WebMCP in [#199][i199]. No option is selected.

[audit]: https://github.com/Resonant-Projects/frequency-music/pull/185

[p188]: https://github.com/Resonant-Projects/frequency-music/pull/188
[p200]: https://github.com/Resonant-Projects/frequency-music/pull/200
[p201]: https://github.com/Resonant-Projects/frequency-music/pull/201
[p202]: https://github.com/Resonant-Projects/frequency-music/pull/202
[plocal]: https://github.com/Resonant-Projects/frequency-music/pull/203
[i189]: https://github.com/Resonant-Projects/frequency-music/issues/189
[i190]: https://github.com/Resonant-Projects/frequency-music/issues/190
[i191]: https://github.com/Resonant-Projects/frequency-music/issues/191
[i192]: https://github.com/Resonant-Projects/frequency-music/issues/192
[i193]: https://github.com/Resonant-Projects/frequency-music/issues/193
[i194]: https://github.com/Resonant-Projects/frequency-music/issues/194
[i195]: https://github.com/Resonant-Projects/frequency-music/issues/195
[i196]: https://github.com/Resonant-Projects/frequency-music/issues/196
[i197]: https://github.com/Resonant-Projects/frequency-music/issues/197
[i198]: https://github.com/Resonant-Projects/frequency-music/issues/198
[i199]: https://github.com/Resonant-Projects/frequency-music/issues/199

[v26]: evidence/effect-verification-20261026/README.md
[p229]: https://github.com/Resonant-Projects/frequency-music/pull/229

[v10]: feature-map/verification-20261110.md
[v10commands]: feature-map/verification-20261110-commands.md
[p254]: https://github.com/Resonant-Projects/frequency-music/pull/254
[p255]: https://github.com/Resonant-Projects/frequency-music/pull/255
[p245]: https://github.com/Resonant-Projects/frequency-music/pull/245
[p233]: https://github.com/Resonant-Projects/frequency-music/pull/233
[p260]: https://github.com/Resonant-Projects/frequency-music/pull/260
[p261]: https://github.com/Resonant-Projects/frequency-music/pull/261
[p264]: https://github.com/Resonant-Projects/frequency-music/pull/264
[p321]: https://github.com/Resonant-Projects/frequency-music/pull/321
[p335]: https://github.com/Resonant-Projects/frequency-music/pull/335
[p339]: https://github.com/Resonant-Projects/frequency-music/pull/339
[p340]: https://github.com/Resonant-Projects/frequency-music/pull/340
[p352]: https://github.com/Resonant-Projects/frequency-music/pull/352
[p355]: https://github.com/Resonant-Projects/frequency-music/pull/355
[p359]: https://github.com/Resonant-Projects/frequency-music/pull/359
[p365]: https://github.com/Resonant-Projects/frequency-music/pull/365
[p367]: https://github.com/Resonant-Projects/frequency-music/pull/367
[i258]: https://github.com/Resonant-Projects/frequency-music/issues/258
[v1126]: feature-map/verification-20261126.md
[v1222]: feature-map/verification-20261222.md
[v1229]: feature-map/verification-20261229.md
[p414]: https://github.com/Resonant-Projects/frequency-music/pull/414
[p416]: https://github.com/Resonant-Projects/frequency-music/pull/416
