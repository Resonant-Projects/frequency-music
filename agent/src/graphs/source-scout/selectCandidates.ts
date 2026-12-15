import { generateDedupeKey } from "../../../../convex/shared/sourceIdentity.js";
import { capturePriority } from "../../shared/capturePriority.js";
import type { ScoutJudgment } from "../../state/sourceScoutState.js";
import { MAX_INGESTS_PER_RUN, MAX_PREFLIGHT_URLS } from "./config.js";

export type SourceJudgment = Extract<ScoutJudgment, { verdict: object }>;

export type SourceSelection = {
  candidates: SourceJudgment[];
  // Per candidate: its URL, then provider spellings any alias carried. They
  // can key differently from the URL, so preflight checks each of them.
  spellings: Array<[string, ...string[]]>;
  // Judged URLs set aside because a selected candidate names the same work.
  mergedAliases: Array<{ url: string; aliases: string[] }>;
};

type Work = {
  chosen: SourceJudgment;
  aliases: SourceJudgment[];
};

function keyOf(canonicalUrl: string) {
  return generateDedupeKey("url", { canonicalUrl });
}

function priority(judgment: SourceJudgment) {
  return capturePriority(judgment.searchHit.result.url);
}

// If a gap is taken, the earlier work can move to an equally readable
// alias for another gap. Only change its judgment if that frees a slot.
function assignGap(
  work: Work,
  owners: Map<string, Work>,
  visited = new Set<string>(),
): boolean {
  const best = priority(work.chosen);
  const choices = work.aliases.filter((alias) => priority(alias) === best);
  const available = choices.find(
    (alias) => !owners.has(alias.verdict.targetGap),
  );
  if (available) {
    work.chosen = available;
    owners.set(available.verdict.targetGap, work);
    return true;
  }
  for (const alias of choices) {
    const gap = alias.verdict.targetGap;
    const owner = owners.get(gap);
    if (!owner || visited.has(gap)) continue;
    visited.add(gap);
    if (!assignGap(owner, owners, visited)) continue;
    work.chosen = alias;
    owners.set(gap, work);
    return true;
  }
  return false;
}

/**
 * Preflight URLs for the selected works, bounded by the tool's limit: every
 * candidate's own spellings first, then its aliases' provider spellings.
 */
export function preflightUrls(spellings: SourceSelection["spellings"]) {
  const primary = spellings.flatMap((urls) => urls.slice(0, 2));
  const aliases = spellings.flatMap((urls) => urls.slice(2));
  const urls = [...new Set([...primary, ...aliases])];
  if (urls.length <= MAX_PREFLIGHT_URLS) return urls;

  // Prioritize new keys over extra spellings of a key already checked.
  const first = new Set(primary);
  const keys = new Set(primary.map(keyOf));
  for (const url of aliases) {
    const key = keyOf(url);
    if (keys.has(key)) continue;
    first.add(url);
    keys.add(key);
  }
  return [...new Set([...first, ...urls])].slice(0, MAX_PREFLIGHT_URLS);
}

/**
 * The run's Source candidates: one per Dedupe Key, so aliases of one work use
 * one ingest slot. Among equally usable aliases, cover distinct research gaps
 * before spending a second slot on any gap.
 */
export function selectSourceCandidates(
  judgments: ScoutJudgment[],
): SourceSelection {
  const works = new Map<string, Work>();
  const sources = judgments.filter(
    (judgment): judgment is SourceJudgment =>
      judgment.verdict?.kind === "source",
  );
  for (const judgment of sources) {
    const key = keyOf(judgment.searchHit.result.url);
    const work = works.get(key);
    if (!work) {
      works.set(key, { chosen: judgment, aliases: [judgment] });
      continue;
    }
    work.aliases.push(judgment);
    if (priority(judgment) < priority(work.chosen)) work.chosen = judgment;
  }
  const representatives = [...works.values()];
  const selected: typeof representatives = [];
  const owners = new Map<string, Work>();
  for (const work of representatives) {
    if (!assignGap(work, owners)) continue;
    selected.push(work);
    if (selected.length === MAX_INGESTS_PER_RUN) break;
  }
  for (const work of representatives) {
    if (selected.length === MAX_INGESTS_PER_RUN) break;
    if (!selected.includes(work)) selected.push(work);
  }
  return {
    candidates: selected.map((work) => work.chosen),
    spellings: selected.map(({ aliases, chosen: { searchHit } }) => [
      searchHit.result.url,
      ...new Set(
        [searchHit, ...aliases.map((alias) => alias.searchHit)].flatMap(
          ({ result }) =>
            result.providerUrl && result.providerUrl !== searchHit.result.url
              ? [result.providerUrl]
              : [],
        ),
      ),
    ]),
    mergedAliases: selected.flatMap(({ aliases, chosen }) => {
      const url = chosen.searchHit.result.url;
      const others = [
        ...new Set(
          aliases
            .map((alias) => alias.searchHit.result.url)
            .filter((alias) => alias !== url),
        ),
      ];
      return others.length ? [{ url, aliases: others }] : [];
    }),
  };
}
