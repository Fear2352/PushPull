import apiClient from "./apiConfig";
import type {
  Exercise,
  ExerciseBundle,
  Workout,
  Program,
} from "@/lib/types";

/**
 * Morph alias used by `StarController` to identify the asset type. Matches
 * the backend's enforceMorphMap configuration in `AppServiceProvider`.
 */
export type StarrableType =
  | "exercise"
  | "exercise_bundle"
  | "workout"
  | "program";

/**
 * Discriminated union of starred item shapes — `item` is narrowed by `type`
 * so consumers can switch on it without re-asserting.
 */
export type StarredItem =
  | { starred_at: string; type: "exercise"; item: Exercise }
  | { starred_at: string; type: "exercise_bundle"; item: ExerciseBundle }
  | { starred_at: string; type: "workout"; item: Workout }
  | { starred_at: string; type: "program"; item: Program };

/**
 * `/user/starred` returns Laravel's default `{data, meta, links}` paginator
 * shape via `StarController::index` — NOT the flat `PaginatedResponse<T>`
 * shape used by other endpoints. Type the response accurately so the
 * frontend never reads the wrong field.
 */
export interface StarredAssetsResponse {
  data: StarredItem[];
  meta: {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
  };
  links: {
    next: string | null;
    prev: string | null;
  };
}

export const getStarredAssets = (params?: {
  /**
   * Morph-alias filter. Accepts a single `StarrableType` or a
   * comma-separated list of morph aliases (backend splits on `,` per
   * `StarController::index`).
   */
  type?: StarrableType | string;
  page?: number;
  per_page?: number;
}) =>
  apiClient.get<StarredAssetsResponse>("/user/starred", {
    params,
  });
