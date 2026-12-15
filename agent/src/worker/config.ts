import {
  parseConvexEndpoint,
  PRODUCTION_CONVEX_QUERY_ORIGIN,
  rejectEndpointCredentials,
} from "../../../convex/shared/convexEndpoint.js";

export { PRODUCTION_CONVEX_QUERY_ORIGIN };

export const DEFAULT_WORKER_POLL_INTERVAL_MS = 15000;

export function resolveWorkerPollIntervalMs(value: string | undefined): number {
  if (value === undefined) return DEFAULT_WORKER_POLL_INTERVAL_MS;
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_WORKER_POLL_INTERVAL_MS;
}

type ConvexSiteEnv = Readonly<
  Partial<
    Record<"CONVEX_SITE_URL" | "CONVEX_URL" | "CONVEX_SELF_HOSTED_URL", string>
  >
>;

function parseUrl(value: string | undefined): URL | undefined {
  if (!value?.trim()) return undefined;
  try {
    return parseConvexEndpoint(value.trim());
  } catch {
    return undefined;
  }
}

/** Origin plus path, so a local proxy may serve both APIs under one origin. */
function endpointBase(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * HTTP actions, including /agent-tools/*, are served only from CONVEX_SITE_URL.
 * CONVEX_URL and CONVEX_SELF_HOSTED_URL name the query endpoint, which never
 * serves them, so they are not fallbacks and the site URL may not equal them.
 */
export function resolveConvexSiteUrl(
  env: ConvexSiteEnv = process.env,
): string | undefined {
  const siteUrl = env.CONVEX_SITE_URL?.trim();
  if (!siteUrl) return undefined;
  const site = parseUrl(siteUrl);
  if (!site) throw new Error("CONVEX_SITE_URL is not a valid URL.");
  rejectEndpointCredentials(site, "CONVEX_SITE_URL");
  const queryBases = [env.CONVEX_URL, env.CONVEX_SELF_HOSTED_URL]
    .map(parseUrl)
    .filter((url) => url !== undefined)
    .map(endpointBase);
  if (
    site.hostname === new URL(PRODUCTION_CONVEX_QUERY_ORIGIN).hostname ||
    queryBases.includes(endpointBase(site))
  ) {
    throw new Error(
      `CONVEX_SITE_URL (${site.origin}) is a Convex query origin. Set it to the HTTP actions origin, such as https://convex-http.resonantprojects.art.`,
    );
  }
  return siteUrl;
}

export function normalizeConvexSiteUrlEnv(): void {
  const convexSiteUrl = resolveConvexSiteUrl();
  if (convexSiteUrl) process.env.CONVEX_SITE_URL = convexSiteUrl;
}
