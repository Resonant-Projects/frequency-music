import { generateDedupeKey } from "../../../convex/shared/sourceIdentity.js";

// Prefer a publisher page, then a DOI resolver that may redirect to one.
// Direct PDFs require a separate scraper.
export function capturePriority(url: string): number {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "doi.org" || host === "dx.doi.org") return 1;
    // A .pdf file or a publisher PDF route such as /doi/pdf/ or /doi/epdf/.
    return /\.pdf$|\/e?pdf(?:\/|$)/i.test(parsed.pathname) ? 2 : 0;
  } catch {
    return 0;
  }
}

// Preserve different search results for judgment while space remains. Once
// full, a later provider can still offer a better route to an admitted work.
export function searchResultSlot(
  results: readonly { url: string }[],
  maxResults: number,
  url: string,
  existingSlot: number | undefined,
): number {
  if (existingSlot === undefined && results.length < maxResults)
    return results.length;
  const priority = capturePriority(url);
  const key = generateDedupeKey("url", { canonicalUrl: url });
  return results.findIndex(
    (prior, index) =>
      (existingSlot === undefined || index === existingSlot) &&
      priority < capturePriority(prior.url) &&
      generateDedupeKey("url", { canonicalUrl: prior.url }) === key,
  );
}
