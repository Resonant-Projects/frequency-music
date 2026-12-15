import { Markdown } from "../components/ui/markdown";
import { Link, useParams } from "@tanstack/solid-router";
import { createDeferred, createEffect, For, isPending, Show } from "solid-js";
import { css, cx } from "../../styled-system/css";
import {
  EssayCard,
  EssayDateBadge,
  essayDisplayTitleClass,
  essayHeroClass,
  essayMetaClass,
} from "../components/essay-card";
import {
  backLink,
  collapsedNoticeClass,
  metaLabelClass,
  pageClass,
  sectionTitleClass,
  UIBadge,
  UICard,
  UIList,
  UINotice,
} from "../components/ui";
import { type Essay, essayLibrary, getEssayBySlug } from "../lib/essays";

const titleClass = css({ mt: "4" });

const dekClass = css({
  color: "zodiac.cream/74",
  fontFamily: "display",
  fontSize: { base: "md", md: "lg" },
  lineHeight: "prose",
  maxW: "reading",
  mt: "4",
});

const articleCard = css({
  px: { base: "5", md: "8" },
  py: { base: "6", md: "8" },
});

const articleBody = css({
  maxW: "reading",
  marginInline: "auto",
});

const articleHeader = css({
  display: "grid",
  gap: "4",
  mb: "8",
});

const relatedGrid = css({
  display: "grid",
  gap: "3",
  gridTemplateColumns: {
    base: "minmax(0, 1fr)",
    lg: "repeat(3, minmax(0, 1fr))",
  },
});

// Lets each card stretch to its grid row's height.
const relatedItem = css({ display: "grid" });

export function EssayDetailPage() {
  const params = useParams({ from: "/essays/$essaySlug" });
  const slug = () => params().essaySlug;
  // Keep the notice mounted and let the route change while the body loads.
  const result = createDeferred<
    | {
        slug: string;
        entry: Essay | null;
        failed: boolean;
      }
    | undefined
  >(
    async () => {
      const requested = slug();
      try {
        return {
          slug: requested,
          entry: await getEssayBySlug(requested),
          failed: false,
        };
      } catch (error) {
        console.error("Essay body failed to load:", error);
        return { slug: requested, entry: null, failed: true };
      }
    },
    { loadingValue: undefined },
  );
  const essayResult = () => {
    if (isPending(result)) return;
    const loaded = result();
    return loaded?.slug === slug() ? loaded : undefined;
  };
  const essay = () => essayResult()?.entry ?? null;
  const loading = () => essayResult() === undefined;

  createEffect(essayResult, (loaded) => {
    if (!loaded) return;
    document.title = loaded.entry
      ? `${loaded.entry.title} — Frequency Music`
      : loaded.failed
        ? "Essay unavailable — Frequency Music"
        : "Essay not found — Frequency Music";
  });
  const related = () =>
    essayLibrary.filter((entry) => entry.slug !== slug()).slice(0, 3);

  return (
    <section class={pageClass}>
      <div>
        <Link to="/essays" class={backLink}>
          <span aria-hidden="true">&larr;</span> Essays
        </Link>
      </div>

      <UINotice
        class={essay() ? collapsedNoticeClass : undefined}
        status={loading() ? "Loading essay..." : null}
        error={
          loading() || essay()
            ? null
            : essayResult()?.failed
              ? "Could not load this essay. Check your connection and try again."
              : "Essay not found."
        }
      />

      <Show when={!loading()}>
        <Show when={essay()}>
          {(entry) => (
            <>
              <UICard class={essayHeroClass}>
                <div class={essayMetaClass}>
                  <EssayDateBadge essay={entry()} />
                  <UIBadge tone="cream">
                    {entry().readTimeMinutes} min read
                  </UIBadge>
                  <UIBadge tone="cream">
                    {entry().wordCount.toLocaleString()} words
                  </UIBadge>
                </div>
                <h1 class={cx(essayDisplayTitleClass, titleClass)}>
                  {entry().title}
                </h1>
                <p class={dekClass}>{entry().excerpt}</p>
              </UICard>

              <UICard class={articleCard}>
                <div class={articleBody}>
                  <div class={articleHeader}>
                    <div class={metaLabelClass}>Essay text</div>
                  </div>
                  <Markdown content={entry().body} />
                </div>
              </UICard>

              <Show when={related().length > 0}>
                <UICard>
                  <h2 class={sectionTitleClass}>Continue Reading</h2>
                  <UIList class={relatedGrid}>
                    <For each={related()}>
                      {(nextEssay) => (
                        <li class={relatedItem}>
                          <EssayCard essay={nextEssay} />
                        </li>
                      )}
                    </For>
                  </UIList>
                </UICard>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}
