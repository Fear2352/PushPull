// Discover types — the shape of GET /discover's unified response.
//
// The backend `DiscoverService` returns a mixed-type feed where every
// row carries a short discriminator (`exercise` / `bundle` / `workout` /
// `program`) plus the type-appropriate Resource payload. The frontend
// consumes the response via a discriminated union so every card
// renderer can switch on `item.type` and have `item.data` narrow to the
// right model.
//
// Backend source of truth:
//   - `App\Services\Discover\DiscoverResponse::jsonSerialize()` — top-level
//     envelope `{ data, next_cursor, has_more, types_included, warnings }`.
//   - `App\Services\Discover\DiscoverService::serializeItems()` — each
//     item is `{ type: <short string>, data: <Resource array> }` where
//     the Resource matches the existing ExerciseResource /
//     ExerciseBundleResource / WorkoutResource / ProgramResource shapes.
//
// The type aliases and envelope types below must stay in lockstep with
// those two files. See `documentation/frontend/discover_rework.md` and
// `documentation/backend/discover_rework.md` for the full contract.

import type { Exercise } from "./exercise";
import type { ExerciseBundle } from "./bundle";
import type { Workout } from "./workout";
import type { Program } from "./program";

/**
 * Short asset-type discriminator used in the unified discover feed. The
 * backend's `DiscoverService::TYPE_ORDER` uses the same four values in
 * the same order; the frontend relies on that order for the atomic →
 * composite filter panel grouping (exercise → bundle → workout → program).
 */
export const ASSET_TYPES = [
  "exercise",
  "bundle",
  "workout",
  "program",
] as const;

export type AssetType = (typeof ASSET_TYPES)[number];

export function isAssetType(value: string): value is AssetType {
  return (ASSET_TYPES as readonly string[]).includes(value);
}

/**
 * Sort key for the discover feed. Matches
 * `DiscoverService::VALID_SORTS`. `newest` is the default and is
 * omitted from the canonical URL.
 */
export const SORT_KEYS = [
  "newest",
  "most_starred",
  "most_forked",
  "relevance",
] as const;

export type SortKey = (typeof SORT_KEYS)[number];

export function isSortKey(value: string): value is SortKey {
  return (SORT_KEYS as readonly string[]).includes(value);
}

/**
 * Discriminated-union item from the discover feed. Consumers MUST
 * switch on `type` before touching `data` so TypeScript can narrow to
 * the correct model shape.
 */
export type DiscoverItem =
  | { type: "exercise"; data: Exercise }
  | { type: "bundle"; data: ExerciseBundle }
  | { type: "workout"; data: Workout }
  | { type: "program"; data: Program };

/**
 * Full envelope returned by `GET /discover`.
 *
 * - `data` — heterogeneous page of items. Every entry is a
 *   discriminated-union `DiscoverItem`.
 * - `next_cursor` — opaque cursor string or `null` at the end of the
 *   feed. Passed back unchanged on the next request.
 * - `has_more` — `true` if more rows exist beyond this page. Used to
 *   decide whether to keep firing infinite-scroll requests.
 * - `types_included` — the backend's effective type set after dropping
 *   invalid values. The frontend uses this to render the type chips in
 *   the filter panel (it's the source of truth after backend validation).
 * - `warnings` — user-facing warning strings for dropped or misapplied
 *   filters. A fixed vocabulary — see the structured warnings contract
 *   in `.claude/memory/reference_structured_warnings_contract.md`.
 *   Empty array `[]` means "all good"; never `null`.
 */
export interface DiscoverResponse {
  data: DiscoverItem[];
  next_cursor: string | null;
  has_more: boolean;
  types_included: AssetType[];
  warnings: string[];
}

/**
 * Params accepted by the `discover()` API wrapper. All fields are
 * optional — the backend treats missing params as "no filter".
 *
 * Multi-value fields (`types`, `exercise_muscles`, `exercise_categories`)
 * are csv strings because axios serialises them that way into the
 * querystring. The frontend's URL parser + `discoverUrlFiltersToApiParams`
 * helper assemble them from structured arrays.
 */
export interface DiscoverApiParams {
  types?: string;
  search?: string;
  user?: string;
  sort?: SortKey;
  is_forked?: boolean;
  is_starred?: boolean;
  created_after?: string;
  created_before?: string;
  exercise_muscles?: string;
  exercise_categories?: string;
  cursor?: string;
  per_page?: number;
}
