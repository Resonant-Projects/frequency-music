import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

// Declared before the module under test is imported: `convexClient` pulls in
// `varlock/auto-load` as a side effect, which would otherwise resolve secrets
// from `.env.local`/1Password and make these tests environment-dependent.
vi.mock("varlock/auto-load", () => ({}));

import {
  describeConvexTarget,
  getConvexUrl,
  getDevBypassSecret,
  resolveConvexTarget,
} from "./convexClient";

const SAVED = {
  CONVEX_SELF_HOSTED_URL: process.env.CONVEX_SELF_HOSTED_URL,
  CONVEX_URL: process.env.CONVEX_URL,
  AUTH_BYPASS_SECRET: process.env.AUTH_BYPASS_SECRET,
};

function restore() {
  for (const [key, value] of Object.entries(SAVED)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("getConvexUrl", () => {
  const stderr = vi.fn(() => true);
  beforeEach(() => {
    stderr.mockClear();
    Reflect.deleteProperty(process.env, "CONVEX_SELF_HOSTED_URL");
    Reflect.deleteProperty(process.env, "CONVEX_URL");
    vi.spyOn(process.stderr, "write").mockImplementation(stderr);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    restore();
  });

  test("throws when neither env var is set", () => {
    expect(() => getConvexUrl()).toThrow(
      "Set CONVEX_SELF_HOSTED_URL (or its alias CONVEX_URL) in .env.local",
    );
  });

  test("can preserve the current HTTP default for scripts that already had it", () => {
    expect(getConvexUrl({ useCurrentDeploymentDefault: true })).toBe(
      "https://convex.resonantprojects.art",
    );
  });

  test.each(["CONVEX_SELF_HOSTED_URL", "CONVEX_URL"])(
    "rejects credentials in %s before handing the URL to a client",
    (name) => {
      process.env[name] = WITH_CREDENTIALS;
      expect(() => getConvexUrl()).toThrow(
        /^Convex API URL must not contain credentials\.$/,
      );
      expect(stderr).not.toHaveBeenCalled();
    },
  );

  test("uses CONVEX_URL when it is the only one set", () => {
    process.env.CONVEX_URL = "http://only-url.example";
    expect(getConvexUrl()).toBe("http://only-url.example");
  });

  test("uses CONVEX_SELF_HOSTED_URL when it is the only one set", () => {
    process.env.CONVEX_SELF_HOSTED_URL = "http://self-hosted.example";
    expect(getConvexUrl()).toBe("http://self-hosted.example");
  });

  test("refuses CONVEX_SELF_HOSTED_URL and CONVEX_URL naming different targets", () => {
    process.env.CONVEX_SELF_HOSTED_URL = "http://self-hosted.example";
    process.env.CONVEX_URL = "http://other.example";
    expect(() => getConvexUrl()).toThrow(
      "CONVEX_SELF_HOSTED_URL (http://self-hosted.example) and its alias CONVEX_URL (http://other.example) name different Convex targets",
    );
    expect(() => getConvexUrl({ useCurrentDeploymentDefault: true })).toThrow(
      "name different Convex targets",
    );
  });
});

const PRODUCTION = "https://convex.resonantprojects.art";

function kindOf(url: string) {
  return resolveConvexTarget({ CONVEX_SELF_HOSTED_URL: url, CONVEX_URL: url })
    .kind;
}

function resolveUnparseable() {
  return resolveConvexTarget({
    CONVEX_SELF_HOSTED_URL: "not a url secret-token",
    CONVEX_URL: undefined,
  });
}

const WITH_CREDENTIALS =
  "https://operator:hunter2@convex.resonantprojects.art/api?token=abc";

function resolveConflictWithCredentials() {
  return resolveConvexTarget({
    CONVEX_SELF_HOSTED_URL: WITH_CREDENTIALS,
    CONVEX_URL: "http://127.0.0.1:3210",
  });
}

describe("resolveConvexTarget", () => {
  test("accepts both names when they are equal, ignoring a root trailing slash", () => {
    expect(
      resolveConvexTarget({
        CONVEX_SELF_HOSTED_URL: PRODUCTION,
        CONVEX_URL: `${PRODUCTION}/`,
      }),
    ).toEqual({ url: PRODUCTION, kind: "production", safeOrigin: PRODUCTION });
  });

  test("recognizes the production host with a DNS root dot", () => {
    const dotted = PRODUCTION + ".";
    expect(kindOf(dotted)).toBe("production");
    expect(
      resolveConvexTarget({
        CONVEX_SELF_HOSTED_URL: dotted,
        CONVEX_URL: PRODUCTION,
      }),
    ).toEqual({ url: dotted, kind: "production", safeOrigin: PRODUCTION });
  });

  test("treats blank and whitespace values as unset", () => {
    expect(
      resolveConvexTarget({
        CONVEX_SELF_HOSTED_URL: "  ",
        CONVEX_URL: " http://127.0.0.1:3210 ",
      }).url,
    ).toBe("http://127.0.0.1:3210");
    expect(
      resolveConvexTarget({
        CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3210",
        CONVEX_URL: "",
      }).url,
    ).toBe("http://127.0.0.1:3210");
    expect(() =>
      resolveConvexTarget({ CONVEX_SELF_HOSTED_URL: "", CONVEX_URL: " " }),
    ).toThrow("Set CONVEX_SELF_HOSTED_URL");
  });

  test("does not fall back to production for missing settings unless asked", () => {
    expect(() =>
      resolveConvexTarget({
        CONVEX_SELF_HOSTED_URL: undefined,
        CONVEX_URL: undefined,
      }),
    ).toThrow("Set CONVEX_SELF_HOSTED_URL");
  });

  test("classifies production, isolated local and other targets", () => {
    expect(kindOf(PRODUCTION)).toBe("production");
    expect(kindOf("http://127.0.0.1:3210")).toBe("local");
    expect(kindOf("http://localhost:3210")).toBe("local");
    expect(kindOf("http://[::1]:3210")).toBe("local");
    expect(kindOf("http://convex.resonantprojects.art")).toBe("other");
    expect(kindOf("https://convex-http.resonantprojects.art")).toBe("other");
    expect(kindOf("http://10.0.0.5:3210")).toBe("other");
  });

  test("does not claim an unknown endpoint is self-hosted", () => {
    const target = resolveConvexTarget({
      CONVEX_URL: "https://example.convex.cloud",
    });
    expect(describeConvexTarget(target)).toBe(
      "[convex] target: custom endpoint https://example.convex.cloud",
    );
  });

  test("rejects an unparseable URL without echoing it", () => {
    expect(resolveUnparseable).toThrow(
      "CONVEX_SELF_HOSTED_URL is not a valid URL.",
    );
    expect(resolveUnparseable).not.toThrow(/secret-token/);
  });

  test("redacts credentials, path and query from conflict errors and the target line", () => {
    expect(resolveConflictWithCredentials).toThrow(
      "CONVEX_SELF_HOSTED_URL (https://convex.resonantprojects.art) and its alias CONVEX_URL (http://127.0.0.1:3210)",
    );
    expect(resolveConflictWithCredentials).not.toThrow(
      /hunter2|operator|token=abc|\/api/,
    );

    const target = resolveConvexTarget({
      CONVEX_SELF_HOSTED_URL: WITH_CREDENTIALS,
      CONVEX_URL: undefined,
    });
    expect(describeConvexTarget(target)).toBe(
      "[convex] target: self-hosted production https://convex.resonantprojects.art",
    );
  });
});

describe("target line", () => {
  beforeEach(() => {
    Reflect.deleteProperty(process.env, "CONVEX_URL");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    restore();
  });

  test("goes to stderr once per target and never to stdout", () => {
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    process.env.CONVEX_SELF_HOSTED_URL = "http://127.0.0.1:3299";
    getConvexUrl();
    getConvexUrl();
    process.env.CONVEX_SELF_HOSTED_URL = "http://localhost:3298/";
    getConvexUrl();

    expect(stderr.mock.calls.map(([line]) => line)).toEqual([
      "[convex] target: isolated local http://127.0.0.1:3299\n",
      "[convex] target: isolated local http://localhost:3298\n",
    ]);
    expect(stdout).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe("getDevBypassSecret", () => {
  afterEach(restore);

  test("returns the AUTH_BYPASS_SECRET env value", () => {
    const envValue = String(Date.now());
    process.env.AUTH_BYPASS_SECRET = envValue;
    expect(getDevBypassSecret()).toBe(envValue);
  });

  test("throws when the secret is missing", () => {
    Reflect.deleteProperty(process.env, "AUTH_BYPASS_SECRET");
    expect(() => getDevBypassSecret()).toThrow("Set AUTH_BYPASS_SECRET");
  });
});
