"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Dumbbell, Eye, Search } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { CreateRepoMenu } from "@/components/library/CreateRepoMenu";
import { RepoRow } from "@/components/library/RepoRow";
import { Pagination } from "@/components/library/Pagination";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { useStickyPerPage } from "@/lib/hooks/useStickyPerPage";
import {
  useCategories,
  useMuscleGroups,
  useMuscles,
} from "@/lib/hooks/useLookups";
import {
  useUpdateAssetMetadata,
  type AssetTypeKey,
} from "@/lib/hooks/useUpdateAssetMetadata";
import { getLibrary } from "@/lib/api/library";
import { STALE_TIMES } from "@/lib/queryClient";
import { repoUrl } from "@/lib/urls/repoUrls";
import {
  ASSET_TYPES,
  type AssetType,
} from "@/lib/types/discover";
import type { PaginatedResponse } from "@/lib/types";
import type { LibraryItem } from "@/lib/types/librarySchema";
import {
  DEFAULT_PER_PAGE,
  LIBRARY_TYPE_TO_KIND,
  activeFilterCount as computeActiveFilterCount,
  hasAnyFilterExceptScope,
  libraryStateToApiParams,
  parseLibraryUrl,
  serializeLibraryUrl,
  type LibraryScope,
  type LibrarySort,
  type LibraryUrlState,
  type LibraryVisibility,
} from "./libraryFilters";

const PER_PAGE_STORAGE_KEY = "library.perPage";

const TYPE_LABELS: Record<AssetType, string> = {
  exercise: "Exercises",
  bundle: "Bundles",
  workout: "Workouts",
  program: "Programs",
};

const SORT_OPTIONS: ReadonlyArray<{ value: LibrarySort; label: string }> = [
  { value: "recently_updated", label: "Recently updated" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "alphabetical", label: "Alphabetical" },
  { value: "most_starred", label: "Most starred" },
  { value: "most_forked", label: "Most forked" },
  { value: "relevance", label: "Relevance" },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{
  value: LibraryVisibility | "";
  label: string;
}> = [
  { value: "", label: "All" },
  { value: "public", label: "Public" },
  { value: "unlisted", label: "Unlisted" },
  { value: "private", label: "Private" },
];

export default function LibraryHubClient() {
  return (
    <Suspense
      fallback={
        <section className="app-page library-page">
          <PageHeader title="Library" />
          <div className="library-loading" role="status">
            Loading...
          </div>
        </section>
      }
    >
      <LibraryHubClientInner />
    </Suspense>
  );
}

function LibraryHubClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── URL → state ───────────────────────────────────────────────────────
  const urlState = useMemo<LibraryUrlState>(
    () => parseLibraryUrl(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  // ── Sticky per-page ───────────────────────────────────────────────────
  const { value: perPage, setStickyValue: setStickyPerPage } =
    useStickyPerPage(
      PER_PAGE_STORAGE_KEY,
      DEFAULT_PER_PAGE,
      urlState.perPage,
    );

  // ── Search input with set-during-render sentinel ──────────────────────
  const [searchInput, setSearchInput] = useState(urlState.search);
  const [lastSeenSearch, setLastSeenSearch] = useState(urlState.search);
  if (urlState.search !== lastSeenSearch) {
    setLastSeenSearch(urlState.search);
    setSearchInput(urlState.search);
  }
  const debouncedSearch = useDebouncedValue(searchInput, 300);

  // ── URL update helper ─────────────────────────────────────────────────
  const pushUrl = useCallback(
    (next: LibraryUrlState) => {
      const qs = serializeLibraryUrl(next).toString();
      router.replace(qs.length > 0 ? `?${qs}` : "?");
    },
    [router],
  );

  const mutate = useCallback(
    (patch: Partial<LibraryUrlState>, opts?: { resetPage?: boolean }) => {
      const next: LibraryUrlState = { ...urlState, ...patch };
      if (opts?.resetPage !== false) next.page = 1;
      pushUrl(next);
    },
    [urlState, pushUrl],
  );

  // Push debounced search → URL (mirror DiscoverClient pattern — effect
  // wraps setTimeout, not setState, so React 19's
  // `react-hooks/set-state-in-effect` rule is respected).
  useEffect(() => {
    if (debouncedSearch === urlState.search) return;
    const handle = setTimeout(() => {
      mutate({ search: debouncedSearch });
    }, 0);
    return () => clearTimeout(handle);
  }, [debouncedSearch, urlState.search, mutate]);

  // ── Phase 51: Show in library mutation ────────────────────────────────
  // Hidden-tab rows surface a "Show in library" quick-action that calls
  // the same metadata-PATCH used by the per-asset detail page (MT-164).
  const metadataMutation = useUpdateAssetMetadata();

  // ── Lookups for muscle/category multi-selects ─────────────────────────
  const muscles = useMuscles();
  const muscleGroups = useMuscleGroups();
  const categories = useCategories();
  const muscleNames = useMemo(() => {
    const groupNames = (muscleGroups.data ?? []).map((g) => g.name);
    const atomicNames = (muscles.data ?? []).map((m) => m.name);
    return [...groupNames, ...atomicNames];
  }, [muscles.data, muscleGroups.data]);
  const categoryNames = useMemo(
    () => (categories.data ?? []).map((c) => c.name),
    [categories.data],
  );

  // Hide the exercise-only filters when the user has a types filter
  // that excludes "exercise". When the filter is unset, show them
  // (all four types requested implicitly).
  const typesSet = useMemo(
    () => new Set<AssetType>(urlState.types),
    [urlState.types],
  );
  const hasTypeFilter = urlState.types.length > 0;
  const showExerciseGroup = !hasTypeFilter || typesSet.has("exercise");

  // ── Query ─────────────────────────────────────────────────────────────
  const apiParams = useMemo(
    () => libraryStateToApiParams(urlState, perPage),
    [urlState, perPage],
  );

  const libraryFetcher = useCallback(
    ({ signal }: { signal?: AbortSignal }) =>
      getLibrary(apiParams, { signal }).then(
        (res) => res.data as PaginatedResponse<LibraryItem>,
      ),
    [apiParams],
  );

  const query = useQuery({
    queryKey: ["library", apiParams],
    queryFn: libraryFetcher,
    staleTime: STALE_TIMES.library,
    placeholderData: keepPreviousData,
  });

  const items = query.data?.data ?? [];
  const meta = query.data;
  const totalPages = meta?.last_page ?? 1;
  const total = meta?.total ?? 0;

  // Guard: if the server's last_page shrinks below the current page
  // (filter change drops the result set), snap back to page 1.
  useEffect(() => {
    if (!meta) return;
    if (urlState.page > meta.last_page && meta.last_page >= 1) {
      const handle = setTimeout(() => mutate({ page: 1 }, { resetPage: false }), 0);
      return () => clearTimeout(handle);
    }
  }, [meta, urlState.page, mutate]);

  // ── Handlers ──────────────────────────────────────────────────────────
  const handlePageChange = (page: number) => {
    mutate({ page }, { resetPage: false });
  };

  const handlePerPageChange = (next: number) => {
    setStickyPerPage(next);
    mutate({ perPage: next, page: 1 });
  };

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
  };

  const toggleType = (type: AssetType) => {
    const nextTypes = typesSet.has(type)
      ? urlState.types.filter((t) => t !== type)
      : [...urlState.types, type];
    mutate({ types: nextTypes });
  };

  const setVisibility = (value: string) => {
    mutate({
      visibility: value === "" ? null : (value as LibraryVisibility),
    });
  };

  const setSort = (value: LibrarySort) => {
    mutate({ sort: value });
  };

  const setScope = (value: LibraryScope) => {
    mutate({ scope: value });
  };

  const setIsForked = (value: "any" | "forked" | "originals") => {
    const next =
      value === "forked" ? true : value === "originals" ? false : null;
    mutate({ isForked: next });
  };

  const setCreatedAfter = (value: string) => {
    mutate({ createdAfter: value.length === 0 ? null : value });
  };
  const setCreatedBefore = (value: string) => {
    mutate({ createdBefore: value.length === 0 ? null : value });
  };
  const setExerciseMuscles = (value: string[]) => {
    mutate({ exerciseMuscles: value });
  };
  const setExerciseCategories = (value: string[]) => {
    mutate({ exerciseCategories: value });
  };

  // ── Render ────────────────────────────────────────────────────────────
  const panelActiveCount = computeActiveFilterCount(urlState);
  const filtered = hasAnyFilterExceptScope(urlState);
  const pagination = (
    <Pagination
      currentPage={urlState.page}
      totalPages={totalPages}
      perPage={perPage}
      onPageChange={handlePageChange}
      onPerPageChange={handlePerPageChange}
      disabled={query.isFetching}
    />
  );

  return (
    <section className="app-page library-page">
      <PageHeader
        title="Library"
        description="All your exercises, bundles, workouts, and programs in one place."
        actions={<CreateRepoMenu />}
      />

      <div className="library-layout">
        <UnifiedFilterPanel<LibraryScope, AssetType, string, LibrarySort>
          ariaLabel="Library filters"
          activeFilterCount={panelActiveCount}
          isLibrary={{
            value: urlState.scope,
            onChange: setScope,
            ariaLabel: "Library scope",
          }}
          search={{
            value: searchInput,
            onChange: handleSearchChange,
            placeholder: "Search library…",
            ariaLabel: "Search library",
          }}
          types={{
            value: typesSet,
            options: ASSET_TYPES,
            labels: TYPE_LABELS,
            onToggle: toggleType,
            ariaLabel: "Asset types",
          }}
          visibility={{
            value: urlState.visibility ?? "",
            options: VISIBILITY_OPTIONS,
            onChange: setVisibility,
            ariaLabel: "Visibility",
          }}
          sort={{
            value: urlState.sort,
            options: SORT_OPTIONS,
            onChange: setSort,
            ariaLabel: "Sort",
          }}
          isForked={{
            value:
              urlState.isForked === true
                ? "forked"
                : urlState.isForked === false
                  ? "originals"
                  : "any",
            onChange: setIsForked,
            ariaLabel: "Forked",
          }}
          createdAfter={{
            value: urlState.createdAfter ?? "",
            onChange: setCreatedAfter,
            ariaLabel: "Created after",
          }}
          createdBefore={{
            value: urlState.createdBefore ?? "",
            onChange: setCreatedBefore,
            ariaLabel: "Created before",
          }}
          exerciseMuscles={
            showExerciseGroup
              ? {
                  value: urlState.exerciseMuscles,
                  options: muscleNames,
                  onChange: setExerciseMuscles,
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
          exerciseCategories={
            showExerciseGroup
              ? {
                  value: urlState.exerciseCategories,
                  options: categoryNames,
                  onChange: setExerciseCategories,
                  tooltip: "Only applied to exercise results",
                }
              : undefined
          }
        />

        <div className="library-results">
          {query.isError ? (
            <div className="library-error" role="alert">
              Couldn&apos;t load your library. Please try again.
            </div>
          ) : null}

          {total > 0 ? pagination : null}

          {query.isLoading ? (
            <div
              className="library-loading"
              role="status"
              aria-busy="true"
            >
              Loading library...
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={
                filtered ? (
                  <Search size={32} aria-hidden="true" />
                ) : (
                  <Dumbbell size={32} aria-hidden="true" />
                )
              }
              title={
                filtered
                  ? "No repos match your filters"
                  : urlState.scope === "hidden"
                    ? "No hidden repos"
                    : "No repos in your library"
              }
              message={
                filtered
                  ? "Try adjusting your search or clearing filters."
                  : urlState.scope === "hidden"
                    ? "Implicit forks (created when you log against someone else's workout) appear here."
                    : "Create an exercise, bundle, workout, or program to start building your library."
              }
            />
          ) : (
            <ul className="repo-row-list">
              {items.map((item) => {
                const data = item.data;
                const kind = LIBRARY_TYPE_TO_KIND[item.type];
                const flags: { label: string; variant?: "fork" }[] = [];
                if (data.is_forked) {
                  flags.push({ label: "Forked", variant: "fork" });
                }
                // Phase 51 (MT-164): hidden-tab rows expose a quick-
                // action "Show in library" button. Backend ownership
                // is enforced by the metadata-PATCH route; we don't
                // need a per-row owner check here since the library
                // listing is already filtered to the viewer's own
                // assets (scope=hidden returns the user's hidden
                // forks only).
                const showInLibraryAction =
                  urlState.scope === "hidden" ? (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      data-testid="library-row-show"
                      disabled={metadataMutation.isPending}
                      onClick={() => {
                        if (metadataMutation.isPending) return;
                        metadataMutation.mutate({
                          type: item.type as AssetTypeKey,
                          username: data.creator.username,
                          slug: data.slug,
                          data: { is_library: true },
                          successMessage: "Asset added to your library",
                        });
                      }}
                    >
                      <Eye size={14} aria-hidden="true" />
                      {metadataMutation.isPending ? "Showing..." : "Show in library"}
                    </button>
                  ) : null;
                return (
                  <RepoRow
                    key={`${item.type}:${data.id}`}
                    type={kind}
                    href={repoUrl(kind, data.creator.username, data.slug)}
                    name={data.name}
                    description={data.description}
                    creatorUsername={data.creator.username}
                    visibility={data.visibility}
                    starsCount={data.stars_count}
                    forksCount={data.forks_count ?? 0}
                    roleLabel={urlState.scope === "hidden" ? undefined : "Owner"}
                    flags={flags}
                    updatedAt={data.updated_at}
                    actions={showInLibraryAction}
                  />
                );
              })}
            </ul>
          )}

          {total > 0 ? pagination : null}
        </div>
      </div>
    </section>
  );
}

export { PER_PAGE_STORAGE_KEY };
