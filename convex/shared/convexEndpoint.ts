export const PRODUCTION_CONVEX_QUERY_ORIGIN =
  "https://convex.resonantprojects.art";

// DNS accepts an optional root dot. Remove it for comparisons only, keeping
// the operator's original URL for requests and exact deployment checks.
export function parseConvexEndpoint(value: string): URL {
  const url = new URL(value);
  if (url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  return url;
}

// Fetch rejects userinfo and includes the entire URL in its error message.
export function rejectEndpointCredentials(url: URL, label: string): void {
  if (url.username || url.password) {
    throw new Error(`${label} must not contain credentials.`);
  }
}
