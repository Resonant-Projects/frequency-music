import { Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { api } from "../../../convex/_generated/api";
import { createQueryWithStatus, useConvexClient } from "../integrations/convex";
import { essayLibrary } from "../lib/essays";
import type { AtlasNode } from "../lib/knowledge-atlas";
import {
  activateSource,
  createSearchLists,
  matchCompositions,
  matchNodes,
  type ResearchTitles,
} from "../lib/search-titles";
import { useSpaceNavigation } from "../lib/space-navigation";
import type { SearchPage } from "./site-search";

const authBypass = import.meta.env.VITE_AUTH_BYPASS === "1";

export default function SiteSearchResults(props: {
  query: string;
  pages: readonly SearchPage[];
  onSelect: () => void;
  activeId: string | undefined;
  onHighlight: (id: string | undefined) => void;
}) {
  const navigation = useSpaceNavigation();
  const navigate = useNavigate();
  const convex = useConvexClient();
  const [term, setTerm] = createSignal("");
  const query = () => props.query.trim().toLowerCase();
  createEffect(query, (next) => {
    const timer = setTimeout(() => setTerm(next), 180);
    return () => clearTimeout(timer);
  });
  const active = () => query().length >= 2;
  const concepts = createQueryWithStatus(api.graph.searchConcepts, () => {
    const debounced = term();
    return debounced.length >= 2 && debounced === query()
      ? { query: debounced, limit: 20 }
      : "skip";
  });
  const lists = createSearchLists(authBypass, active);
  const matches = (title: string) => title.toLowerCase().includes(query());
  const pages = createMemo(() =>
    props.pages.filter((page) => matches(page.label)),
  );
  const essays = createMemo(() =>
    active()
      ? essayLibrary.filter((essay) => matches(essay.title)).slice(0, 12)
      : [],
  );
  const research = createMemo(() =>
    active()
      ? matchNodes(
          lists.nodes(term() === query() ? (concepts.data() ?? []) : []),
          query(),
        )
      : [],
  );
  const works = createMemo(() =>
    active() ? matchCompositions(lists.compositions.data() ?? [], query()) : [],
  );
  const loading = () =>
    active() &&
    (term() !== query() ||
      concepts.isLoading() ||
      lists.research.isLoading() ||
      lists.compositions.isLoading());
  const failed = () =>
    active() &&
    (concepts.isError() ||
      lists.research.isError() ||
      lists.compositions.isError());
  const [sourceLookup, setSourceLookup] = createSignal<
    "opening" | "unavailable" | "failed"
  >();
  let pendingSource: { id: string } | undefined;
  // Editing the query or closing the palette abandons a pending lookup.
  createEffect(query, () => () => {
    pendingSource = undefined;
    setSourceLookup(undefined);
  });
  async function openSource(node: AtlasNode, titles: ResearchTitles) {
    // A held Enter key repeats the click.
    if (pendingSource?.id === node.id) return;
    const current = { id: node.id };
    pendingSource = current;
    setSourceLookup("opening");
    const outcome = await activateSource(node, titles, {
      readPlacement: (id) =>
        convex.query(api.searchTitles.sourcePlacement, { id }),
      isCurrent: () => pendingSource === current,
      select: navigation.select,
      close: props.onSelect,
      navigate: () => void navigate({ to: "/" }),
    });
    if (outcome === "stale" || outcome === "opened") return;
    pendingSource = undefined;
    setSourceLookup(outcome);
  }
  function openNode(event: MouseEvent, node: AtlasNode) {
    const titles = lists.titles();
    const opensHere =
      event.button === 0 &&
      !(event.metaKey || event.altKey || event.ctrlKey || event.shiftKey);
    if (node.kind === "source" && titles && opensHere) {
      event.preventDefault();
      void openSource(node, titles);
      return;
    }
    navigation.select(node);
    props.onSelect();
  }
  const optionId = (key: string) => `search-result-${encodeURIComponent(key)}`;
  const optionProps = (key: string) => {
    const id = optionId(key);
    return {
      id,
      role: "option",
      tabindex: -1,
      "aria-selected": props.activeId === id ? "true" : "false",
      onPointerMove: () => props.onHighlight(id),
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
    } as const;
  };
  createEffect(
    () => {
      const id = props.activeId;
      return (
        Boolean(id) &&
        !(
          pages().some((page) => optionId(`page:${page.to}`) === id) ||
          research().some((node) => optionId(`node:${node.id}`) === id) ||
          essays().some((essay) => optionId(`essay:${essay.slug}`) === id) ||
          works().some((work) => optionId(`work:${work._id}`) === id)
        )
      );
    },
    (clearHighlight) => {
      if (clearHighlight) props.onHighlight(undefined);
    },
  );
  return (
    <div class="site-search-results zodiac-scroll">
      <div
        id="site-search-options"
        role="listbox"
        aria-label="Search results"
        aria-busy={loading() ? "true" : "false"}
      >
        <Show when={pages().length}>
          <div role="group" aria-label="Pages">
            <h2 aria-hidden="true">Pages</h2>
            <For each={pages()}>
              {(page) => (
                <Link
                  {...optionProps(`page:${page.to}`)}
                  to={page.to}
                  onClick={props.onSelect}
                >
                  <span>{page.label}</span>
                  <small>Page</small>
                </Link>
              )}
            </For>
          </div>
        </Show>
        <Show when={research().length}>
          <div role="group" aria-label="Concepts &amp; recent research">
            <h2 aria-hidden="true">Concepts &amp; recent research</h2>
            <For each={research()}>
              {(node) => (
                <Link
                  {...optionProps(`node:${node.id}`)}
                  to="/"
                  onClick={(event) => openNode(event, node)}
                >
                  <span>{node.title}</span>
                  <small>{node.kind}</small>
                </Link>
              )}
            </For>
          </div>
        </Show>
        <Show when={essays().length}>
          <div role="group" aria-label="Essays">
            <h2 aria-hidden="true">Essays</h2>
            <For each={essays()}>
              {(essay) => (
                <Link
                  {...optionProps(`essay:${essay.slug}`)}
                  to="/essays/$essaySlug"
                  params={{ essaySlug: essay.slug }}
                  onClick={props.onSelect}
                >
                  <span>{essay.title}</span>
                  <small>Essay</small>
                </Link>
              )}
            </For>
          </div>
        </Show>
        <Show when={works().length}>
          <div role="group" aria-label="Compositions">
            <h2 aria-hidden="true">Compositions</h2>
            <For each={works()}>
              {(work) => (
                <Link
                  {...optionProps(`work:${work._id}`)}
                  to="/compositions/$compositionId"
                  params={{ compositionId: work._id }}
                  onClick={props.onSelect}
                >
                  <span>{work.title}</span>
                  <small>Composition</small>
                </Link>
              )}
            </For>
          </div>
        </Show>
      </div>
      <p class="site-search-message" role="status">
        {loading()
          ? "Searching…"
          : active() &&
              !pages().length &&
              !research().length &&
              !essays().length &&
              !works().length
            ? "No matches. Try a different name or title."
            : !active()
              ? "Type at least two characters to search research and essays."
              : sourceLookup() === "opening"
                ? "Opening source…"
                : ""}
      </p>
      <p class="site-search-message" role="alert">
        {failed()
          ? "Some research could not load. Pages and essays are still available."
          : ""}
      </p>
      <p class="site-search-message" role="alert">
        {sourceLookup() === "failed"
          ? "That source could not open. Select it again to retry."
          : sourceLookup() === "unavailable"
            ? "That source is no longer available."
            : ""}
      </p>
      <Show when={active()}>
        <p class="site-search-scope">
          Concept index, essay titles, 200 latest sources and 100 latest
          extractions, hypotheses, recipes and compositions.
        </p>
      </Show>
    </div>
  );
}
