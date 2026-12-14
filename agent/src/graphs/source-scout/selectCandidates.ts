import { generateDedupeKey } from "../../../../convex/shared/sourceIdentity.js";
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

// Lower is a better representative: a publisher page, then a PDF the HTML
// crawler cannot read, then a DOI resolver link.
function usability(url: string): number {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "doi.org" || host === "dx.doi.org") return 2;
    // A .pdf file or a publisher PDF route such as /doi/pdf/ or /doi/epdf/.
    return /\.pdf$|\/e?pdf(?:\/|$)/i.test(parsed.pathname) ? 1 : 0;
  } catch {
    return 0;
  }
}

/**
 * Preflight URLs for the selected works, bounded by the tool's limit: every
 * candidate's own spellings first, then its aliases' provider spellings.
 */
export function preflightUrls(spellings: SourceSelection["spellings"]) {
  const primary = spellings.flatMap((urls) => urls.slice(0, 2));
  const aliases = spellings.flatMap((urls) => urls.slice(2));
  return [...new Set([...primary, ...aliases])].slice(0, MAX_PREFLIGHT_URLS);
}

/**
 * The run's Source candidates: one per Dedupe Key, so aliases of one work use
 * one ingest slot. The most usable alias represents the work, the first judged
 * among equals. Each distinct gap gets a slot before any gap gets a second.
 */
export function selectSourceCandidates(
  judgments: ScoutJudgment[],
): SourceSelection {
  const works = new Map<
    string,
    { chosen: SourceJudgment; aliases: SourceJudgment[] }
  >();
  const sources = judgments.filter(
    (judgment): judgment is SourceJudgment =>
      judgment.verdict?.kind === "source",
  );
  for (const judgment of sources) {
    const key = generateDedupeKey("url", {
      canonicalUrl: judgment.searchHit.result.url,
    });
    const work = works.get(key);
    if (!work) {
      works.set(key, { chosen: judgment, aliases: [judgment] });
      continue;
    }
    work.aliases.push(judgment);
    if (
      usability(judgment.searchHit.result.url) <
      usability(work.chosen.searchHit.result.url)
    )
      work.chosen = judgment;
  }
  const representatives = [...works.values()];
  const selected: typeof representatives = [];
  const selectedGaps = new Set<string>();
  for (const work of representatives) {
    if (selectedGaps.has(work.chosen.verdict.targetGap)) continue;
    selected.push(work);
    selectedGaps.add(work.chosen.verdict.targetGap);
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
