import { generateDedupeKey } from "../../../../convex/shared/sourceIdentity.js";
import type { ScoutJudgment } from "../../state/sourceScoutState.js";
import { MAX_INGESTS_PER_RUN } from "./config.js";

export type SourceJudgment = Extract<ScoutJudgment, { verdict: object }>;

export type SourceSelection = {
  candidates: SourceJudgment[];
  // Judged URLs set aside because a selected candidate names the same work.
  mergedAliases: Array<{ url: string; aliases: string[] }>;
};

function isDoiResolver(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "doi.org" || host === "dx.doi.org";
  } catch {
    return false;
  }
}

/**
 * The run's Source candidates: one per Dedupe Key, so aliases of one work use
 * one ingest slot. A publisher page represents its work over a DOI resolver
 * link. Each distinct gap gets a slot before any gap gets a second one.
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
      isDoiResolver(work.chosen.searchHit.result.url) &&
      !isDoiResolver(judgment.searchHit.result.url)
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
