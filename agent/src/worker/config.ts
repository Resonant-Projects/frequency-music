export const DEFAULT_WORKER_POLL_INTERVAL_MS = 15000;

export function resolveWorkerPollIntervalMs(value: string | undefined): number {
  if (value === undefined) return DEFAULT_WORKER_POLL_INTERVAL_MS;
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_WORKER_POLL_INTERVAL_MS;
}

/** Query, mutation and action origin of the self-hosted production backend. */
export const PRODUCTION_CONVEX_QUERY_ORIGIN =
  "https://convex.resonantprojects.art";

type ConvexSiteEnv = Readonly<
  Partial<
    Record<"CONVEX_SITE_URL" | "CONVEX_URL" | "CONVEX_SELF_HOSTED_URL", string>
  >
>;

function originOf(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return undefined;
  }
}

/**
 * HTTP actions, including /agent-tools/*, are served only from CONVEX_SITE_URL.
 * CONVEX_URL and CONVEX_SELF_HOSTED_URL name the query origin, which never
 * serves them, so they are not fallbacks and the site URL may not equal them.
 */
export function resolveConvexSiteUrl(
  env: ConvexSiteEnv = process.env,
): string | undefined {
  const siteUrl = env.CONVEX_SITE_URL?.trim();
  if (!siteUrl) return undefined;
  const siteOrigin = originOf(siteUrl);
  if (!siteOrigin) throw new Error("CONVEX_SITE_URL is not a valid URL.");
  const queryOrigins = [
    PRODUCTION_CONVEX_QUERY_ORIGIN,
    originOf(env.CONVEX_URL),
    originOf(env.CONVEX_SELF_HOSTED_URL),
  ];
  if (queryOrigins.includes(siteOrigin)) {
    throw new Error(
      `CONVEX_SITE_URL (${siteOrigin}) is a Convex query origin. Set it to the HTTP actions origin, such as https://convex-http.resonantprojects.art.`,
    );
  }
  return siteUrl;
}

export function normalizeConvexSiteUrlEnv(): void {
  const convexSiteUrl = resolveConvexSiteUrl();
  if (convexSiteUrl) process.env.CONVEX_SITE_URL = convexSiteUrl;
}
