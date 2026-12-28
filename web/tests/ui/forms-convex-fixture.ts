import { getFunctionName } from "convex/server";
import type { FunctionReference } from "convex/server";
import { createSignal } from "solid-js";
export { describeError } from "../../src/integrations/convex/errors";

export const [calls, setCalls] = createSignal<
  Array<{ name: string; args: Record<string, unknown> }>
>([]);
export const [sourceVersion, setSourceVersion] = createSignal(1);

/** Records every call. A recovery write with an old version is refused. */
export function createMutation(mutation: FunctionReference<"mutation">) {
  return async (args: Record<string, unknown>) => {
    const name = getFunctionName(mutation);
    setCalls((previous) => [...previous, { name, args }]);
    if (
      name === "sources:requestSourceRecovery" &&
      args.expectedUpdatedAt !== sourceVersion()
    )
      throw new Error("Source changed since this form was opened.");
    return { transcriptQueued: false, pdfQueued: false };
  };
}
const unused = () => {
  throw new Error("Unexpected fixture call");
};
export const createAction = unused;
export const createQuery = unused;
export const createQueryWithStatus = unused;
