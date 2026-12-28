# Migrate the web app to Solid 2 and keep the client-side SPA

Solid 2 changes when signal reads reflect writes and how effects manage cleanup. We will adopt those semantics throughout the web app and preserve its behavior and visual design. We will keep Convex, Vercel, Panda CSS and Park UI because the migration does not require a change to rendering, deployment or styling.

## Dependency choices

Several integrations still target Solid 1. We will proceed with the migration now and contribute fixes upstream where practical. When a stable release cannot meet our needs, we can pin a prerelease after we verify the affected workflows and identify how to move to a stable release. We will evaluate replacements individually if an upstream project has no viable upgrade path.

We will port the full `@resonant-projects/clerk-solidjs` SDK to Solid 2 in v5. Separate releases let each version ship JSX and compiled JavaScript for one runtime. Solid [retired SolidStart as a separate framework](https://www.solidjs.com/blog/solid-2-0-the-long-hold/). Clerk v4 will continue to serve Solid 1 and SolidStart users. For v5, the [official migration path](https://docs.solidjs.com/migration/from-solid-start) moves the server integration to start mode in `@solidjs/vite-plugin`. Frequency remains a client-side SPA. The SDK needs a separate full-stack test app to prove its server behavior.

We will keep TanStack Router and its code-based routes. We can pin a v2 release candidate that supports Solid 2 to preserve typed navigation, URLs and deep links. For Ark UI v6, prefer a release that includes the [Solid 2 port](https://github.com/chakra-ui/ark/pull/4266) and [2.0.5 update](https://github.com/chakra-ui/ark/pull/4417). If necessary, use a tested build from a pinned upstream commit until a release contains both changes.

We will replace `solid-markdown` with [TanStack Markdown's parser](https://github.com/TanStack/markdown/blob/main/docs/reference/parser.md) and render its output in our typed Solid component. The app receives complete documents. Importing only `@tanstack/markdown/parser` keeps streaming, syntax highlighting and documentation extensions out of the bundle. We accept the cost of testing the parser's Markdown subset against our corpus to keep Panda typography, links and mathematical notation intact. Pipe tables will become semantic tables that scroll horizontally on narrow screens.

## Loading and live updates

We will implement [Resonant's Solid 2 release plan](https://github.com/Resonant-Projects/convex-clerk-solidjs/blob/986d4118ff582e7197543c68719f7ca8abc7323f/docs/adr/0002-separate-solid-2-major.md) in `@resonant-projects/convex-solidjs` v2 and keep v1 for Solid 1. The shared library will replace the app's local implementation of subscriptions, mutations, actions and authentication synchronization. Clerk and WorkOS remain optional adapters. Frequency owns its hosted redirects, authentication bypass, TanStack Router integration and domain-specific messages.

Use Solid 2's native async model for finite work such as fetching an essay. The shared `createQuery` suspends while loading, while `createQueryWithStatus` exposes explicit state. Keep the app's query API where views handle loading, missing records and errors themselves. A direct swap would cause parts of those views to disappear while a query loads. Preserve the initial one-shot fallback and ignore stale results. When a reader moves between two Hypotheses, a late result for the first must never appear under the second.

## Delivery

Follow the [coordinated migration plan](../plans/2026-12-15-solid-2.md). Land regression tests and independent library changes in separate pull requests. Keep the app's runtime, compiler, router and dependent source changes in one pull request so the main branch remains deployable throughout. Verify both libraries in Frequency before their stable releases.
