import apiClient, { parseResponse } from "./apiConfig";
import type {
  CursorPaginatedResponse,
  DiscoverApiParams,
  DiscoverResponse,
} from "@/lib/types";
import { FeedResponseSchema, type FeedItem } from "@/lib/types/feedSchema";

/**
 * `GET /discover` — unified public asset feed.
 *
 * Backend source of truth: `App\Http\Controllers\DiscoverController::index`
 * → `App\Services\Discover\DiscoverService::discover`. The endpoint is
 * public (unauthenticated), accepts every filter via query params, and
 * returns a mixed-type discriminated-union feed with cursor pagination.
 *
 * The response envelope is `{data, next_cursor, has_more, types_included,
 * warnings}` — note it differs from Laravel's stock cursor paginator
 * shape (no `meta` nesting). See `documentation/backend/discover_rework.md`
 * and `.claude/memory/reference_discover_paginator_pattern.md` for the
 * full contract.
 *
 * The optional `options` argument forwards an axios request-config subset —
 * the top-bar autocomplete (feature 09) uses it to pass React Query's
 * `signal` so in-flight requests abort on the next keystroke.
 */
export const discover = (
  params?: DiscoverApiParams,
  options?: { signal?: AbortSignal },
) => apiClient.get<DiscoverResponse>("/discover", { params, signal: options?.signal });

// --- Activity feed (unrelated to /discover — kept in this module
//     because it shares the same "browse public content" concern).
//
// Re-exported so existing imports (`import { getFeed, type FeedItem }
// from "@/lib/api/discover"`) keep working even though the canonical
// `FeedItem` type + `FeedResponseSchema` now live in
// `lib/types/feedSchema.ts`. See the feedSchema comment header for the
// wire-shape contract.

export type { FeedItem };

export const getFeed = async (params?: { cursor?: string; per_page?: number }) => {
  const res = await apiClient.get<CursorPaginatedResponse<FeedItem>>("/feed", { params });
  res.data = parseResponse(
    FeedResponseSchema,
    res.data,
    "GET /feed",
  ) as CursorPaginatedResponse<FeedItem>;
  return res;
};
