import { z } from "zod";

/**
 * Shared response schemas used across multiple asset types. Mirrors
 * `lib/types/shared.ts` + `lib/types/api.ts` — consolidated here so
 * consumers import types from one place and call sites can reuse the
 * paginator helper.
 */

// ── Star ────────────────────────────────────────────────────────────────

export const StarSchema = z.object({
  id: z.number(),
  user_id: z.number(),
});
export type Star = z.infer<typeof StarSchema>;

// ── API error envelope ──────────────────────────────────────────────────

export const ValidationErrorsSchema = z.record(z.string(), z.array(z.string()));
export type ValidationErrors = z.infer<typeof ValidationErrorsSchema>;

export const ApiErrorSchema = z.object({
  message: z.string(),
  errors: ValidationErrorsSchema.optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ── Paginator envelopes ────────────────────────────────────────────────
//
// Laravel API Resource collections wrap paginated results as
// `{data, links: {first,last,prev,next}, meta: {current_page, ...}}`.
// Historically this schema expected the flat paginator shape and fired
// `ApiShapeError` on every real list response; the test mocks also used
// the flat shape, so vitest stayed green while the product could not
// load any list page (active-programs, library, schedule, log,
// discover). The `.transform` below accepts the real envelope but
// flattens it to the interface `PaginatedResponse<T>` (see
// `lib/types/api.ts`), so consumer code reads `.data`, `.last_page`,
// `.total` directly without knowing about `meta`.

const PaginatorMetaSchema = z.object({
  current_page: z.number(),
  per_page: z.number(),
  total: z.number(),
  last_page: z.number(),
  from: z.number().nullable().optional(),
  to: z.number().nullable().optional(),
});

const PaginatorLinksSchema = z
  .object({
    first: z.string().nullable().optional(),
    last: z.string().nullable().optional(),
    prev: z.string().nullable().optional(),
    next: z.string().nullable().optional(),
  })
  .optional();

/**
 * Offset-based paginator used by own-asset, commit, and log listings.
 * Factory over an inner item schema so each call site can pass its
 * specific item type. Accepts the wire envelope (`{data, links, meta}`)
 * and transforms to the flat `PaginatedResponse<T>` shape consumers
 * already use.
 */
export const PaginatedResponseSchema = <Item extends z.ZodTypeAny>(
  item: Item
) =>
  z
    .object({
      data: z.array(item),
      links: PaginatorLinksSchema,
      meta: PaginatorMetaSchema,
    })
    .transform(({ data, meta }) => ({
      data,
      current_page: meta.current_page,
      per_page: meta.per_page,
      total: meta.total,
      last_page: meta.last_page,
      from: meta.from ?? null,
      to: meta.to ?? null,
    }));

/**
 * Cursor-based paginator used by starred lists and the activity feed.
 * Discover uses its own bespoke shape — see `discoverSchema.ts`.
 */
export const CursorPaginatedResponseSchema = <Item extends z.ZodTypeAny>(
  item: Item
) =>
  z.object({
    data: z.array(item),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
  });

