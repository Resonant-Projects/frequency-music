import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";

const repoRoot = join(import.meta.dirname, "..", "..");
const clientModule = join(repoRoot, "scripts", "lib", "convexClient.ts");

/**
 * The child loads `varlock/auto-load` for real against copies of the committed
 * `.env.schema` and `.env.test`. Running it from a scratch directory keeps a
 * developer's `.env.local` out of resolution, and the inherited environment
 * loses every `.env.test` name and both Convex target names, so only the
 * committed schema defaults and each case's settings apply.
 */
function inertEnv(overrides: Record<string, string>): typeof process.env {
  const declared = readFileSync(join(repoRoot, ".env.test"), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.slice(0, line.indexOf("=")).trim());
  const env = { ...process.env };
  for (const name of [...declared, "CONVEX_URL", "CONVEX_SELF_HOSTED_URL"]) {
    Reflect.deleteProperty(env, name);
  }
  return { ...env, APP_ENV: "test", ...overrides };
}

let workDir = "";

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "convex-target-varlock-"));
  copyFileSync(join(repoRoot, ".env.schema"), join(workDir, ".env.schema"));
  copyFileSync(join(repoRoot, ".env.test"), join(workDir, ".env.test"));
  symlinkSync(join(repoRoot, "node_modules"), join(workDir, "node_modules"));
});

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

// Resolves and prints the target only; nothing constructs a client or queries.
function resolveInChild(overrides: Record<string, string>) {
  const result = spawnSync(
    "vpx",
    [
      "tsx",
      "--eval",
      `import { getConvexUrl } from ${JSON.stringify(clientModule)};
       console.log(JSON.stringify({ url: getConvexUrl() }));`,
    ],
    { cwd: workDir, encoding: "utf8", env: inertEnv(overrides) },
  );
  if (result.error) throw new Error(`could not spawn: ${result.error.message}`);
  expect(result.signal, `killed by ${result.signal}`).toBeNull();
  return result;
}

describe("Convex target through Varlock with inert settings", () => {
  test("defaults to self-hosted production from the committed schema", () => {
    const result = resolveInChild({});
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      url: "https://convex.resonantprojects.art",
    });
    expect(result.stderr).toContain(
      "[convex] target: self-hosted production https://convex.resonantprojects.art",
    );
    expect(result.stdout).not.toContain("[convex]");
  });

  test("keeps an alias-only CONVEX_URL override", () => {
    const result = resolveInChild({ CONVEX_URL: "http://127.0.0.1:3210" });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ url: "http://127.0.0.1:3210" });
    expect(result.stderr).toContain(
      "[convex] target: isolated local http://127.0.0.1:3210",
    );
  });

  test("uses a canonical-only CONVEX_SELF_HOSTED_URL override", () => {
    const result = resolveInChild({
      CONVEX_SELF_HOSTED_URL: "http://localhost:3210",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ url: "http://localhost:3210" });
  });

  test("accepts both names set to the same URL", () => {
    const result = resolveInChild({
      CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3210",
      CONVEX_URL: "http://127.0.0.1:3210",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ url: "http://127.0.0.1:3210" });
  });

  test("refuses both names set to different URLs before printing data", () => {
    const result = resolveInChild({
      CONVEX_SELF_HOSTED_URL: "http://127.0.0.1:3210",
      CONVEX_URL: "https://convex.resonantprojects.art",
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("name different Convex targets");
  });
});
