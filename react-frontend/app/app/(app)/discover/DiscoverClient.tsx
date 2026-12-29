"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Compass, Loader2, Search } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { RepoRow } from "@/components/library/RepoRow";
import {
  UnifiedFilterPanel,
  type ForkedOption,
  type StarredOption,
} from "@/components/filters/UnifiedFilterPanel";
import { InfiniteScrollSentinel } from "@/components/layout/InfiniteScrollSentinel";
import { useAuth } from "@/lib/context/AuthContext";
import {
  useCategories,
  useMuscleGroups,
  useMuscles,
} from "@/lib/hooks/useLookups";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { discover } from "@/lib/api/discover";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import type { RepoKind } from "@/lib/urls/repoUrls";
import {
  ASSET_TYPES,
  SORT_KEYS,
  type AssetType,
  type DiscoverItem,
  type DiscoverResponse,
  type SortKey,
} from "@/lib/types/discover";
import {
  discoverUrlFiltersToApiParams,
  parseDiscoverUrl,
  serializeDiscoverUrl,
  type DiscoverUrlFilters,
} from "./discoverFilters";
import { useVirtualDiscoverGrid } from "./useVirtualDiscoverGrid";

const TYPE_LABELS: Record<AssetType, string> = {
  exercise: "Exercise",
  bundle: "Bundle",
  workout: "Workout",
  program: "Program",
};

const SORT_LABELS: Record<SortKey, string> = {
  newest: "Newest",
  most_starred: "Most starred",
  most_forked: "Most forked",
  relevance: "Relevance",
};

function forkedToOption(value: boolean | null): ForkedOption {
  if (value === null) return "any";
  return value ? "forked" : "originals";
}
function optionToForked(value: ForkedOption): boolean | null {
  if (value === "forked") return true;
  if (value === "originals") return false;
  return null;
}
function starredToOption(value: boolean | null): StarredOption {
  if (value === null) return "any";
  return value ? "starred" : "unstarred";
}
function optionToStarred(value: StarredOption): boolean | null {
  if (value === "starred") return true;
  if (value === "unstarred") return false;
  return null;
}

/**
 * The unified `/discover` page.
 *
 * One network request per page hits `GET /discover` with typed
 * namespaced filters. The response is a discriminated-union feed
 * (exercise / bundle / workout / program) and the component renders
 * each item through {@link RepoRow} inside a virtualized grid.
 *
 * Two controls drive the URL state:
 *
 *   1. `<UnifiedFilterPanel>` — grouped filter panel with a plain-text
 *      `search` slot, chip groups, and select-driven filters. Every
 *      slot pushes to the URL on change; the search input debounces
 *      300 ms before pushing.
 *   2. The URL itself — navigating back/forward or deep-linking into
 *      a filtered view rehydrates the panel slots.
 *
 * The GitHub-style token parser (`type:workout muscle:chest …`) lives
 * on `<SearchAutocomplete>` mounted in `ContentTopBar`. Users reach it
 * via the `/` top-bar shortcut; `/discover` itself is parser-free.
 *
 * The cursor is NEVER written to the URL — React Query owns the
 * in-memory cursor state via `useInfiniteQuery`. Filter changes
 * produce a new query key, which starts a fresh page sequence from
 * the beginning. Back/forward correctly returns to page 1 of the
 * previous filter set, not to page N of a stale feed.
 *
 * React 19 compliance: no effect unconditionally calls `setState`.
 * Derived state uses `useMemo`; the set-state-during-render sentinel
 * handles URL → search-input rehydration without a layout effect.
 */
export default function DiscoverClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user: viewer } = useAuth();
  const viewerId = viewer?.id ?? null;

  // --- URL ↔ filters ------------------------------------------------------

  const urlFilters = useMemo<DiscoverUrlFilters>(
    () => parseDiscoverUrl(new URLSearchParams(searchParams.toString())),
    [searchParams]
  );

  // --- Lookup hooks (for parser + filter panel) --------------------------

  const muscles = useMuscles();
  const muscleGroups = useMuscleGroups();
  const categories = useCategories();
  // Feature 04 — muscle hierarchy: `muscle:<value>` accepts either a
  // muscle group name or an atomic muscle name. The union feeds both
  // the parser (validates + marks unknowns) and the autocomplete
  // suggestion pool.
  const muscleNames = useMemo(() => {
    const groupNames = (muscleGroups.data ?? []).map((g) => g.name);
    const atomicNames = (muscles.data ?? []).map((m) => m.name);
    return [...groupNames, ...atomicNames];
  }, [muscles.data, muscleGroups.data]);
  const categoryNames = useMemo(
    () => (categories.data ?? []).map((c) => c.name),
    [categories.data]
  );

  // --- Filter panel sync --------------------------------------------------

  const handleFiltersChange = useCallback(
    (next: DiscoverUrlFilters) => {
      const nextParams = serializeDiscoverUrl(next);
      const qs = nextParams.toString();
      router.replace(qs.length > 0 ? `?${qs}` : "?");
    },
    [router]
  );

  // --- Plain-text search slot ↔ URL --------------------------------------
  //
  // Mirror of `LibraryHubClient`'s Phase C.3.2 pattern (search slot at
  // `components/filters/UnifiedFilterPanel.tsx`):
  //   1. Local string state drives the controlled input.
  //   2. A set-state-during-render sentinel rehydrates from the URL
  //      (back/forward, deep link) without a layout effect.
  //   3. `useDebouncedValue` + an effect wrapping `setTimeout` push to
  //      URL after 300 ms of idle typing (React 19 compliant — the
  //      effect body calls `router.replace`, not `setState`).
  // No parser involved; the GitHub-style parser lives in
  // `<SearchAutocomplete>` mounted by `ContentTopBar` (library rework
  // Phase E, 2026-04-24).

  const [searchInput, setSearchInput] = useState(urlFilters.search);
  const [lastSeenSearch, setLastSeenSearch] = useState(urlFilters.search);
  if (urlFilters.search !== lastSeenSearch) {
    setLastSeenSearch(urlFilters.search);
    setSearchInput(urlFilters.search);
  }
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  useEffect(() => {
    if (debouncedSearch === urlFilters.search) return;
    const handle = setTimeout(() => {
      handleFiltersChange({
        ...urlFilters,
        search: debouncedSearch,
        cursor: null,
      });
    }, 0);
    return () => clearTimeout(handle);
  }, [debouncedSearch, urlFilters, handleFiltersChange]);

  // --- Query --------------------------------------------------------------

  const apiParams = useMemo(() => {
    // The cursor lives in `useInfiniteQuery`'s internal page state,
    // not in the filter object — strip it before building the query
    // key so paginating forward doesn't re-key the query.
    const base = discoverUrlFiltersToApiParams(urlFilters);
    const { cursor: _drop, ...rest } = base;
    void _drop;
    return rest;
  }, [urlFilters]);

  const query = useInfiniteQuery<DiscoverResponse>({
    queryKey: ["discover", apiParams],
    // Reaudit Features 01–09 / L8: thread React Query's AbortSignal
    // into `discover(...)` so an in-flight page fetch cancels when the
    // user changes filters / navigates away. Previously this call
    // ignored the signal; only the top-bar popover was abortable.
    queryFn: ({ pageParam, signal }) =>
      discover(
        {
          ...apiParams,
          cursor: pageParam as string | undefined,
        },
        { signal },
      ).then((res) => res.data),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime: STALE_TIMES.library,
  });

  const items = useMemo(() => flattenAndDedupe(query.data?.pages), [
    query.data?.pages,
  ]);

  const backendWarnings = query.data?.pages[0]?.warnings ?? [];
  const typesIncluded = query.data?.pages[0]?.types_included;

  // --- Render -------------------------------------------------------------

  const isAuthenticated = viewer !== null;

  const hasAnyFilter =
    urlFilters.types.length > 0 ||
    urlFilters.search.length > 0 ||
    urlFilters.user !== null ||
    urlFilters.sort !== "newest" ||
    urlFilters.isForked !== null ||
    urlFilters.isStarred !== null ||
    urlFilters.createdAfter !== null ||
    urlFilters.createdBefore !== null ||
    urlFilters.exerciseMuscles.length > 0 ||
    urlFilters.exerciseCategories.length > 0;

  const panelUpdate = (patch: Partial<DiscoverUrlFilters>) => {
    handleFiltersChange({ ...urlFilters, ...patch, cursor: null });
  };

  const typesSet = useMemo(
    () => new Set(urlFilters.types),
    [urlFilters.types]
  );
  const hasTypeFilter = urlFilters.types.length > 0;
  const showExerciseGroup =
    !hasTypeFilter || typesSet.has("exercise");

  const panelActiveFilterCount =
    (urlFilters.types.length > 0 ? 1 : 0) +
    (urlFilters.search.length > 0 ? 1 : 0) +
    (urlFilters.user !== null && urlFilters.user.length > 0 ? 1 : 0) +
    (urlFilters.sort !== "newest" ? 1 : 0) +
    (urlFilters.isForked !== null ? 1 : 0) +
    (urlFilters.isStarred !== null ? 1 : 0) +
    (urlFilters.createdAfter !== null ? 1 : 0) +
    (urlFilters.createdBefore !== null ? 1 : 0) +
    (urlFilters.exerciseMuscles.length > 0 ? 1 : 0) +
    (urlFilters.exerciseCategories.length > 0 ? 1 : 0);

  const sortOptions = useMemo(
    () =>
      SORT_KEYS.map((key) => ({
        value: key,
        label: SORT_LABELS[key],
      })),
    []
  );

  return (
    <section className="app-page discover-page">
      <PageHeader
        title="Discover"
        description="Browse public exercises, bundles, workouts, and programs from the community."
      />

      <div className="discover-layout">
        <UnifiedFilterPanel<string, AssetType, string, SortKey>
          ariaLabel="Discover filters"
          typesIncluded={typesIncluded}
          warnings={backendWarnings}
          activeFilterCount={panelActiveFilterCount}
          search={{
            value: searchInput,
            onChange: setSearchInput,
            placeholder: "Search discover…",
            ariaLabel: "Search discover",
          }}
          types={{
            value: typesSet,
            options: ASSET_TYPES,
            labels: TYPE_LABELS,
            onToggle: (t) =>
              panelUpdate({
                types: typesSet.has(t)
                  ? urlFilters.types.filter((x) => x !== t)
                  : [...urlFilters.types, t],
              }),
            ariaLabel: "Asset types",
          }}
          user={{
            value: urlFilters.user ?? "",
            onChange: (v) =>
              panelUpdate({ user: v.length === 0 ? null : v }),
            placeholder: "e.g. alice",
            ariaLabel: "User",
          }}
          sort={{
            value: urlFilters.sort,
            options: sortOptions,
            onChange: (v) => panelUpdate({ sort: v }),
            ariaLabel: "Sort",
          }}
          isForked={{
            value: forkedToOption(urlFilters.isForked),
            onChange: (v) => panelUpdate({ isForked: optionToForked(v) }),
            ariaLabel: "Forked",
          }}
          isStarred={
            isAuthenticated
              ? {
                  value: starredToOption(urlFilters.isStarred),
                  onChange: (v) =>
                    panelUpdate({ isStarred: optionToStarred(v) }),
                  ariaLabel: "Starred",
                }
              : undefined
          }
          createdAfter={{
            value: urlFilters.createdAfter ?? "",
            onChange: (v) =>
              panelUpdate({ createdAfter: v.length === 0 ? null : v }),
            ariaLabel: "Created after",
          }}
          createdBefore={{
            value: urlFilters.createdBefore ?? "",
            onChange: (v) =>
              panelUpdate({ createdBefore: v.length === 0 ? null : v }),
            ariaLabel: "Created before",
          }}
          exerciseMuscles={
            showExerciseGroup
              ? {
                  value: urlFilters.exerciseMuscles,
                  options: muscleNames,
                  onChange: (v) => panelUpdate({ exerciseMuscles: v }),
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
          exerciseCategories={
            showExerciseGroup
              ? {
                  value: urlFilters.exerciseCategories,
                  options: categoryNames,
                  onChange: (v) => panelUpdate({ exerciseCategories: v }),
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
        />

        <div className="discover-results">
          {query.isError ? (
            <div className="discover-error" role="alert">
              Couldn&apos;t load the feed. Please try again.
            </div>
          ) : null}

          {query.isLoading ? (
            <div className="discover-loading" role="status" aria-busy="true">
              <Loader2 size={16} className="spin" aria-hidden="true" />
              Loading…
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={
                hasAnyFilter ? (
                  <Search size={32} aria-hidden="true" />
                ) : (
                  <Compass size={32} aria-hidden="true" />
                )
              }
              title={
                hasAnyFilter
                  ? "No results match your filters"
                  : "No public assets yet"
              }
              message={
                hasAnyFilter
                  ? "Try adjusting your search or clearing filters."
                  : "Check back soon — the community is just getting started."
              }
            />
          ) : (
            <VirtualizedDiscoverGrid
              items={items}
              viewerId={viewerId}
              fetchNextPage={query.fetchNextPage}
              hasNextPage={query.hasNextPage === true}
              isFetchingNextPage={query.isFetchingNextPage}
            />
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function itemKey(item: DiscoverItem): string {
  return `${item.type}:${item.data.id}`;
}

function flattenAndDedupe(
  pages: DiscoverResponse[] | undefined
): DiscoverItem[] {
  if (pages === undefined || pages.length === 0) return [];
  const seen = new Set<string>();
  const out: DiscoverItem[] = [];
  for (const page of pages) {
    for (const item of page.data) {
      const key = itemKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/**
 * Virtualized discover result grid.
 *
 * Feature 07 (2026-04-15). Replaces the flat `.map()` render with
 * `@tanstack/react-virtual` — only the rows inside the viewport + an
 * overscan buffer of 2 rows above/below are mounted.
 *
 * Preserves:
 *
 *   - The responsive 1 / 2 / 3 column grid (column count derived from
 *     container width via `useColumnCount`, see `useVirtualDiscoverGrid`).
 *   - Window-based scrolling (`useWindowVirtualizer`) — no nested
 *     scroll container, no UX regression on small result sets.
 *   - The existing `InfiniteScrollSentinel` — positioned at the
 *     virtualizer's total-size boundary. The IO root margin (400px)
 *     pre-fires before the user reaches the last rendered row.
 *   - Dynamic row heights via `virtualizer.measureElement` — long
 *     descriptions and variable tag counts are measured post-paint.
 *
 * Star / fork / follow mutations work transparently: optimistic
 * updates are applied to the React Query cache which is the source of
 * truth for `items`. Virtual rows re-render from cache on the next
 * paint — remount of a previously unmounted card picks up the latest
 * state automatically.
 */
function VirtualizedDiscoverGrid({
  items,
  viewerId,
  fetchNextPage,
  hasNextPage,
  isFetchingNextPage,
}: {
  items: DiscoverItem[];
  viewerId: number | null;
  fetchNextPage: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
}) {
  const parentRef = useRef<HTMLUListElement | null>(null);

  const { virtualizer, virtualRows, columns, totalSize } =
    useVirtualDiscoverGrid({
      count: items.length,
      parentRef,
      forceColumns: 1,
      estimateRowHeight: 120,
    });
  const scrollMargin = virtualizer.options.scrollMargin;
  // The virtualizer measures each row as
  // `start = paddingStart + scrollMargin` for the first item, so
  // `virtualRow.start` already includes `scrollMargin`. The grid
  // element itself lives `scrollMargin` pixels down the document
  // (that's how we computed scrollMargin in the first place). So to
  // place each row at its correct intra-grid offset, the translateY
  // must subtract scrollMargin. Without this, the first row renders
  // at `translateY(scrollMargin)`, producing a ~scrollMargin-px
  // empty strip above the first card. Note: `totalSize` is already
  // `end - scrollMargin` per virtual-core `getTotalSize`, so no
  // double-adjustment there.

  return (
    <>
      <ul
        ref={parentRef}
        className="discover-grid repo-row-list"
        data-virtual-columns={columns}
        style={{
          position: "relative",
          height: items.length === 0 ? undefined : `${totalSize}px`,
          display: "block",
          listStyle: "none",
          padding: 0,
          margin: 0,
        }}
      >
        {virtualRows.map((virtualRow) => {
          const rowStart = virtualRow.index * columns;
          const rowItems = items.slice(rowStart, rowStart + columns);
          return (
            <div
              key={virtualRow.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className="discover-virtual-row"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                paddingBottom: "8px",
              }}
            >
              {rowItems.map((item) => (
                <DiscoverResultCard
                  key={itemKey(item)}
                  item={item}
                  viewerId={viewerId}
                />
              ))}
            </div>
          );
        })}
      </ul>

      <InfiniteScrollSentinel
        onIntersect={fetchNextPage}
        enabled={hasNextPage && !isFetchingNextPage}
      >
        {isFetchingNextPage ? (
          <div className="discover-loading" role="status" aria-busy="true">
            <Loader2 size={14} className="spin" aria-hidden="true" />
            Loading more…
          </div>
        ) : !hasNextPage && items.length > 0 ? (
          <div className="discover-end" role="status">
            You&apos;ve reached the end.
          </div>
        ) : null}
      </InfiniteScrollSentinel>
    </>
  );
}

function DiscoverResultCard({
  item,
  viewerId,
}: {
  item: DiscoverItem;
  viewerId: number | null;
}) {
  const data = item.data;
  const href = detailHrefFor(item);
  const flags: { label: string; variant?: "fork" }[] = [];
  if (data.is_forked) flags.push({ label: "Forked", variant: "fork" });
  const roleLabel =
    viewerId !== null && data.creator.id === viewerId ? "Owner" : undefined;
  return (
    <RepoRow
      type={DISCOVER_TYPE_TO_KIND[item.type]}
      href={href}
      name={data.name}
      description={data.description}
      creatorUsername={data.creator.username}
      visibility={data.visibility}
      starsCount={data.stars_count}
      forksCount={data.forks_count}
      roleLabel={roleLabel}
      flags={flags}
      updatedAt={data.updated_at}
      latestCommitAt={
        "latest_commit" in data ? (data.latest_commit?.created_at ?? null) : null
      }
    />
  );
}

const DISCOVER_TYPE_TO_KIND: Record<DiscoverItem["type"], RepoKind> = {
  exercise: "exercises",
  bundle: "bundles",
  workout: "workouts",
  program: "programs",
};

function detailHrefFor(item: DiscoverItem): string {
  return repoUrl(
    DISCOVER_TYPE_TO_KIND[item.type],
    item.data.creator.username,
    item.data.slug,
  );
}

// Named exports for tests.
export { flattenAndDedupe };
