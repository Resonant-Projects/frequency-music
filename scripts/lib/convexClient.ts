import "varlock/auto-load";
import { ConvexHttpClient } from "convex/browser";

import {
  parseConvexEndpoint,
  PRODUCTION_CONVEX_QUERY_ORIGIN as SELF_HOSTED_PRODUCTION_URL,
  rejectEndpointCredentials,
} from "../../convex/shared/convexEndpoint";

export { SELF_HOSTED_PRODUCTION_URL };

interface ConvexClientOptions {
  useCurrentDeploymentDefault?: boolean;
}

type ConvexTargetEnv = Readonly<
  Partial<Record<"CONVEX_SELF_HOSTED_URL" | "CONVEX_URL", string>>
>;

export type ConvexTargetKind = "production" | "local" | "other";

export interface ConvexTarget {
  url: string;
  kind: ConvexTargetKind;
  /** Origin only: never userinfo, path or query. */
  safeOrigin: string;
}

function setting(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseTarget(name: string, value: string): URL {
  try {
    return parseConvexEndpoint(value);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

function classify(url: URL): ConvexTargetKind {
  if (url.origin === SELF_HOSTED_PRODUCTION_URL) return "production";
  return isLoopback(url.hostname) ? "local" : "other";
}

/**
 * CONVEX_SELF_HOSTED_URL is canonical and CONVEX_URL is its compatibility
 * alias. Either may be set alone; both set to different origins is refused
 * rather than resolved by precedence.
 */
export function resolveConvexTarget(
  env: ConvexTargetEnv = process.env,
  options: ConvexClientOptions = {},
): ConvexTarget {
  const canonical = setting(env.CONVEX_SELF_HOSTED_URL);
  const alias = setting(env.CONVEX_URL);
  const canonicalUrl = canonical
    ? parseTarget("CONVEX_SELF_HOSTED_URL", canonical)
    : undefined;
  const aliasUrl = alias ? parseTarget("CONVEX_URL", alias) : undefined;
  if (canonicalUrl && aliasUrl && canonicalUrl.href !== aliasUrl.href) {
    throw new Error(
      `CONVEX_SELF_HOSTED_URL (${canonicalUrl.origin}) and its alias CONVEX_URL (${aliasUrl.origin}) name different Convex targets. Set one, or set both to the same URL.`,
    );
  }
  const chosen =
    canonicalUrl ??
    aliasUrl ??
    (options.useCurrentDeploymentDefault
      ? new URL(SELF_HOSTED_PRODUCTION_URL)
      : undefined);
  if (!chosen) {
    throw new Error(
      "Set CONVEX_SELF_HOSTED_URL (or its alias CONVEX_URL) in .env.local",
    );
  }
  return {
    url: canonical ?? alias ?? SELF_HOSTED_PRODUCTION_URL,
    kind: classify(chosen),
    safeOrigin: chosen.origin,
  };
}

const TARGET_LABEL: Record<ConvexTargetKind, string> = {
  production: "self-hosted production",
  local: "isolated local",
  other: "non-production self-hosted",
};

export function describeConvexTarget(target: ConvexTarget): string {
  return `[convex] target: ${TARGET_LABEL[target.kind]} ${target.safeOrigin}`;
}

let announced: string | undefined;

/** Writes the target line to stderr once per process, so stdout stays data. */
function announce(target: ConvexTarget): void {
  const line = describeConvexTarget(target);
  if (announced === line) return;
  announced = line;
  process.stderr.write(`${line}\n`);
}

export function getConvexUrl(options: ConvexClientOptions = {}): string {
  const target = resolveConvexTarget(process.env, options);
  rejectEndpointCredentials(new URL(target.url), "Convex API URL");
  announce(target);
  return target.url;
}

export function getConvexClient(
  options: ConvexClientOptions = {},
): ConvexHttpClient {
  return new ConvexHttpClient(getConvexUrl(options));
}

export function getDevBypassSecret(): string {
  const secret = process.env.AUTH_BYPASS_SECRET;
  if (!secret) {
    throw new Error("Set AUTH_BYPASS_SECRET in .env.local or 1Password");
  }
  return secret;
}
