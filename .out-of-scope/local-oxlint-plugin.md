# Local Oxlint Plugin for Comment Hygiene

This repository does not maintain its own oxlint plugin. `jsPlugins` in the root
lint configuration loads published plugins only.

## Why this is out of scope

The proposal was a small plugin with three checks:

1. A lint-disable directive that gives no reason.
2. `bun scripts/…` in a comment or string, where the repository uses `vpx tsx`.
3. A comment that names a source file that does not exist.

Each check finds untidy comments, not broken behavior. A plugin of our own is
code that needs tests and must keep working through oxlint upgrades. The third
check also needs a list of exceptions, because some comments name files that
exist only at run time, such as `auth.json`.

The occasional cleanup sweeps already find these cases. That is enough for
problems of this size. `unicorn/no-abusive-eslint-disable` still makes every
directive name its rule.

## What would change this

- Oxlint, or a published plugin, gains one of these checks. Then turn it on in
  the lint configuration.
- The repository needs a local plugin for something that catches real defects.
  Then the first two checks are cheap to add to it.

## Prior requests

- #369: "garden: decide on a small local oxlint plugin for comment hygiene"
