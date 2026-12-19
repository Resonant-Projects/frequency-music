import {
  type AnyQueryReference,
  createQueryWithStatus as subscribe,
  type QueryArgsInput,
} from "@resonant-projects/convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import { type Accessor, createEffect, createMemo } from "solid-js";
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
): QueryStatus<FunctionReturnType<Query>> {
  // Options occupy the third slot even when the query takes no arguments.
  const input = args.length ? args : ([{}] as QueryArgsInput<Query>);
  const result = subscribe(query, ...input, { initialQuery: true });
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
  };
}
