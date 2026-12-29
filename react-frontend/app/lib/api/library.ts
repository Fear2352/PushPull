import apiClient, { parseResponse } from "./apiConfig";
import {
  PaginatedLibraryResponseSchema,
  type LibraryItem,
} from "@/lib/types/librarySchema";
import type { PaginatedResponse } from "@/lib/types";

/**
 * Filters accepted by `GET /library`. Mirrors the backend
 * `UserLibraryRequest` rules — invalid values return 422 with a
 * per-field error. The service also accepts the same vocabulary as
 * `/discover` for `search`, `is_forked`, `created_after/before`,
 * `exercise_muscles`, `exercise_categories`; library-specific extras
 * are `visibility`, `is_library`, `sort=oldest|recently_updated|
 * alphabetical`, and `page` (offset pagination).
 */
export interface LibraryFilters {
  search?: string;
  /** csv: `exercise`, `bundle`, `workout`, `program` */
  types?: string;
  visibility?: "public" | "unlisted" | "private";
  is_library?: "true" | "false" | "all";
  sort?:
    | "newest"
    | "oldest"
    | "recently_updated"
    | "alphabetical"
    | "most_starred"
    | "most_forked"
    | "relevance";
  is_forked?: "true" | "false" | "1" | "0";
  /** `YYYY-MM-DD` */
  created_after?: string;
  /** `YYYY-MM-DD` */
  created_before?: string;
  /** csv of muscle (or muscle-group) names */
  exercise_muscles?: string;
  /** csv of category names */
  exercise_categories?: string;
  per_page?: number;
  page?: number;
}

/**
 * `GET /library` — unified authed library feed. Returns the canonical
 * `{data, links, meta}` paginator envelope with each row shaped as a
 * `{type, data}` discriminated-union entry.
 *
 * Backend: `UserLibraryController@index` →
 * `UserLibraryService::library()`. Items merge four legs
 * (every leg scoped to `created_by = authUser`) with PHP-side merge,
 * global sort, and slice — see
 * `documentation/architecture/backend.md` → UserLibraryService.
 */
export const getLibrary = async (
  params?: LibraryFilters,
  options?: { signal?: AbortSignal },
) => {
  const res = await apiClient.get<PaginatedResponse<LibraryItem>>(
    "/library",
    { params, signal: options?.signal },
  );
  res.data = parseResponse(
    PaginatedLibraryResponseSchema,
    res.data,
    "GET /library",
  );
  return res;
};

/**
 * `GET /users/{username}/library` — public creator-scoped unified
 * library feed. Returns the same `{data, links, meta}` envelope as
 * `/library` with each row shaped as `{type, data}`.
 *
 * Backend: `UserProfileLibraryController@index` →
 * `UserProfileLibraryService::library()`. Scopes every leg to
 * `created_by = profileUser` and enforces viewer gating:
 * non-owners (unauth OR different user)
 * receive only public + is_library=true rows regardless of the
 * `visibility` / `is_library` query params. Owner viewing their own
 * profile unlocks the full filter surface.
 *
 * Default sort: `newest` (not library hub's `recently_updated`) —
 * different user intent ("what has this user been making lately").
 *
 * Introduced by the library + filter rework Phase G (2026-04-24).
 * Replaces the four retired per-type routes
 * `GET /users/:u/{exercises,exercise-bundles,workouts,programs}`.
 */
export const getUserLibrary = async (
  username: string,
  params?: LibraryFilters,
  options?: { signal?: AbortSignal },
) => {
  const res = await apiClient.get<PaginatedResponse<LibraryItem>>(
    `/users/${encodeURIComponent(username)}/library`,
    { params, signal: options?.signal },
  );
  res.data = parseResponse(
    PaginatedLibraryResponseSchema,
    res.data,
    "GET /users/:username/library",
  );
  return res;
};
