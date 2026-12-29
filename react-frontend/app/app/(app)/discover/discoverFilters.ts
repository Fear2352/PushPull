/**
 * URL contract + bridge helpers for the unified `/discover` page.
 *
 * Three layers meet here:
 *
 *   1. The browser URL `URLSearchParams` — the canonical, shareable
 *      representation. Defaults are stripped so `/discover` is the
 *      baseline unfiltered feed.
 *   2. The typed {@link DiscoverUrlFilters} value object — the internal
 *      representation used by the page's controllers. Every field has
 *      a well-defined default state.
 *   3. The API call params ({@link DiscoverApiParams}) — the shape
 *      axios sends to `GET /discover`.
 *
 * The search-input layer (see `./searchSyntax.ts`) also produces a
 * {@link ParsedQuery}; bridge functions below convert between
 * {@link ParsedQuery} and {@link DiscoverUrlFilters} so the input and
 * the filter panel can both drive the same URL.
 *
 * Pure module — no React, no hooks.
 */

import type {
  AssetType,
  DiscoverApiParams,
  SortKey,
} from "@/lib/types/discover";
import { isAssetType, isSortKey } from "@/lib/types/discover";
import {
  DEFAULT_PARSED_QUERY,
  type ParsedQuery,
} from "./searchSyntax";

export type { AssetType, SortKey };

// ---------------------------------------------------------------------------
// Types + defaults
// ---------------------------------------------------------------------------

/**
 * The typed, fully-normalised filter state for the discover page.
 *
 * Empty arrays mean "no filter". `null` on scalar fields means "not
 * set" (the backend defaults to "no filter" for missing params).
 *
 * `cursor` is carried on the object for the API-params conversion but
 * never written to the browser URL — see {@link serializeDiscoverUrl}.
 */
export interface DiscoverUrlFilters {
  types: AssetType[];
  search: string;
  user: string | null;
  sort: SortKey;
  isForked: boolean | null;
  isStarred: boolean | null;
  createdAfter: string | null;
  createdBefore: string | null;
  exerciseMuscles: string[];
  exerciseCategories: string[];
  cursor: string | null;
}

export const DEFAULT_DISCOVER_URL_FILTERS: DiscoverUrlFilters = {
  types: [],
  search: "",
  user: null,
  sort: "newest",
  isForked: null,
  isStarred: null,
  createdAfter: null,
  createdBefore: null,
  exerciseMuscles: [],
  exerciseCategories: [],
  cursor: null,
};

// ---------------------------------------------------------------------------
// URL ↔ filters
// ---------------------------------------------------------------------------

function splitCsvParam(raw: string | null): string[] {
  if (raw === null || raw === "") return [];
  return raw
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

function parseBoolParam(raw: string | null): boolean | null {
  if (raw === null) return null;
  const normalised = raw.trim().toLowerCase();
  if (normalised === "true" || normalised === "1") return true;
  if (normalised === "false" || normalised === "0") return false;
  return null;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDateParam(raw: string | null): string | null {
  if (raw === null || !DATE_REGEX.test(raw)) return null;
  const iso = `${raw}T00:00:00.000Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10) === raw ? raw : null;
}

/**
 * Parse a `URLSearchParams` into a fully-typed
 * {@link DiscoverUrlFilters}. Unknown values are silently dropped (the
 * backend will produce its own warnings for anything that survives).
 *
 * `cursor` is picked up if present but is never written back into the
 * browser URL by {@link serializeDiscoverUrl}.
 */
export function parseDiscoverUrl(
  params: URLSearchParams
): DiscoverUrlFilters {
  const types = splitCsvParam(params.get("types"))
    .map((t) => t.toLowerCase())
    .filter((t): t is AssetType => isAssetType(t));

  const rawSort = params.get("sort");
  const sort: SortKey =
    rawSort !== null && isSortKey(rawSort.toLowerCase())
      ? (rawSort.toLowerCase() as SortKey)
      : "newest";

  return {
    types: dedupeArray(types),
    search: params.get("search") ?? "",
    user: params.get("user") || null,
    sort,
    isForked: parseBoolParam(params.get("is_forked")),
    isStarred: parseBoolParam(params.get("is_starred")),
    createdAfter: parseDateParam(params.get("created_after")),
    createdBefore: parseDateParam(params.get("created_before")),
    exerciseMuscles: dedupeArray(
      splitCsvParam(params.get("exercise_muscles")).map((v) => v.toLowerCase())
    ),
    exerciseCategories: dedupeArray(
      splitCsvParam(params.get("exercise_categories")).map((v) =>
        v.toLowerCase()
      )
    ),
    cursor: params.get("cursor") || null,
  };
}

function dedupeArray<T>(values: T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const v of values) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/**
 * Serialise a typed filter state into a `URLSearchParams`. Defaults
 * are stripped — the canonical URL for an unfiltered feed is `/discover`
 * (no querystring).
 *
 * `cursor` is NEVER written to the URL — filter changes reset the
 * cursor to null in the page controller, and the paginator owns the
 * in-memory cursor state. Writing cursor to the URL would make the
 * back button return to page N of a stale filter set instead of the
 * fresh first page.
 */
export function serializeDiscoverUrl(
  filters: DiscoverUrlFilters
): URLSearchParams {
  const out = new URLSearchParams();

  if (filters.types.length > 0) {
    out.set("types", filters.types.join(","));
  }
  if (filters.search.length > 0) {
    out.set("search", filters.search);
  }
  if (filters.user !== null) {
    out.set("user", filters.user);
  }
  if (filters.sort !== "newest") {
    out.set("sort", filters.sort);
  }
  if (filters.isForked !== null) {
    out.set("is_forked", filters.isForked ? "true" : "false");
  }
  if (filters.isStarred !== null) {
    out.set("is_starred", filters.isStarred ? "true" : "false");
  }
  if (filters.createdAfter !== null) {
    out.set("created_after", filters.createdAfter);
  }
  if (filters.createdBefore !== null) {
    out.set("created_before", filters.createdBefore);
  }
  if (filters.exerciseMuscles.length > 0) {
    out.set("exercise_muscles", filters.exerciseMuscles.join(","));
  }
  if (filters.exerciseCategories.length > 0) {
    out.set("exercise_categories", filters.exerciseCategories.join(","));
  }

  return out;
}

// ---------------------------------------------------------------------------
// Bridge: ParsedQuery ↔ DiscoverUrlFilters
// ---------------------------------------------------------------------------

/**
 * Convert a {@link ParsedQuery} (from the search input) into
 * {@link DiscoverUrlFilters}. The `cursor` is always null — the input
 * has no concept of pagination state.
 *
 * Warnings from the ParsedQuery are dropped here — they belong to the
 * input's own presentation layer, not to the URL state.
 */
export function parsedQueryToUrlFilters(
  parsed: ParsedQuery
): DiscoverUrlFilters {
  return {
    types: [...parsed.types],
    search: parsed.text,
    user: parsed.user,
    sort: parsed.sort,
    isForked: parsed.isForked,
    isStarred: parsed.isStarred,
    createdAfter: parsed.createdAfter,
    createdBefore: parsed.createdBefore,
    exerciseMuscles: [...parsed.exerciseMuscles],
    exerciseCategories: [...parsed.exerciseCategories],
    cursor: null,
  };
}

/**
 * Reverse bridge — convert {@link DiscoverUrlFilters} back into a
 * {@link ParsedQuery} suitable for re-hydrating the search input. The
 * returned ParsedQuery carries an empty warnings list; warnings are
 * generated fresh on every parse pass.
 */
export function urlFiltersToParsedQuery(
  filters: DiscoverUrlFilters
): ParsedQuery {
  return {
    ...DEFAULT_PARSED_QUERY,
    text: filters.search,
    types: [...filters.types],
    user: filters.user,
    sort: filters.sort,
    isForked: filters.isForked,
    isStarred: filters.isStarred,
    createdAfter: filters.createdAfter,
    createdBefore: filters.createdBefore,
    exerciseMuscles: [...filters.exerciseMuscles],
    exerciseCategories: [...filters.exerciseCategories],
    warnings: [],
  };
}

// ---------------------------------------------------------------------------
// API params
// ---------------------------------------------------------------------------

/**
 * Convert a typed filter state into the axios query-param object for
 * `GET /discover`. Omits fields that equal their default state so the
 * serialised querystring matches the canonical URL.
 */
export function discoverUrlFiltersToApiParams(
  filters: DiscoverUrlFilters
): DiscoverApiParams {
  const out: DiscoverApiParams = {};

  if (filters.types.length > 0) {
    out.types = filters.types.join(",");
  }
  if (filters.search.length > 0) {
    out.search = filters.search;
  }
  if (filters.user !== null) {
    out.user = filters.user;
  }
  if (filters.sort !== "newest") {
    out.sort = filters.sort;
  }
  if (filters.isForked !== null) {
    out.is_forked = filters.isForked;
  }
  if (filters.isStarred !== null) {
    out.is_starred = filters.isStarred;
  }
  if (filters.createdAfter !== null) {
    out.created_after = filters.createdAfter;
  }
  if (filters.createdBefore !== null) {
    out.created_before = filters.createdBefore;
  }
  if (filters.exerciseMuscles.length > 0) {
    out.exercise_muscles = filters.exerciseMuscles.join(",");
  }
  if (filters.exerciseCategories.length > 0) {
    out.exercise_categories = filters.exerciseCategories.join(",");
  }
  if (filters.cursor !== null) {
    out.cursor = filters.cursor;
  }

  return out;
}
