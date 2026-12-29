import { describe, it, expect } from "vitest";
import { z } from "zod";
import { PaginatedResponseSchema } from "@/lib/types/sharedSchema";

/**
 * Pagination-envelope regression — pins the Laravel API Resource
 * Collection wire shape (`{data, links, meta}`) so the H2-class drift
 * that silently broke every list page (reported 2026-04-17) cannot
 * re-occur.
 *
 * Prior regression: the schema expected flat `{data, current_page,
 * per_page, total, last_page}`, vitest mocks matched the schema, but
 * the real backend returns `meta.current_page` etc. via
 * `JsonResource::collection`. The ApiShapeError guard surfaced it in
 * the browser, not in tests. These checks ensure tests now fail loudly
 * if either side drifts.
 */
describe("PaginatedResponseSchema — Laravel resource-collection envelope", () => {
  const Item = z.object({ id: z.number(), name: z.string() });
  const Schema = PaginatedResponseSchema(Item);

  const wireShape = {
    data: [{ id: 1, name: "a" }],
    links: { first: "f", last: "l", prev: null, next: null },
    meta: {
      current_page: 1,
      per_page: 20,
      total: 1,
      last_page: 1,
      from: 1,
      to: 1,
    },
  };

  it("parses the real `{data, links, meta}` wire envelope", () => {
    const result = Schema.safeParse(wireShape);
    expect(result.success).toBe(true);
  });

  it("transforms to the flat shape consumers read", () => {
    const parsed = Schema.parse(wireShape);
    expect(parsed).toEqual({
      data: [{ id: 1, name: "a" }],
      current_page: 1,
      per_page: 20,
      total: 1,
      last_page: 1,
      from: 1,
      to: 1,
    });
  });

  it("rejects the old flat paginator shape (regression guard)", () => {
    const legacyFlat = {
      data: [{ id: 1, name: "a" }],
      current_page: 1,
      per_page: 20,
      total: 1,
      last_page: 1,
    };
    const result = Schema.safeParse(legacyFlat);
    expect(result.success).toBe(false);
  });

  it("rejects a payload missing `meta`", () => {
    const badNoMeta = {
      data: [{ id: 1, name: "a" }],
      links: wireShape.links,
    };
    const result = Schema.safeParse(badNoMeta);
    expect(result.success).toBe(false);
  });

  it("rejects `meta` missing a pagination field", () => {
    const badMeta = {
      data: [],
      links: wireShape.links,
      meta: { current_page: 1, per_page: 20, total: 0 },
    };
    const result = Schema.safeParse(badMeta);
    expect(result.success).toBe(false);
  });

  it("tolerates missing `links` (edge case: empty pages)", () => {
    const noLinks = {
      data: [],
      meta: {
        current_page: 1,
        per_page: 20,
        total: 0,
        last_page: 1,
        from: null,
        to: null,
      },
    };
    const result = Schema.safeParse(noLinks);
    expect(result.success).toBe(true);
  });

  it("normalises nullable from/to into null on the transformed shape", () => {
    const empty = {
      data: [],
      meta: {
        current_page: 1,
        per_page: 20,
        total: 0,
        last_page: 1,
      },
    };
    const parsed = Schema.parse(empty);
    expect(parsed.from).toBe(null);
    expect(parsed.to).toBe(null);
  });
});
