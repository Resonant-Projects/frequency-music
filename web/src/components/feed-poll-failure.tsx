import { Show } from "solid-js";
import type { Doc } from "../../../convex/_generated/dataModel";
import { css } from "../../styled-system/css";
import { DateTime } from "./ui/time";

type PollFailure = { error: string; since: number; count: number };

const failureClass = css({
  color: "zodiac.cream/66",
  fontSize: "sm",
  overflowWrap: "anywhere",
});

/** Why a feed brings nothing: its polls have failed since the last success. */
export function FeedPollFailure(props: { feed: Doc<"feeds"> }) {
  const failure = () =>
    props.feed.metadata?.pollFailure as PollFailure | undefined;
  return (
    <Show when={failure()}>
      {(current) => (
        <p class={failureClass}>
          Failing since <DateTime value={current().since} />, {current().count}{" "}
          in a row: {current().error}
        </p>
      )}
    </Show>
  );
}
