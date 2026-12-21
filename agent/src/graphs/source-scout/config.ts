export const MAX_SEARCH_CALLS = 10;
export const MAX_INGESTS_PER_RUN = 15;
export const INGEST_CONCURRENCY = 4;
// findExistingSourceUrls accepts at most this many URLs per call.
export const MAX_PREFLIGHT_URLS = 50;
export const MAX_FEED_PROPOSALS_PER_RUN = 5;
export const MAX_RESULTS_PER_SEARCH = 5;
// A recapture run retries Scout URL-only Sources, a few crawls at a time.
export const MAX_RECAPTURES_PER_RUN = 100;
export const RECAPTURE_CONCURRENCY = 4;
// Backlog pages (200 ingested URL Sources each) one recapture run reads.
export const MAX_BACKLOG_PAGES = 25;
