import { WorkflowManager } from "@convex-dev/workflow";
import { components } from "./_generated/api";

type WorkflowManagerOptions = NonNullable<
  ConstructorParameters<typeof WorkflowManager>[1]
>;

// Default for steps that opt in with `retry: true`.
const workflowOptions = {
  workpoolOptions: {
    defaultRetryBehavior: {
      maxAttempts: 3,
      initialBackoffMs: 1000,
      base: 2,
    },
  },
} satisfies WorkflowManagerOptions;

export const workflowManager = new WorkflowManager(
  components.workflow,
  workflowOptions,
);
