# Stricter Vitest Lint Rules

The root lint configuration leaves three Vitest rules off on purpose:

- `vitest/require-mock-type-parameters`
- `vitest/require-to-throw-message`
- `vitest/no-conditional-expect`

## Why this is out of scope

These rules enforce a style of test writing. Counted when #276 was filed, the
existing suites broke them 201 times. The cost and the gain differ by rule:

| Rule | Hits | Files | Reason to leave it off |
| --- | ---: | ---: | --- |
| `require-mock-type-parameters` | 86 | 32 | Changes types only. No assertion gets stronger. |
| `require-to-throw-message` | 80 | 26 | Somebody must choose each message, and the test then breaks when the wording of an error changes. |
| `no-conditional-expect` | 35 | 17 | Needs tests to be restructured, which can weaken them by accident. |

Turning a rule on with a list of excepted files does not help much either. The
list is one more thing to maintain, and it hides the files that matter most.

A test that needs an exact error message, or a typed mock, can still use one.

## What would change this

A real defect that one of these rules would have caught. In that case, adopt
that one rule and not all three.

## Prior requests

- #276: "garden: decide on three stricter Vitest lint rules left off in the first batch"
