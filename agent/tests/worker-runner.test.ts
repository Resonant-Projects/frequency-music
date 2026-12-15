import { describe, expect, test } from "vite-plus/test";

import {
  DEFAULT_WORKER_POLL_INTERVAL_MS,
  normalizeConvexSiteUrlEnv,
  PRODUCTION_CONVEX_QUERY_ORIGIN,
  resolveConvexSiteUrl,
  resolveWorkerPollIntervalMs,
} from "../src/worker/config";

describe("worker runner config", () => {
  test("validates the poll interval and falls back on invalid values", () => {
    expect(resolveWorkerPollIntervalMs(undefined)).toBe(
      DEFAULT_WORKER_POLL_INTERVAL_MS,
    );
    expect(resolveWorkerPollIntervalMs("2500")).toBe(2500);
    expect(resolveWorkerPollIntervalMs("2500.9")).toBe(2500);
    expect(resolveWorkerPollIntervalMs("0")).toBe(
      DEFAULT_WORKER_POLL_INTERVAL_MS,
    );
    expect(resolveWorkerPollIntervalMs("-1")).toBe(
      DEFAULT_WORKER_POLL_INTERVAL_MS,
    );
    expect(resolveWorkerPollIntervalMs("not-a-number")).toBe(
      DEFAULT_WORKER_POLL_INTERVAL_MS,
    );
  });

  test("never copies a Convex query URL into CONVEX_SITE_URL", () => {
    const originalSiteUrl = process.env.CONVEX_SITE_URL;
    const originalUrl = process.env.CONVEX_URL;
    const originalSelfHostedUrl = process.env.CONVEX_SELF_HOSTED_URL;

    try {
      Reflect.deleteProperty(process.env, "CONVEX_SITE_URL");
      process.env.CONVEX_URL = "https://convex.example";
      process.env.CONVEX_SELF_HOSTED_URL = "https://self-hosted.example";
      normalizeConvexSiteUrlEnv();
      expect(process.env.CONVEX_SITE_URL).toBeUndefined();

      process.env.CONVEX_SITE_URL = " https://site.example ";
      normalizeConvexSiteUrlEnv();
      expect(process.env.CONVEX_SITE_URL).toBe("https://site.example");

      process.env.CONVEX_SITE_URL = "https://convex.example/";
      expect(() => normalizeConvexSiteUrlEnv()).toThrow(
        "CONVEX_SITE_URL (https://convex.example) is a Convex query origin",
      );
    } finally {
      if (originalSiteUrl === undefined) delete process.env.CONVEX_SITE_URL;
      else process.env.CONVEX_SITE_URL = originalSiteUrl;

      if (originalUrl === undefined)
        Reflect.deleteProperty(process.env, "CONVEX_URL");
      else process.env.CONVEX_URL = originalUrl;

      if (originalSelfHostedUrl === undefined)
        Reflect.deleteProperty(process.env, "CONVEX_SELF_HOSTED_URL");
      else process.env.CONVEX_SELF_HOSTED_URL = originalSelfHostedUrl;
    }
  });
});

describe("resolveConvexSiteUrl", () => {
  const none = {
    CONVEX_SITE_URL: undefined,
    CONVEX_URL: undefined,
    CONVEX_SELF_HOSTED_URL: undefined,
  };

  test("routes HTTP tools to the production HTTP actions origin", () => {
    expect(
      resolveConvexSiteUrl({
        ...none,
        CONVEX_SITE_URL: "https://convex-http.resonantprojects.art",
        CONVEX_URL: PRODUCTION_CONVEX_QUERY_ORIGIN,
        CONVEX_SELF_HOSTED_URL: PRODUCTION_CONVEX_QUERY_ORIGIN,
      }),
    ).toBe("https://convex-http.resonantprojects.art");
  });

  test("refuses the production query origin even when no query URL is set", () => {
    expect(() =>
      resolveConvexSiteUrl({
        ...none,
        CONVEX_SITE_URL: PRODUCTION_CONVEX_QUERY_ORIGIN,
      }),
    ).toThrow("is a Convex query origin");
    for (const siteUrl of [
      "http://convex.resonantprojects.art",
      "https://convex.resonantprojects.art:8443/actions",
    ]) {
      expect(() =>
        resolveConvexSiteUrl({ ...none, CONVEX_SITE_URL: siteUrl }),
      ).toThrow("is a Convex query origin");
    }
  });

  test("does not fall back to CONVEX_URL or CONVEX_SELF_HOSTED_URL", () => {
    expect(
      resolveConvexSiteUrl({
        ...none,
        CONVEX_URL: PRODUCTION_CONVEX_QUERY_ORIGIN,
        CONVEX_SELF_HOSTED_URL: PRODUCTION_CONVEX_QUERY_ORIGIN,
      }),
    ).toBeUndefined();
    expect(resolveConvexSiteUrl({ ...none, CONVEX_SITE_URL: "  " })).toBe(
      undefined,
    );
  });

  test("a DNS root dot does not turn a query endpoint into an HTTP actions site", () => {
    expect(() =>
      resolveConvexSiteUrl({
        ...none,
        CONVEX_SITE_URL: PRODUCTION_CONVEX_QUERY_ORIGIN + ".",
      }),
    ).toThrow("is a Convex query origin");
    expect(() =>
      resolveConvexSiteUrl({
        ...none,
        CONVEX_SITE_URL: "http://localhost.:3210",
        CONVEX_URL: "http://localhost:3210",
      }),
    ).toThrow("is a Convex query origin");
  });

  test("keeps an explicit isolated local HTTP actions origin", () => {
    expect(
      resolveConvexSiteUrl({
        CONVEX_SITE_URL: "http://127.0.0.1:3211",
        CONVEX_URL: "http://127.0.0.1:3210",
        CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3210",
      }),
    ).toBe("http://127.0.0.1:3211");
  });

  test("refuses a site URL that equals the configured local query origin", () => {
    expect(() =>
      resolveConvexSiteUrl({
        ...none,
        CONVEX_SITE_URL: "http://127.0.0.1:3210",
        CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3210",
      }),
    ).toThrow("is a Convex query origin");
  });

  test("keeps a local proxy that serves both APIs under one origin", () => {
    expect(
      resolveConvexSiteUrl({
        CONVEX_SITE_URL: "http://127.0.0.1:8080/actions",
        CONVEX_URL: "http://127.0.0.1:8080/convex",
        CONVEX_SELF_HOSTED_URL: undefined,
      }),
    ).toBe("http://127.0.0.1:8080/actions");
    expect(() =>
      resolveConvexSiteUrl({
        CONVEX_SITE_URL: "http://127.0.0.1:8080/convex/",
        CONVEX_URL: "http://127.0.0.1:8080/convex",
        CONVEX_SELF_HOSTED_URL: undefined,
      }),
    ).toThrow("is a Convex query origin");
  });

  test("rejects an unparseable site URL", () => {
    expect(() =>
      resolveConvexSiteUrl({ ...none, CONVEX_SITE_URL: "not a url" }),
    ).toThrow("CONVEX_SITE_URL is not a valid URL.");
  });
});
