import { Link } from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import type { FunctionReturnType } from "convex/server";
import { createSignal, For, Show } from "solid-js";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { publicSourceUrl } from "../../../convex/shared/sourceRecovery";
import { css, cx } from "../../styled-system/css";
import {
  createMutation,
  createQuery,
  describeError,
} from "../integrations/convex";
import { entityCellClass } from "./entity-card";
import {
  badgeRowClass,
  fieldLabelClass,
  focusRingStyle,
  goldDivider,
  helperClass,
  inlineActionLink,
  metaLabelClass,
  proseClass,
  recordLinkClass,
  sectionLabel,
  UIBadge,
  UIButton,
  UIList,
  UINotice,
  UITextarea,
} from "./ui";

type TurnPicks = NonNullable<
  FunctionReturnType<typeof api.weekendPicks.forBrief>
>;
type OfferedPick = NonNullable<TurnPicks["pick"]>;
type PastPick = NonNullable<TurnPicks["last"]>;
type Reason = OfferedPick["reasons"][number];

const PICK_OUTCOMES: Record<OfferedPick["state"], string | null> = {
  offered: null,
  taken: "You said you will make this.",
  made: "You made it.",
  heard: "You made it.",
  passed: "You passed on this one.",
};

const LAST_OUTCOMES: Record<PastPick["state"], string | null> = {
  ...PICK_OUTCOMES,
  offered: "Not made",
  taken: "Not made yet",
};

// `minmax(0, 1fr)`: an unbroken word in a claim or a note must not widen a row.
const stackClass = css({
  display: "grid",
  gap: "4",
  gridTemplateColumns: "minmax(0, 1fr)",
});
const listClass = cx(stackClass, css({ mt: "2" }));
const titleClass = css({
  fontFamily: "display",
  fontSize: "xl",
  fontWeight: "normal",
  lineHeight: "display",
  mb: "2",
});
const recipeLinkClass = cx(recordLinkClass, css({ overflowWrap: "anywhere" }));
const reasonBadgeClass = css({ mb: "1" });
const sourceLinkClass = css({
  color: "zodiac.gold",
  overflowWrap: "anywhere",
  textDecoration: "underline",
  textUnderlineOffset: "0.2em",
  ...focusRingStyle,
  _active: { color: "zodiac.cream" },
  "@media (hover: hover) and (pointer: fine)": {
    _hover: { color: "zodiac.goldBright" },
  },
});
const noteClass = cx(helperClass, css({ mt: "1", whiteSpace: "pre-wrap" }));
const formActionsClass = cx(badgeRowClass, css({ mt: "3" }));
const lastLabelClass = cx(sectionLabel, css({ mt: "6" }));

function RecipeLink(props: { recipeId: Id<"recipes">; title: string }) {
  return (
    <Link
      to="/recipes/$recipeId"
      params={{ recipeId: props.recipeId }}
      class={recipeLinkClass}
    >
      {props.title}
    </Link>
  );
}

function Point(props: { label: string; text: string }) {
  return (
    <div>
      <h4 class={metaLabelClass}>{props.label}</h4>
      <p class={proseClass}>{props.text}</p>
    </div>
  );
}

function ReasonSource(props: { title?: string; url?: string }) {
  // Capture stores what the page's title tag holds, also when it is blank.
  const title = () => props.title?.trim() || undefined;
  return (
    <Show when={title() ?? publicSourceUrl(props.url)}>
      <p class={helperClass}>
        Source:{" "}
        <Show when={publicSourceUrl(props.url)} fallback={title()}>
          {(href) => (
            <a
              class={sourceLinkClass}
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
            >
              {title() ?? "Untitled source"}
            </a>
          )}
        </Show>
      </p>
    </Show>
  );
}

function ReasonItem(props: { reason: Reason }) {
  return (
    <li>
      <Show when={props.reason.stance === "contradicts"}>
        <UIBadge tone="violet" class={reasonBadgeClass}>
          Speaks against it
        </UIBadge>
      </Show>
      <p class={proseClass}>{props.reason.textMd}</p>
      <Show when={props.reason.claimText}>
        {(claim) => (
          <>
            <p class={helperClass}>Claim: {claim()}</p>
            <ReasonSource
              title={props.reason.sourceTitle}
              url={props.reason.sourceUrl}
            />
          </>
        )}
      </Show>
    </li>
  );
}

/** What became of a pick, in one line. The note goes below it. */
function Outcome(props: {
  sentence: string | null;
  pick: PastPick;
  children?: JSX.Element;
}) {
  return (
    <div>
      <div class={badgeRowClass}>
        {props.children}
        <p class={proseClass}>{props.sentence}</p>
        <Show when={props.pick.verdict}>
          {(verdict) => <UIBadge tone="cream">Verdict: {verdict()}</UIBadge>}
        </Show>
        <Show when={props.pick.compositionId}>
          {(compositionId) => (
            <Link
              to="/compositions/$compositionId"
              params={{ compositionId: compositionId() }}
              class={inlineActionLink}
            >
              Open the composition
            </Link>
          )}
        </Show>
      </div>
      <Show when={props.pick.noteMd}>
        {(note) => <p class={noteClass}>Note: {note()}</p>}
      </Show>
    </div>
  );
}

function PickAnswer(props: { pick: OfferedPick }) {
  const answerPick = createMutation(api.weekendPicks.answer);
  const [formOpen, setFormOpen] = createSignal(false);
  const [note, setNote] = createSignal("");
  const [sending, setSending] = createSignal<"take" | "pass" | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const offered = () => props.pick.state === "offered";
  const answerable = () => offered() || props.pick.state === "taken";
  const locked = () => (sending() ? "true" : undefined);
  let block: HTMLDivElement | undefined;
  let refuseButton: HTMLButtonElement | undefined;
  let noteField: HTMLTextAreaElement | undefined;

  function toggleForm() {
    if (sending()) return;
    const opening = !formOpen();
    setError(null);
    setFormOpen(opening);
    // The field mounts with the form this tick; focus it once it exists.
    if (opening) queueMicrotask(() => noteField?.focus());
    else refuseButton?.focus();
  }

  async function send(answer: "take" | "pass") {
    if (sending()) return;
    setSending(answer);
    setError(null);
    const noteMd = answer === "pass" ? note().trim() : "";
    try {
      await answerPick({
        pickId: props.pick._id,
        answer,
        ...(noteMd ? { noteMd } : {}),
      });
      // The pressed button unmounts with the old state, before or after this
      // point, so keep the focus on the block that shows the new one.
      const focused = document.activeElement;
      if (focused === document.body || block?.contains(focused)) block?.focus();
      setFormOpen(false);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setSending(null);
    }
  }

  return (
    <div
      ref={(element) => {
        block = element;
      }}
      role="group"
      aria-label="Your answer"
      tabindex="-1"
      class={stackClass}
    >
      <Show when={!offered()}>
        <Outcome sentence={PICK_OUTCOMES[props.pick.state]} pick={props.pick} />
      </Show>
      <Show when={answerable()}>
        <div>
          <div class={badgeRowClass}>
            <Show when={offered()}>
              <UIButton
                aria-busy={`${sending() === "take"}`}
                aria-disabled={locked()}
                onClick={() => void send("take")}
              >
                I will make this
              </UIButton>
            </Show>
            <UIButton
              ref={(element) => {
                refuseButton = element;
              }}
              variant="ghost"
              aria-expanded={`${formOpen()}`}
              aria-controls="weekend-pick-refusal"
              aria-disabled={locked()}
              onClick={toggleForm}
            >
              Not this one
            </UIButton>
          </div>
          <Show when={formOpen()}>
            <form
              id="weekend-pick-refusal"
              onSubmit={(event) => {
                event.preventDefault();
                void send("pass");
              }}
            >
              <label class={fieldLabelClass} for="weekend-pick-note">
                Why not? (optional)
              </label>
              <UITextarea
                ref={(element) => {
                  noteField = element;
                }}
                id="weekend-pick-note"
                aria-describedby="weekend-pick-note-help"
                rows={3}
                // WEEKEND_PICK_NOTE_MAX_CHARS: its module needs zod, web has none.
                maxlength={1000}
                value={note()}
                readonly={sending() !== null}
                onInput={(event) => setNote(event.currentTarget.value)}
              />
              <p id="weekend-pick-note-help" class={helperClass}>
                Your note goes to the next choice.
              </p>
              <div class={formActionsClass}>
                <UIButton
                  type="submit"
                  aria-busy={`${sending() === "pass"}`}
                  aria-disabled={locked()}
                >
                  Pass on this pick
                </UIButton>
                <UIButton
                  type="button"
                  variant="ghost"
                  aria-disabled={locked()}
                  onClick={toggleForm}
                >
                  Cancel
                </UIButton>
              </div>
            </form>
          </Show>
        </div>
      </Show>
      <UINotice error={error()} />
    </div>
  );
}

function PickCard(props: { pick: OfferedPick }) {
  return (
    <div class={cx(entityCellClass, stackClass)}>
      <div>
        <h3 class={titleClass}>
          <RecipeLink recipeId={props.pick.recipeId} title={props.pick.title} />
        </h3>
        <div class={badgeRowClass}>
          <UIBadge tone="gold">{props.pick.minutes} minutes</UIBadge>
          <Show when={props.pick.starterKitReady}>
            <UIBadge tone="cream">Scale file ready</UIBadge>
          </Show>
        </div>
      </div>
      <Point label="Change one thing" text={props.pick.changeMd} />
      <Point label="Listen for" text={props.pick.listenForMd} />
      <div>
        <h4 class={metaLabelClass}>Why this one</h4>
        <UIList class={listClass}>
          <For each={props.pick.reasons} keyed={(reason) => reason.claimId}>
            {(reason) => <ReasonItem reason={reason()} />}
          </For>
        </UIList>
      </div>
      <PickAnswer pick={props.pick} />
      <Show when={props.pick.others.length > 0}>
        <div>
          <h4 class={metaLabelClass}>Also considered</h4>
          <UIList class={listClass}>
            <For each={props.pick.others} keyed={(other) => other.recipeId}>
              {(other) => (
                <li>
                  <RecipeLink
                    recipeId={other().recipeId}
                    title={other().title}
                  />
                  <p class={helperClass}>{other().whyNotMd}</p>
                </li>
              )}
            </For>
          </UIList>
        </div>
      </Show>
    </div>
  );
}

/** The one recipe a Weekly Turn offers to make, and what became of the last. */
export function WeekendPick(props: { briefId: Id<"weeklyBriefs"> }) {
  const picks = createQuery(api.weekendPicks.forBrief, () => ({
    briefId: props.briefId,
  }));

  return (
    <>
      <Show when={picks()?.pick ?? picks()?.last}>
        <hr class={goldDivider} />
      </Show>
      {/* Keyed by id: a live update keeps a typed note, another pick drops it. */}
      <Show when={picks()?.pick?._id} keyed>
        <h2 class={sectionLabel}>Weekend Pick</h2>
        <Show when={picks()?.pick}>{(pick) => <PickCard pick={pick()} />}</Show>
      </Show>
      <Show when={picks()?.last}>
        {(last) => (
          <>
            <h2 class={picks()?.pick ? lastLabelClass : sectionLabel}>
              Last pick
            </h2>
            <Outcome sentence={LAST_OUTCOMES[last().state]} pick={last()}>
              <RecipeLink recipeId={last().recipeId} title={last().title} />
            </Outcome>
          </>
        )}
      </Show>
    </>
  );
}
