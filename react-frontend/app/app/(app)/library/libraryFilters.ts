import type { LibraryFilters } from "@/lib/api/library";
import { ASSET_TYPES, type AssetType } from "@/lib/types/discover";

/**
 * Library hub URL state. Every field is normalised — `null` for
 * "omitted", typed enums otherwise. The URL contract is spelled out
 * in `documentation/plans/features/library_pagination_rework.md` →
 * Phase C.3.2.
 */
export type LibraryVisibility = "public" | "unlisted" | "private";

export type LibrarySort =
  | "newest"
  | "oldest"
  | "recently_updated"
  | "alphabetical"
  | "most_starred"
  | "most_forked"
  | "relevance";

export type LibraryScope = "library" | "hidden" | "all";

export interface LibraryUrlState {
  search: string;
  types: readonly AssetType[];
  visibility: LibraryVisibility | null;
  scope: LibraryScope;
  sort: LibrarySort;
  isForked: boolean | null;
  createdAfter: string | null;
  createdBefore: string | null;
  exerciseMuscles: readonly string[];
  exerciseCategories: readonly string[];
  page: number;
  perPage: number | null;
}

export const DEFAULT_PER_PAGE = 20;

const VISIBILITIES: readonly LibraryVisibility[] = [
  "public",
  "unlisted",
  "private",
];

const SORTS: readonly LibrarySort[] = [
  "newest",
  "oldest",
  "recently_updated",
  "alphabetical",
  "most_starred",
  "most_forked",
  "relevance",
];

const SCOPES: readonly LibraryScope[] = ["library", "hidden", "all"];

function parseCsv(raw: string | null): string[] {
  if (raw === null || raw.trim() === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseTypes(raw: string | null): AssetType[] {
  const parts = parseCsv(raw);
  const set = new Set<AssetType>();
  for (const p of parts) {
    if ((ASSET_TYPES as readonly string[]).includes(p)) {
      set.add(p as AssetType);
    }
  }
  return Array.from(set);
}

function parseVisibility(raw: string | null): LibraryVisibility | null {
  if (raw === null) return null;
  return (VISIBILITIES as readonly string[]).includes(raw)
    ? (raw as LibraryVisibility)
    : null;
}

function parseScope(raw: string | null): LibraryScope {
  if (raw !== null && (SCOPES as readonly string[]).includes(raw)) {
    return raw as LibraryScope;
  }
  return "library";
}

function parseSort(raw: string | null): LibrarySort {
  if (raw !== null && (SORTS as readonly string[]).includes(raw)) {
    return raw as LibrarySort;
  }
  return "recently_updated";
}

function parseIsForked(raw: string | null): boolean | null {
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  return null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(raw: string | null): string | null {
  if (raw === null) return null;
  return ISO_DATE.test(raw) ? raw : null;
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.floor(n);
}

function parsePerPage(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(Math.floor(n), 100);
}

export function parseLibraryUrl(params: URLSearchParams): LibraryUrlState {
  return {
    search: params.get("search") ?? "",
    types: parseTypes(params.get("types")),
    visibility: parseVisibility(params.get("visibility")),
    scope: parseScope(params.get("is_library")),
    sort: parseSort(params.get("sort")),
    isForked: parseIsForked(params.get("is_forked")),
    createdAfter: parseDate(params.get("created_after")),
    createdBefore: parseDate(params.get("created_before")),
    exerciseMuscles: parseCsv(params.get("exercise_muscles")).map((s) =>
      s.toLowerCase(),
    ),
    exerciseCategories: parseCsv(params.get("exercise_categories")).map(
      (s) => s.toLowerCase(),
    ),
    page: parsePositiveInt(params.get("page"), 1),
    perPage: parsePerPage(params.get("per_page")),
  };
}

/**
 * Build a `URLSearchParams` from a library state, omitting every field
 * at its default so the canonical URL is minimal. Defaults:
 *
 *   search = ""
 *   types = []
 *   visibility = null
 *   scope = "library"
 *   sort = "recently_updated"
 *   isForked = null
 *   createdAfter = null
 *   createdBefore = null
 *   exerciseMuscles = []
 *   exerciseCategories = []
 *   page = 1
 *   perPage = null   (consumer derives actual per_page from localStorage)
 */
export function serializeLibraryUrl(
  state: LibraryUrlState,
): URLSearchParams {
  const out = new URLSearchParams();
  if (state.search.length > 0) out.set("search", state.search);
  if (state.types.length > 0) out.set("types", state.types.join(","));
  if (state.visibility !== null) out.set("visibility", state.visibility);
  if (state.scope !== "library") out.set("is_library", state.scope);
  if (state.sort !== "recently_updated") out.set("sort", state.sort);
  if (state.isForked !== null) {
    out.set("is_forked", state.isForked ? "true" : "false");
  }
  if (state.createdAfter !== null) {
    out.set("created_after", state.createdAfter);
  }
  if (state.createdBefore !== null) {
    out.set("created_before", state.createdBefore);
  }
  if (state.exerciseMuscles.length > 0) {
    out.set("exercise_muscles", state.exerciseMuscles.join(","));
  }
  if (state.exerciseCategories.length > 0) {
    out.set("exercise_categories", state.exerciseCategories.join(","));
  }
  if (state.page !== 1) out.set("page", String(state.page));
  if (state.perPage !== null) {
    out.set("per_page", String(state.perPage));
  }
  return out;
}

/**
 * Build the flat `LibraryFilters` object consumed by `getLibrary`.
 * Strips URL-state-only fields (scope → `is_library`), merges nulls
 * into "omitted", and maps the typed scope vocab to the API vocab
 * ("library" → "true", "hidden" → "false", "all" → "all").
 */
export function libraryStateToApiParams(
  state: LibraryUrlState,
  effectivePerPage: number,
): LibraryFilters {
  const params: LibraryFilters = {
    per_page: effectivePerPage,
    page: state.page,
  };
  if (state.search.length > 0) params.search = state.search;
  if (state.types.length > 0) params.types = state.types.join(",");
  if (state.visibility !== null) params.visibility = state.visibility;
  if (state.scope === "library") params.is_library = "true";
  else if (state.scope === "hidden") params.is_library = "false";
  else params.is_library = "all";
  params.sort = state.sort;
  if (state.isForked !== null) {
    params.is_forked = state.isForked ? "true" : "false";
  }
  if (state.createdAfter !== null) params.created_after = state.createdAfter;
  if (state.createdBefore !== null)
    params.created_before = state.createdBefore;
  if (state.exerciseMuscles.length > 0) {
    params.exercise_muscles = state.exerciseMuscles.join(",");
  }
  if (state.exerciseCategories.length > 0) {
    params.exercise_categories = state.exerciseCategories.join(",");
  }
  return params;
}

export function hasAnyFilter(state: LibraryUrlState): boolean {
  return (
    state.search.length > 0 ||
    state.types.length > 0 ||
    state.visibility !== null ||
    state.scope !== "library" ||
    state.sort !== "recently_updated" ||
    state.isForked !== null ||
    state.createdAfter !== null ||
    state.createdBefore !== null ||
    state.exerciseMuscles.length > 0 ||
    state.exerciseCategories.length > 0
  );
}

/**
 * Same as `hasAnyFilter` but ignores `scope` — used by the empty-state
 * copy. "I'm in the Hidden tab with no other filter → 'No hidden
 * repos'" is a different mental model from "I searched and found
 * nothing → 'No repos match your filters'", so the scope toggle is
 * excluded from the filtered/unfiltered copy branch.
 */
export function hasAnyFilterExceptScope(state: LibraryUrlState): boolean {
  return (
    state.search.length > 0 ||
    state.types.length > 0 ||
    state.visibility !== null ||
    state.sort !== "recently_updated" ||
    state.isForked !== null ||
    state.createdAfter !== null ||
    state.createdBefore !== null ||
    state.exerciseMuscles.length > 0 ||
    state.exerciseCategories.length > 0
  );
}

/** Active-filter count shown in the UnifiedFilterPanel summary row. */
export function activeFilterCount(state: LibraryUrlState): number {
  return (
    (state.search.length > 0 ? 1 : 0) +
    (state.types.length > 0 ? 1 : 0) +
    (state.visibility !== null ? 1 : 0) +
    (state.scope !== "library" ? 1 : 0) +
    (state.sort !== "recently_updated" ? 1 : 0) +
    (state.isForked !== null ? 1 : 0) +
    (state.createdAfter !== null ? 1 : 0) +
    (state.createdBefore !== null ? 1 : 0) +
    (state.exerciseMuscles.length > 0 ? 1 : 0) +
    (state.exerciseCategories.length > 0 ? 1 : 0)
  );
}

/** Map library `AssetType` singular to `RepoKind` plural for repoUrl(). */
export const LIBRARY_TYPE_TO_KIND: Record<
  AssetType,
  "exercises" | "bundles" | "workouts" | "programs"
> = {
  exercise: "exercises",
  bundle: "bundles",
  workout: "workouts",
  program: "programs",
};
