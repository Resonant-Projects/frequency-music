// Final Passage selection for a search response, shared by the Convex search
// and any in-process caller. Retrieval, readiness, live Source reads and the
// archive filter stay with the caller; this module decides what is returned.
import {
  clampPassageLimit,
  packPassages,
  type PassageHit,
  type PassageSearchResult,
} from "./passages";

/**
 * Select the response passages from eligible hits already ranked best first.
 * Each Source's first hit comes before any repeated hit from a Source already
 * represented, so overlapping windows from one Source cannot spend the result
 * count or the character budget first. Packing runs over every candidate
 * before the clamped limit is applied, so a hit that does not fit cannot
 * displace a later, shorter one. Everything not returned counts as omitted.
 */
export function selectPassages<SourceId extends string>(
  ranked: readonly PassageHit<SourceId>[],
  requestedLimit?: number,
): PassageSearchResult<SourceId> {
  const limit = clampPassageLimit(requestedLimit);
  const seenSources = new Set<SourceId>();
  const distinct: PassageHit<SourceId>[] = [];
  const repeated: PassageHit<SourceId>[] = [];
  for (const hit of ranked) {
    if (seenSources.has(hit.sourceId)) repeated.push(hit);
    else {
      seenSources.add(hit.sourceId);
      distinct.push(hit);
    }
  }
  const packed = packPassages([...distinct, ...repeated]);
  const passages = packed.passages.slice(0, limit);
  const omitted = ranked.length - passages.length;
  return {
    passages,
    omitted,
    truncated: omitted > 0 || passages.some((passage) => passage.truncated),
  };
}
