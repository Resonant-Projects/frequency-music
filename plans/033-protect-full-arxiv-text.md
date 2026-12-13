# Plan 033: Keep RSS abstracts from replacing full arXiv text

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 0f37b7ac..HEAD -- convex/http.ts convex/sources.ts convex/externalSource.ts convex/arxivIntake.test.ts docs/n8n.md plans/README.md` and `git status --short` first. Confirm 025 has landed in the checkout, not just in the ledger. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: [025](./025-preserve-source-text.md)
- **Category**: bug
- **Planned at**: commit `0f37b7ac`, 2026-12-12
- **Initial status**: TODO. The index tracks execution.

## Why this matters

The URL and RSS HTTP endpoints deliberately identify an arXiv paper by the same versionless key. A later abstract can overwrite the full article and cause another extraction. A field named `summaryText` is not enough to classify quality: the documented integration also uses it for full readability text.

## Current state

`convex/sourceUtils.ts:28-38` and `convex/sourceUtils.test.ts:90-106` establish cross-feed and URL identity. Keep that behavior. The HTTP handler maps the feed text to the same field as direct URL intake:

`convex/http.ts:170-177`

```ts
      type: "rss",
      title: payload.title,
      canonicalUrl: payload.link,
      publishedAt: payload.publishedAt,
      feedUrl: payload.feedUrl,
      rssGuid: payload.guid,
      rawText: payload.summaryText,
    });
```

`convex/sourceUtils.test.ts:100-106`

```ts
    expect(csSd).toBe("arxiv:2603.27528");
    expect(eessAs).toBe(csSd);
    expect(
      generateDedupeKey("url", {
        canonicalUrl: "https://arxiv.org/abs/2603.27528",
      }),
    ).toBe(csSd);
```

`docs/n8n.md:76-80` permits readability content in `summaryText`. The native poller at `convex/ingest.ts:338-348` already skips known keys. The policy belongs in the transaction that reads the existing Source, not in a preceding HTTP query. At the audited revision the change detector is in `convex/sources.ts`; prerequisite 025 moves it to `convex/externalSource.ts` and normalizes blank inputs first:

`convex/sources.ts:825-830`

```ts
  const contentChanged = Boolean(
    text &&
      rawTextSha256 &&
      (rawTextSha256 !== existing.rawTextSha256 ||
        existing.status === "ingested"),
  );
```

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Setup if needed | `vp install` | Exit 0, all four packages ready |
| Focused tests | `APP_ENV=test vp test convex/arxivIntake.test.ts convex/sourceUtils.test.ts convex/externalSourceText.test.ts` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0 |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. Check the current size baseline before editing. Never raise or bypass it.

- `convex/http.ts`: existing.
- `convex/sources.ts`: existing, 53,025 bytes maximum at planning time.
- `convex/externalSource.ts`: from 025.
- `convex/arxivIntake.test.ts`: create.
- `docs/n8n.md`: existing.

### Out of scope and constraints

Limit the new precedence rule to incoming RSS on `arxiv:` keys. Preserve URL upgrades, ordinary feed behavior, archived and recovered rows, creator and original type, existing title and tag patch conventions and the response shape. Do not infer completeness from character count, rewrite existing records, change the canonical key, fetch a paper, or modify a running n8n workflow.

## Git workflow

Use the assigned implementation branch or `advisor/033-protect-full-arxiv-text`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(convex): keep RSS abstracts from replacing full arXiv text`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Reproduce with both HTTP routes

Create `convex/arxivIntake.test.ts`. Use `convexTest(schema, modules)`, fake timers and `t.fetch` with inert locally stubbed ingest configuration. Restore the environment and timers. Post `/ingest/url` with an arXiv abstract URL and full text, mark the row extracted, then post `/ingest/rssItem` with a versioned OAI GUID, feed URL, link and a shorter abstract. Assert one ID, unchanged body, hash, status and passage-job count. Do not log request headers.

**Verify.** `APP_ENV=test vp test convex/arxivIntake.test.ts convex/sourceUtils.test.ts convex/externalSourceText.test.ts`. The new URL-first case fails on the replaced body. Identity and blank-body tests stay green.

### 2. Carry text quality as a transport hint

Add optional `textKind: "summary" | "full"` to the RSS request shape in `convex/http.ts` and validate it at runtime. Reject unknown supplied values with HTTP 400 before mutation. Keep accepting `summaryText` and requests with no new field. Forward a separate optional `rssTextKind` to `internal.sources.upsertExternal` with a matching literal union validator in `convex/sources.ts`. Remove it from the row arguments before any insert or patch. Pass it separately to the pure intake decision in `externalSource.ts`.

**Verify.** `vp run typecheck:scripts` exits 0. `APP_ENV=test vp test convex/arxivIntake.test.ts -t 'transport'` passes a test group named `transport` covering a first insert with and without the field, invalid input and the absence of `rssTextKind` on stored rows.

### 3. Apply a conservative collision rule

After the archive and recovery checks and blank normalization, but before hashing, compare the incoming type, key, hint and existing nonblank body. On an arXiv collision, an RSS summary or unmarked RSS payload may fill an empty Source but must not replace already populated text. Omit the candidate body and any associated transcript from that patch. Preserve metadata unrelated to the delivery and allow the existing feed metadata updates. Do not trust the stored type as a completeness marker: the original type survives a URL upgrade.

Allow an explicit full delivery and a direct URL article to use normal replacement semantics. Equal bytes are still idempotent. Never persist the transport hint as a new Source field. Check the matrix below, including an RSS-created Source later upgraded by URL and then delivered by RSS again.

**Verify.** `APP_ENV=test vp test convex/arxivIntake.test.ts convex/sourceUtils.test.ts convex/externalSourceText.test.ts`. Both delivery orders pass, a genuine full replacement queues exactly one passage refresh, and an ignored downgrade returns `contentChanged: false`.

### 4. Explain the compatibility choice

In `docs/n8n.md` document the optional field, the conservative unmarked behavior for populated arXiv rows, the unchanged first delivery, and when to send `full`. Add examples for an abstract and a readability body using invented text and no credentials. Existing integrations sending full replacements in an unmarked field must opt in to replace populated arXiv content. Call this out before deployment.

**Verify.** `rg -n 'textKind|summaryText|arXiv' docs/n8n.md` shows both formats and the collision rule. `APP_ENV=test vp test convex/sourceRecovery.test.ts convex/arxivIntake.test.ts` exits 0.

## Test plan

Use the versioned identifiers in the identity test. Cover URL then abstract, RSS then URL then abstract, a longer summary than the stored paper, first summary, omitted hint, shorter explicit full replacement, identical repeat, whitespace, malformed hint, ordinary non-arXiv RSS replacement and operator-owned rows. Assert content, status, hash, identity, original creator and type, job delta and no extra fields. Do not drain passage indexing.

## Done criteria

- [ ] Both delivery orders retain one Source and the full body. Only a legitimate replacement changes the hash and schedules indexing.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 033 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review for implementation unless explicitly assigned to the dispatcher. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if a maintained producer needs unmarked RSS replacements on populated arXiv rows and cannot supply the hint. Get a policy decision rather than guessing by length or disabling all feed updates. Stop if the prerequisite helper has a different ownership policy or if provenance would overwrite recovery metadata.

## Maintenance notes

Keep the producer contract next to both examples. A future version-aware arXiv importer or a policy for replacing one abstract with another needs explicit provenance. This rule prevents downgrades without claiming it can identify old stored abstracts.
