import type { Accessor } from "solid-js";

export interface QueryStatus<T> {
  data: Accessor<T | undefined>;
  error: Accessor<Error | null>;
  isLoading: Accessor<boolean>;
  isError: Accessor<boolean>;
}

/**
 * Notice text for a page that loads one record: loading, not found (a `null`
 * result or `found()` false), or the plain-language error. Feed the pair to
 * `<UINotice status={…} error={…} />`.
 */
export function describeLoad<T>(
  query: QueryStatus<T>,
  noun: string,
  found: () => boolean = () => query.data() !== null,
): { status: () => string | null; error: () => string | null } {
  const label = noun.charAt(0).toUpperCase() + noun.slice(1);
  return {
    status: () => (query.isLoading() ? `Loading ${noun}...` : null),
    error: () => {
      const failure = query.error();
      if (failure) return `Unable to load ${noun}: ${failure.message}`;
      if (!query.isLoading() && !found()) return `${label} not found.`;
      return null;
    },
  };
}
