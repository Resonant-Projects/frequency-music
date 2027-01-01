import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {},
  test: {
    include: [
      "convex/*.test.ts",
      "convex/shared/*.test.ts",
      "harness/**/*.test.ts",
      "scripts/**/*.test.ts",
    ],
    // Frozen one-shot reference scripts — never run their suites.
    exclude: ["**/node_modules/**", "scripts/archive/**"],
    environment: "node",
    // CI runners share an incus host; under load the suite runs 2-3x slower
    // and ~1 s tests passed vitest's 5 s default.
    testTimeout: 30_000,
  },
  lint: {
    categories: {
      correctness: "error",
      suspicious: "warn",
      perf: "warn",
    },
    // Setting `plugins` replaces Oxlint's defaults, so `oxc` must be listed too.
    plugins: ["oxc", "typescript", "unicorn", "import", "promise", "vitest"],
    ignorePatterns: [
      "convex/_generated/**",
      "node_modules/**",
      "web/styled-system/**",
      "dist/**",
      // Frozen one-shot reference scripts — byte-identical by policy, never run.
      "scripts/archive/**",
    ],
    rules: {
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "typescript/no-namespace": "error",
      "typescript/no-require-imports": "error",
      // Scripts load .env.local only through this side-effect import (AGENTS.md).
      "import/no-unassigned-import": ["warn", { allow: ["varlock/auto-load"] }],
      // Convex system fields use leading underscores.
      "no-underscore-dangle": [
        "warn",
        { allow: ["_id", "_creationTime", "_score", "_storage"] },
      ],
      // Bans @ts-ignore/@ts-nocheck; @ts-expect-error must say why.
      "typescript/ban-ts-comment": "error",
      "typescript/ban-tslint-comment": "error",
      // Track deferred work in GitHub issues instead of untracked TODO/FIXME comments.
      "no-warning-comments": "error",
      "require-await": "warn",
      "no-else-return": "warn",
      "array-callback-return": "error",
      // `!= null` stays allowed: it is the idiomatic null-or-undefined check.
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-await-in-loop": "off",
      "unicorn/prefer-string-replace-all": "warn",
      "vite-plus/prefer-vite-plus-imports": "error",
      // Vitest accepts a failure message as expect's second argument.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "vitest/no-identical-title": "error",
      // Not adopted: see .out-of-scope/stricter-vitest-rules.md.
      "vitest/no-conditional-expect": "off",
      "vitest/require-mock-type-parameters": "off",
      "vitest/require-to-throw-message": "off",
      "typescript/consistent-type-imports": "error",
      "typescript/only-throw-error": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/no-import-type-side-effects": "error",
      "typescript/no-misused-promises": "error",
      // `a! == b` reads like `a !== b`.
      "typescript/no-confusing-non-null-assertion": "error",
      // `x! ?? y` claims x is never null and then handles null.
      "typescript/no-non-null-asserted-nullish-coalescing": "error",
      // A type parameter used once, as in `get<T>(): T`, is a cast in disguise.
      "typescript/no-unnecessary-type-parameters": "error",
      "typescript/prefer-promise-reject-errors": "error",
      // Inside try/catch/finally an un-awaited promise escapes the handler.
      "typescript/return-await": ["error", "error-handling-correctness-only"],
      "typescript/switch-exhaustiveness-check": "error",
      "typescript/use-unknown-in-catch-callback-variable": "error",
      "import/no-cycle": "error",
      "import/no-duplicates": "error",
      // A then() callback with no return passes undefined down the chain.
      "promise/always-return": "error",
      "promise/no-return-in-finally": "error",
      "promise/no-return-wrap": "error",
      "promise/param-names": "error",
      // Array(n).fill([]) puts the same array in every slot.
      "unicorn/no-array-fill-with-reference-type": "error",
      // `x instanceof Array` is false for values from another realm.
      "unicorn/no-instanceof-builtins": "error",
      "unicorn/prefer-node-protocol": "error",
      // Require every eslint-disable / oxlint-disable directive to name a specific rule.
      "unicorn/no-abusive-eslint-disable": "error",
      "vitest/no-duplicate-hooks": "error",
      "vitest/prefer-hooks-on-top": "error",
      "vitest/prefer-to-be": "error",
      "vitest/prefer-to-contain": "error",
      "promise/no-multiple-resolved": "error",
      // A commented-out test never runs and never fails.
      "vitest/no-commented-out-tests": "error",
      // node:test cases bypass Vitest's runner, so CI never reports them.
      "vitest/no-import-node-test": "error",
      // Every package is `"type": "module"`; keep first-party code ES modules only.
      "import/no-commonjs": "error",
      // A patched built-in prototype changes every module in the process.
      "no-extend-native": "error",
      // An executor's return value is discarded, so returning one hides a mistake.
      "no-promise-executor-return": "error",
      // An empty block swallows failures; handle the error or say why it is safe.
      "no-empty": "error",
      // A nullable operand turns `+` into a string like "undefined:abc".
      "typescript/restrict-plus-operands": [
        "error",
        { allowBoolean: false, allowNullish: false, allowRegExp: false },
      ],
      // One name per matcher; aliases such as toBeCalled are deprecated in Vitest.
      "vitest/no-alias-methods": "error",
      // Assigning vi.fn() over a method has no restore; vi.spyOn() does.
      "vitest/prefer-spy-on": "error",
      // `a -= a - b` is almost always a botched rewrite of `a = a - b`.
      "oxc/misrefactored-assign-op": "error",
      // A hand-typed 3.14159 is less precise than Math.PI.
      "oxc/approx-constant": "error",
      // Spreading the accumulator in reduce() copies it on every step (O(n^2)).
      "oxc/no-accumulating-spread": "error",
      // Not adopted: copying rows in map() keeps query results unmutated.
      "oxc/no-map-spread": "off",
    },
    overrides: [
      {
        files: ["convex/agentToolRegistry.test.ts"],
        rules: {
          // Manifest coverage intentionally checks every dynamically named export.
          "import/namespace": ["error", { allowComputed: true }],
        },
      },
      {
        files: ["src/styles/**", "src/polyfills.js"],
        rules: {
          "import/no-unassigned-import": "off",
        },
      },
      {
        files: ["web/src/main.tsx"],
        rules: {
          "import/no-unassigned-import": "off",
        },
      },
      {
        files: ["convex/*.test.ts", "web/tests/**"],
        rules: {
          "require-await": "off",
        },
      },
      {
        files: ["web/src/integrations/**"],
        rules: {
          "require-await": "off",
        },
      },
      {
        files: ["convex/*.ts"],
        rules: {
          "no-shadow": "off",
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
      reportUnusedDisableDirectives: "error",
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
});
