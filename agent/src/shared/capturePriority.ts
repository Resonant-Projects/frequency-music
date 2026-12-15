// Prefer a publisher page, then a DOI resolver that may redirect to one.
// Direct PDFs require a separate scraper.
export function capturePriority(url: string): number {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "doi.org" || host === "dx.doi.org") return 1;
    // A .pdf file or a publisher PDF route such as /doi/pdf/ or /doi/epdf/.
    return /\.pdf$|\/e?pdf(?:\/|$)/i.test(parsed.pathname) ? 2 : 0;
  } catch {
    return 0;
  }
}
