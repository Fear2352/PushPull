"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { discover } from "@/lib/api/discover";
import { getLibrary } from "@/lib/api/library";
import { useDebouncedValue } from "./useDebouncedValue";
import { useCategories, useMuscleGroups, useMuscles } from "./useLookups";
import { useStickyPerPage } from "./useStickyPerPage";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  ForkedOption,
  LibraryScopeSourcePill,
  UnifiedFilterPanelProps,
} from "@/components/filters/UnifiedFilterPanel";
import type { Exercise, Program, Workout } from "@/lib/types";
import type { SortKey as DiscoverSortKey } from "@/lib/types/discover";

/**
 * Shared filter state + cross-endpoint query for every single-type
 * library picker. Introduced in Library + Filter Rework Phase H.6
 * (exercise pickers) and extended in H.7 to workouts + programs.
 *
 * The hook owns:
 *   - Local filter state (source pill, search input, sort, forked
 *     tri-state, created-range; muscles + categories only when the
 *     picker targets exercises).
 *   - Per-picker-type sticky `per_page` via `useStickyPerPage`
 *     (decision 7). Each asset type gets its own localStorage key:
 *     `picker.exercise.perPage`, `picker.workout.perPage`,
 *     `picker.program.perPage`.
 *   - Endpoint + query-key swap driven by the source pill
 *     (decision 3): "library" → `getLibrary({is_library:"true"})`,
 *     "hidden" → `getLibrary({is_library:"false"})`, "public" →
 *     `discover`.
 *   - Cross-endpoint sort projection — library's broader vocabulary
 *     (`recently_updated`, `oldest`, `alphabetical`) silently falls
 *     back to the discover-valid subset (`newest`, `most_starred`,
 *     `most_forked`, `relevance`) when the pill is "public". Avoids a
 *     `warnings` banner inside the picker modal. See
 *     `DiscoverService::VALID_SORTS`.
 *
 * Returns `{panelProps, query}`. The query's `data` is a flat array of
 * the narrowed asset type (`Exercise[]`, `Workout[]`, or `Program[]`).
 */

export const PICKER_PER_PAGE_STORAGE_KEYS = {
  exercise: "picker.exercise.perPage",
  workout: "picker.workout.perPage",
  program: "picker.program.perPage",
} as const;

// Kept for backward-compat with the H.6 consumers that imported it
// directly. Prefer PICKER_PER_PAGE_STORAGE_KEYS.exercise in new code.
export const EXERCISE_PICKER_PER_PAGE_STORAGE_KEY =
  PICKER_PER_PAGE_STORAGE_KEYS.exercise;
export const DEFAULT_EXERCISE_PICKER_PER_PAGE = 20;
export const DEFAULT_PICKER_PER_PAGE = 20;

export type PickerAssetType = "exercise" | "workout" | "program";

export type LibraryPickerSort =
  | "newest"
  | "oldest"
  | "recently_updated"
  | "alphabetical"
  | "most_starred"
  | "most_forked"
  | "relevance";

/** Backward-compat alias for H.6 exercise tests + consumers. */
export type ExercisePickerSort = LibraryPickerSort;

export const LIBRARY_PICKER_SORT_OPTIONS: ReadonlyArray<{
  value: LibraryPickerSort;
  label: string;
}> = [
  { value: "recently_updated", label: "Recently updated" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "alphabetical", label: "Alphabetical" },
  { value: "most_starred", label: "Most starred" },
  { value: "most_forked", label: "Most forked" },
  { value: "relevance", label: "Relevance" },
];

/** Backward-compat alias. */
export const EXERCISE_PICKER_SORT_OPTIONS = LIBRARY_PICKER_SORT_OPTIONS;

/**
 * Project a library sort value onto the discover-valid subset. Library-
 * only sorts (`oldest`, `recently_updated`, `alphabetical`) fall back
 * to the backend's discover default (`newest`) by returning
 * `undefined` (axios drops the key from the querystring).
 */
export function projectSortForDiscover(
  sort: LibraryPickerSort,
): DiscoverSortKey | undefined {
  if (sort === "newest" || sort === "most_starred" || sort === "most_forked") {
    return sort;
  }
  if (sort === "relevance") return "relevance";
  return undefined;
}

type AssetRowMap = {
  exercise: Exercise;
  workout: Workout;
  program: Program;
};

function extractAssetsFromItems<K extends PickerAssetType>(
  items: ReadonlyArray<{ type: string; data: unknown }>,
  assetType: K,
): AssetRowMap[K][] {
  return items.flatMap((item) =>
    item.type === assetType ? [item.data as AssetRowMap[K]] : [],
  );
}

export interface UseLibraryPickerFiltersOptions<T extends PickerAssetType> {
  /** Which asset leg this picker targets. Locks `types` on every query. */
  assetType: T;
  /**
   * aria-label for the outer `<aside>`. Every picker on-screen at once
   * needs a scoped label so screen readers can distinguish panels.
   */
  ariaLabel: string;
  /**
   * Gate the query — pickers that open/close via a parent flag should
   * pass `false` when closed so we don't fire a query for an invisible
   * picker. Defaults to `true`.
   */
  enabled?: boolean;
}

export interface UseLibraryPickerFiltersResult<T extends PickerAssetType> {
  panelProps: UnifiedFilterPanelProps<
    string,
    T,
    string,
    LibraryPickerSort
  >;
  query: ReturnType<typeof useQuery<AssetRowMap[T][]>>;
  source: LibraryScopeSourcePill;
  debouncedSearch: string;
}

export function useLibraryPickerFilters<T extends PickerAssetType>({
  assetType,
  ariaLabel,
  enabled = true,
}: UseLibraryPickerFiltersOptions<T>): UseLibraryPickerFiltersResult<T> {
  const [source, setSource] = useState<LibraryScopeSourcePill>("library");
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  const [muscles, setMuscles] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [sort, setSort] = useState<LibraryPickerSort>("recently_updated");
  const [isForked, setIsForked] = useState<ForkedOption>("any");
  const [createdAfter, setCreatedAfter] = useState("");
  const [createdBefore, setCreatedBefore] = useState("");

  const { value: perPage } = useStickyPerPage(
    PICKER_PER_PAGE_STORAGE_KEYS[assetType],
    DEFAULT_PICKER_PER_PAGE,
    null,
  );

  // Lookups are globally cached (24h stale) so they're effectively free
  // to mount on every picker — the second call hits the cache. The
  // exercise-scoped slot only renders when `assetType === "exercise"`,
  // so muscle/category data falls on the floor for workout/program
  // pickers without any wasted render.
  const isExercise = assetType === "exercise";
  const musclesData = useMuscles();
  const muscleGroupsData = useMuscleGroups();
  const categoriesData = useCategories();
  const muscleNames = useMemo(() => {
    if (!isExercise) return [];
    const groupNames = (muscleGroupsData.data ?? []).map((g) => g.name);
    const atomicNames = (musclesData.data ?? []).map((m) => m.name);
    return [...groupNames, ...atomicNames];
  }, [isExercise, musclesData.data, muscleGroupsData.data]);
  const categoryNames = useMemo(
    () => (isExercise ? (categoriesData.data ?? []).map((c) => c.name) : []),
    [isExercise, categoriesData.data],
  );

  const searchTrimmed = debouncedSearch.trim();
  const muscleCsv =
    isExercise && muscles.length > 0 ? muscles.join(",") : undefined;
  const categoryCsv =
    isExercise && categories.length > 0 ? categories.join(",") : undefined;
  const createdAfterParam = createdAfter.length > 0 ? createdAfter : undefined;
  const createdBeforeParam =
    createdBefore.length > 0 ? createdBefore : undefined;

  const queryKey = useMemo(
    () =>
      [
        "library-picker",
        assetType,
        source,
        {
          search: searchTrimmed || undefined,
          muscles: muscleCsv,
          categories: categoryCsv,
          sort,
          isForked,
          createdAfter: createdAfterParam,
          createdBefore: createdBeforeParam,
          perPage,
        },
      ] as const,
    [
      assetType,
      source,
      searchTrimmed,
      muscleCsv,
      categoryCsv,
      sort,
      isForked,
      createdAfterParam,
      createdBeforeParam,
      perPage,
    ],
  );

  const query = useQuery<AssetRowMap[T][]>({
    enabled,
    queryKey,
    staleTime: STALE_TIMES.library,
    queryFn: async ({ signal }) => {
      if (source === "public") {
        const res = await discover(
          {
            types: assetType,
            search: searchTrimmed || undefined,
            sort: projectSortForDiscover(sort),
            is_forked:
              isForked === "forked"
                ? true
                : isForked === "originals"
                  ? false
                  : undefined,
            exercise_muscles: muscleCsv,
            exercise_categories: categoryCsv,
            created_after: createdAfterParam,
            created_before: createdBeforeParam,
            per_page: perPage,
          },
          { signal },
        );
        return extractAssetsFromItems<T>(res.data.data, assetType);
      }
      const res = await getLibrary(
        {
          types: assetType,
          search: searchTrimmed || undefined,
          is_library: source === "hidden" ? "false" : "true",
          sort,
          is_forked:
            isForked === "forked"
              ? "true"
              : isForked === "originals"
                ? "false"
                : undefined,
          exercise_muscles: muscleCsv,
          exercise_categories: categoryCsv,
          created_after: createdAfterParam,
          created_before: createdBeforeParam,
          per_page: perPage,
          page: 1,
        },
        { signal },
      );
      return extractAssetsFromItems<T>(res.data.data, assetType);
    },
  });

  const panelProps: UnifiedFilterPanelProps<
    string,
    T,
    string,
    LibraryPickerSort
  > = {
    ariaLabel,
    variant: "picker",
    source: {
      value: source,
      onChange: setSource,
      ariaLabel: "Source",
    },
    search: {
      value: searchInput,
      onChange: setSearchInput,
      placeholder: searchPlaceholderFor(assetType),
      ariaLabel: searchAriaLabelFor(assetType),
    },
    sort: {
      value: sort,
      options: LIBRARY_PICKER_SORT_OPTIONS,
      onChange: setSort,
      ariaLabel: "Sort",
    },
    isForked: {
      value: isForked,
      onChange: setIsForked,
      ariaLabel: "Forked",
    },
    createdAfter: {
      value: createdAfter,
      onChange: setCreatedAfter,
      ariaLabel: "Created after",
    },
    createdBefore: {
      value: createdBefore,
      onChange: setCreatedBefore,
      ariaLabel: "Created before",
    },
  };

  if (isExercise) {
    panelProps.exerciseMuscles = {
      value: muscles,
      options: muscleNames,
      onChange: setMuscles,
      tooltip: "Narrow to exercises with at least one of these muscles",
    };
    panelProps.exerciseCategories = {
      value: categories,
      options: categoryNames,
      onChange: setCategories,
      tooltip: "Narrow to exercises with at least one of these categories",
    };
  }

  return {
    panelProps,
    query,
    source,
    debouncedSearch: searchTrimmed,
  };
}

function searchPlaceholderFor(assetType: PickerAssetType): string {
  if (assetType === "exercise") return "Search exercises…";
  if (assetType === "workout") return "Search workouts…";
  return "Search programs…";
}

function searchAriaLabelFor(assetType: PickerAssetType): string {
  if (assetType === "exercise") return "Search exercises";
  if (assetType === "workout") return "Search workouts";
  return "Search programs";
}

// ── Pre-bound wrappers ───────────────────────────────────────────────
//
// Each asset type gets a thin wrapper that hides the `assetType` param
// so consumers can read top-to-bottom without the generic boilerplate.
// Signature intentionally matches the pre-H.7 `useExercisePickerFilters`
// so its tests (and BlockBuilder / BundleExercisePicker / the merge
// resolver consumers) keep working with no churn.

export interface UseNarrowPickerFiltersOptions {
  ariaLabel: string;
  enabled?: boolean;
}

export function useExercisePickerFilters(
  opts: UseNarrowPickerFiltersOptions,
): UseLibraryPickerFiltersResult<"exercise"> {
  return useLibraryPickerFilters({ ...opts, assetType: "exercise" });
}

export function useWorkoutPickerFilters(
  opts: UseNarrowPickerFiltersOptions,
): UseLibraryPickerFiltersResult<"workout"> {
  return useLibraryPickerFilters({ ...opts, assetType: "workout" });
}

export function useProgramPickerFilters(
  opts: UseNarrowPickerFiltersOptions,
): UseLibraryPickerFiltersResult<"program"> {
  return useLibraryPickerFilters({ ...opts, assetType: "program" });
}

// Convenience type aliases for H.6 tests that import from the
// old module path.
export type UseExercisePickerFiltersOptions = UseNarrowPickerFiltersOptions;
export type UseExercisePickerFiltersResult =
  UseLibraryPickerFiltersResult<"exercise">;
