import type { AxiosResponse } from "axios";

import type {
  CursorPaginatedResponse,
  PaginatedResponse,
} from "@/lib/types/api";
import type { AssetType, DiscoverResponse } from "@/lib/types/discover";
import type { LibraryItem } from "@/lib/types/librarySchema";

/**
 * Typed AxiosResponse factory for unit-test mocks.
 *
 * Why this helper exists — Reaudit Testing Infra Phase 4 (RT-12 / RT-13).
 * Before this file, every test that mocked a paginated `lib/api/*.ts`
 * function handwrote a `{data, current_page, last_page, per_page, total}`
 * literal and then coerced the shape with
 * `as unknown as Awaited<ReturnType<typeof fn>>`. Two classes of silent
 * bug could hide behind those casts:
 *   1. Drift — if the consumer type added a new required field, the cast
 *      absorbed the mismatch and the test stayed green.
 *   2. Misalignment — a test could mock a field the component never reads
 *      (or read a field the mock never set) and the cast would paper over
 *      the mistake.
 *
 * The helpers below return the concrete consumer-facing type directly, so
 * the cast is unnecessary. Type errors at the mock site now fail the
 * test suite instead of hiding behind `as unknown as Awaited<...>`.
 *
 * The "wire" variant (`mockWirePaginated`) is intentionally separate —
 * used by the small set of tests that mock `apiClient.get` directly, so
 * the `parseResponse` + `.transform()` chain runs inside the code under
 * test. Consumer-facing mocks (`lib/api/*.ts` wrappers) use
 * `mockPaginatedResponse`.
 */

function ax<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as AxiosResponse<T>["config"],
  };
}

// ── Single-resource + offset-paginated ─────────────────────────────────

/**
 * Wraps a fully-typed payload in an `AxiosResponse<T>`. Use this for
 * show/detail endpoints (`getWorkout`, `getTodayWorkout`,
 * `getAuthUser`, …) where the consumer reads `res.data` directly.
 */
export function mockAxiosResponse<T>(data: T): AxiosResponse<T> {
  return ax(data);
}

export type PaginatedMockOpts = {
  page?: number;
  per_page?: number;
  total?: number;
  last_page?: number;
};

function resolvePaginatedMeta(itemCount: number, opts: PaginatedMockOpts) {
  const current_page = opts.page ?? 1;
  const per_page = opts.per_page ?? 20;
  const total = opts.total ?? itemCount;
  const last_page =
    opts.last_page ?? Math.max(1, Math.ceil(total / Math.max(1, per_page)));
  const from = itemCount === 0 ? null : (current_page - 1) * per_page + 1;
  const to = itemCount === 0 ? null : from! + itemCount - 1;
  return { current_page, per_page, total, last_page, from, to };
}

/**
 * Consumer-facing paginated response (post-`parseResponse` flat shape).
 * Use this when the test mocks a wrapper in `lib/api/*.ts` (e.g.
 * `getLibrary`, `getActivePrograms`) — the wrapper has already run
 * `parseResponse`, so the test hands back the flat interface.
 */
export function mockPaginatedResponse<T>(
  items: T[],
  opts: PaginatedMockOpts = {}
): AxiosResponse<PaginatedResponse<T>> {
  const meta = resolvePaginatedMeta(items.length, opts);
  return ax({
    data: items,
    current_page: meta.current_page,
    last_page: meta.last_page,
    per_page: meta.per_page,
    total: meta.total,
    from: meta.from,
    to: meta.to,
  });
}

/**
 * Wire-shape paginated response — `{data, links, meta}` as emitted by
 * Laravel API Resource collections. Use this when the test mocks
 * `apiClient.get` directly so the real `parseResponse` path runs inside
 * the code under test.
 */
export function mockWirePaginated<T>(
  items: T[],
  opts: PaginatedMockOpts = {}
): AxiosResponse<{
  data: T[];
  links: { first: null; last: null; prev: null; next: null };
  meta: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
    from: number | null;
    to: number | null;
    path: string;
  };
}> {
  const meta = resolvePaginatedMeta(items.length, opts);
  return ax({
    data: items,
    links: { first: null, last: null, prev: null, next: null },
    meta: { ...meta, path: "http://localhost/api" },
  });
}

// ── Unified library (/library) ─────────────────────────────────────────

/**
 * `/library` paginated response — same envelope as
 * `mockPaginatedResponse` (flat post-`parseResponse` shape), but with a
 * `{type, data}` discriminated-union item. Use for tests that mock
 * `getLibrary` from `@/lib/api/library` directly.
 *
 * Library + Filter Rework Phase A (2026-04-24).
 */
export function mockLibraryResponse(
  items: LibraryItem[],
  opts: PaginatedMockOpts = {},
): AxiosResponse<PaginatedResponse<LibraryItem>> {
  return mockPaginatedResponse<LibraryItem>(items, opts);
}

// ── Cursor-paginated (feed) ────────────────────────────────────────────

export type CursorMockOpts = {
  next_cursor?: string | null;
  has_more?: boolean;
};

/**
 * Flat cursor shape — `{data, next_cursor, has_more}`. Applies to
 * `/feed` (and any future cursor-paginated endpoint that matches
 * `CursorPaginatedResponseSchema`). `/discover` has its own bespoke
 * envelope — use `mockDiscoverResponse` for that.
 */
export function mockCursorPaginated<T>(
  items: T[],
  opts: CursorMockOpts = {}
): AxiosResponse<CursorPaginatedResponse<T>> {
  return ax({
    data: items,
    next_cursor: opts.next_cursor ?? null,
    has_more: opts.has_more ?? false,
  });
}

// ── Discover bespoke envelope ──────────────────────────────────────────

export type DiscoverMockOpts = {
  next_cursor?: string | null;
  has_more?: boolean;
  types_included?: AssetType[];
  warnings?: string[];
};

/**
 * `/discover` envelope — `{data, next_cursor, has_more, types_included,
 * warnings}`. Defaults cover the common empty-result shape; pass any
 * field explicitly to pin specific behaviour (e.g. the warnings
 * contract).
 */
export function mockDiscoverResponse(
  items: DiscoverResponse["data"],
  opts: DiscoverMockOpts = {}
): AxiosResponse<DiscoverResponse> {
  return ax({
    data: items,
    next_cursor: opts.next_cursor ?? null,
    has_more: opts.has_more ?? false,
    types_included:
      opts.types_included ?? ["exercise", "bundle", "workout", "program"],
    warnings: opts.warnings ?? [],
  });
}
