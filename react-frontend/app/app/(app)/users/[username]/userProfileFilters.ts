import type { LibraryFilters } from "@/lib/api/library";
import { ASSET_TYPES, type AssetType } from "@/lib/types/discover";

/**
 * User-profile library URL state. Mirrors the library hub's URL
 * contract (see `libraryFilters.ts`) with these differences:
 *
 *   - Default sort is `newest` — "what has this user been making",
 *     not library hub's `recently_updated` ("what have I updated").
 *   - `isLibrary` is a three-state filter ("library" / "hidden" /
 *     "all") surfaced only when the viewer is the profile user. For
 *     non-owners the URL state still carries a value but the backend
 *     silently forces `library` regardless.
 *   - `visibility` is likewise owner-only on the UI side, with the
 *     backend enforcing `public` for non-owners.
 *
 * URL serialisation mirrors the library hub's minimal-default
 * contract: each field's default is omitted from the emitted
 * query string.
 */
export type UserProfileVisibility = "public" | "unlisted" | "private";

export type UserProfileSort =
  | "newest"
  | "oldest"
  | "recently_updated"
  | "alphabetical"
  | "most_starred"
  | "most_forked"
  | "relevance";

export type UserProfileScope = "library" | "hidden" | "all";

export interface UserProfileUrlState {
  search: string;
  types: readonly AssetType[];
  visibility: UserProfileVisibility | null;
  scope: UserProfileScope;
  sort: UserProfileSort;
  isForked: boolean | null;
  createdAfter: string | null;
  createdBefore: string | null;
  exerciseMuscles: readonly string[];
  exerciseCategories: readonly string[];
  page: number;
  perPage: number | null;
}

export const DEFAULT_PER_PAGE = 20;

const VISIBILITIES: readonly UserProfileVisibility[] = [
  "public",
  "unlisted",
  "private",
];

const SORTS: readonly UserProfileSort[] = [
  "newest",
  "oldest",
  "recently_updated",
  "alphabetical",
  "most_starred",
  "most_forked",
  "relevance",
];

const SCOPES: readonly UserProfileScope[] = ["library", "hidden", "all"];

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

function parseVisibility(raw: string | null): UserProfileVisibility | null {
  if (raw === null) return null;
  return (VISIBILITIES as readonly string[]).includes(raw)
    ? (raw as UserProfileVisibility)
    : null;
}

function parseScope(raw: string | null): UserProfileScope {
  if (raw !== null && (SCOPES as readonly string[]).includes(raw)) {
    return raw as UserProfileScope;
  }
  return "library";
}

function parseSort(raw: string | null): UserProfileSort {
  if (raw !== null && (SORTS as readonly string[]).includes(raw)) {
    return raw as UserProfileSort;
  }
  return "newest";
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

export function parseUserProfileUrl(
  params: URLSearchParams,
): UserProfileUrlState {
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
    exerciseCategories: parseCsv(params.get("exercise_categories")).map((s) =>
      s.toLowerCase(),
    ),
    page: parsePositiveInt(params.get("page"), 1),
    perPage: parsePerPage(params.get("per_page")),
  };
}

export function serializeUserProfileUrl(
  state: UserProfileUrlState,
): URLSearchParams {
  const out = new URLSearchParams();
  if (state.search.length > 0) out.set("search", state.search);
  if (state.types.length > 0) out.set("types", state.types.join(","));
  if (state.visibility !== null) out.set("visibility", state.visibility);
  if (state.scope !== "library") out.set("is_library", state.scope);
  if (state.sort !== "newest") out.set("sort", state.sort);
  if (state.isForked !== null) {
    out.set("is_forked", state.isForked ? "true" : "false");
  }
  if (state.createdAfter !== null) out.set("created_after", state.createdAfter);
  if (state.createdBefore !== null) out.set("created_before", state.createdBefore);
  if (state.exerciseMuscles.length > 0) {
    out.set("exercise_muscles", state.exerciseMuscles.join(","));
  }
  if (state.exerciseCategories.length > 0) {
    out.set("exercise_categories", state.exerciseCategories.join(","));
  }
  if (state.page !== 1) out.set("page", String(state.page));
  if (state.perPage !== null) out.set("per_page", String(state.perPage));
  return out;
}

/**
 * Flatten a `UserProfileUrlState` into the `LibraryFilters` params
 * object consumed by `getUserLibrary`. The backend service enforces
 * viewer gating on `visibility` + `is_library`, so sending the
 * user's requested values is safe — a non-owner's `visibility=
 * private` is silently normalised server-side.
 */
export function userProfileStateToApiParams(
  state: UserProfileUrlState,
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
  if (state.createdBefore !== null) params.created_before = state.createdBefore;
  if (state.exerciseMuscles.length > 0) {
    params.exercise_muscles = state.exerciseMuscles.join(",");
  }
  if (state.exerciseCategories.length > 0) {
    params.exercise_categories = state.exerciseCategories.join(",");
  }
  return params;
}

export function hasAnyFilter(state: UserProfileUrlState): boolean {
  return (
    state.search.length > 0 ||
    state.types.length > 0 ||
    state.visibility !== null ||
    state.scope !== "library" ||
    state.sort !== "newest" ||
    state.isForked !== null ||
    state.createdAfter !== null ||
    state.createdBefore !== null ||
    state.exerciseMuscles.length > 0 ||
    state.exerciseCategories.length > 0
  );
}

export function hasAnyFilterExceptScope(state: UserProfileUrlState): boolean {
  return (
    state.search.length > 0 ||
    state.types.length > 0 ||
    state.visibility !== null ||
    state.sort !== "newest" ||
    state.isForked !== null ||
    state.createdAfter !== null ||
    state.createdBefore !== null ||
    state.exerciseMuscles.length > 0 ||
    state.exerciseCategories.length > 0
  );
}

export function activeFilterCount(state: UserProfileUrlState): number {
  return (
    (state.search.length > 0 ? 1 : 0) +
    (state.types.length > 0 ? 1 : 0) +
    (state.visibility !== null ? 1 : 0) +
    (state.scope !== "library" ? 1 : 0) +
    (state.sort !== "newest" ? 1 : 0) +
    (state.isForked !== null ? 1 : 0) +
    (state.createdAfter !== null ? 1 : 0) +
    (state.createdBefore !== null ? 1 : 0) +
    (state.exerciseMuscles.length > 0 ? 1 : 0) +
    (state.exerciseCategories.length > 0 ? 1 : 0)
  );
}

export const USER_PROFILE_TYPE_TO_KIND: Record<
  AssetType,
  "exercises" | "bundles" | "workouts" | "programs"
> = {
  exercise: "exercises",
  bundle: "bundles",
  workout: "workouts",
  program: "programs",
};

export const PER_PAGE_STORAGE_KEY = "user-profile.perPage";
