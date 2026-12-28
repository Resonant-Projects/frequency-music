import {
  type AnyQueryReference,
  createQueryWithStatus as subscribe,
  type QueryArgsInput,
} from "@resonant-projects/convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  flush,
} from "solid-js";
import { toError } from "./errors";
import type { QueryStatus } from "./status";

// Supplementary data must never suspend the view that requested it.
export function createQuery<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): Accessor<FunctionReturnType<Query> | undefined> {
  const result = subscribe(query, ...args);
  createEffect(result.error, (error) => {
    if (error) console.error("createQuery subscription error:", error);
  });
  return result.data;
}

export function createQueryWithStatus<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): QueryStatus<FunctionReturnType<Query>> & { retry: () => void } {
  const [paused, setPaused] = createSignal(false);
  const input = () => {
    if (paused()) return "skip" as const;
    const value: unknown = args[0];
    return typeof value === "function" ? value() : (value ?? {});
  };
  // Options occupy the third slot even when the query takes no arguments.
  const result = subscribe(
    query,
    ...([input] as unknown as QueryArgsInput<Query>),
    { initialQuery: true },
  );
  createEffect(result.error, (error) => {
    if (error)
      console.error("createQueryWithStatus subscription error:", error);
  });
  return {
    data: result.data,
    error: createMemo(() => {
      const error = result.error();
      return error ? toError(error) : null;
    }),
    // A skipped prerequisite has no result yet. Never show "not found" for it.
    isLoading: () => result.isSkipped() || result.isLoading(),
    isError: result.isError,
    // Equal args never resubscribe, so drop the subscription before asking again.
    retry: () => {
      flush(() => setPaused(true));
      setPaused(false);
    },
  };
}
