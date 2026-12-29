import { describe, it, expect } from "vitest";
import { z } from "zod";

import {
  CursorPaginatedResponseSchema,
  PaginatedResponseSchema,
} from "@/lib/types/sharedSchema";
import { DiscoverResponseSchema } from "@/lib/types/discoverSchema";
import { FeedResponseSchema } from "@/lib/types/feedSchema";
import discoverDefault from "@/test/fixtures/discover/default.json";

import {
  mockAxiosResponse,
  mockCursorPaginated,
  mockDiscoverResponse,
  mockPaginatedResponse,
  mockWirePaginated,
} from "../paginatedMocks";

/**
 * Self-canary for the Phase 4 mock helpers. Every wire-shape factory
 * must produce output that passes its matching runtime zod schema, so
 * the helper and the schema cannot drift independently. Consumer-shape
 * factories (post-`parseResponse` flat shapes) have no runtime schema,
 * so we assert the structural invariants consumers rely on.
 */

const Item = z.object({ id: z.number(), name: z.string() });
const item = (id: number) => ({ id, name: `item-${id}` });

describe("paginatedMocks — mockWirePaginated", () => {
  it("produces a {data, links, meta} envelope that PaginatedResponseSchema accepts", () => {
    const res = mockWirePaginated([item(1), item(2)], {
      page: 2,
      per_page: 5,
      total: 12,
    });
    const parsed = PaginatedResponseSchema(Item).safeParse(res.data);
    expect(parsed.success).toBe(true);
  });

  it("populates meta fields consistent with the item count and opts", () => {
    const res = mockWirePaginated([item(1)], { page: 3, per_page: 1, total: 3 });
    expect(res.data.meta).toMatchObject({
      current_page: 3,
      per_page: 1,
      total: 3,
      last_page: 3,
      from: 3,
      to: 3,
    });
  });

  it("emits null from/to on an empty page", () => {
    const res = mockWirePaginated<{ id: number; name: string }>([], {});
    expect(res.data.meta.from).toBeNull();
    expect(res.data.meta.to).toBeNull();
    expect(res.data.data).toEqual([]);
  });
});

describe("paginatedMocks — mockPaginatedResponse (flat consumer shape)", () => {
  it("produces the flat post-parseResponse shape with defaults", () => {
    const res = mockPaginatedResponse([item(1), item(2), item(3)]);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      data: [item(1), item(2), item(3)],
      current_page: 1,
      per_page: 20,
      total: 3,
      last_page: 1,
    });
  });

  it("honours explicit per_page + total to drive last_page", () => {
    const res = mockPaginatedResponse([item(1)], {
      page: 2,
      per_page: 5,
      total: 21,
    });
    expect(res.data.current_page).toBe(2);
    expect(res.data.last_page).toBe(5); // ceil(21/5) = 5
    expect(res.data.total).toBe(21);
  });
});

describe("paginatedMocks — mockCursorPaginated", () => {
  it("produces a flat cursor envelope that FeedResponseSchema accepts", () => {
    const res = mockCursorPaginated([], { has_more: false });
    const parsed = FeedResponseSchema.safeParse(res.data);
    expect(parsed.success).toBe(true);
  });

  it("also passes the generic CursorPaginatedResponseSchema", () => {
    const res = mockCursorPaginated([item(1)], {
      next_cursor: "abc",
      has_more: true,
    });
    const parsed = CursorPaginatedResponseSchema(Item).safeParse(res.data);
    expect(parsed.success).toBe(true);
  });
});

describe("paginatedMocks — mockDiscoverResponse", () => {
  it("produces an envelope that DiscoverResponseSchema accepts (empty)", () => {
    const res = mockDiscoverResponse([]);
    const parsed = DiscoverResponseSchema.safeParse(res.data);
    expect(parsed.success).toBe(true);
  });

  it("accepts discriminated-union items + custom warnings vocabulary", () => {
    // Reuse a captured discover item to avoid handwriting Exercise fixtures
    // that drift from the ExerciseSchema shape.
    const item = DiscoverResponseSchema.shape.data.element.parse(
      discoverDefault.data[0]
    );
    const res = mockDiscoverResponse([item], {
      next_cursor: "cursor-1",
      has_more: true,
      types_included: ["exercise"],
      warnings: ["muscle.unknown:foo"],
    });
    const parsed = DiscoverResponseSchema.safeParse(res.data);
    expect(parsed.success).toBe(true);
    expect(res.data.warnings).toEqual(["muscle.unknown:foo"]);
  });
});

describe("paginatedMocks — mockAxiosResponse (single resource)", () => {
  it("wraps a typed payload in an AxiosResponse<T>", () => {
    const payload = { id: 1, name: "x" };
    const res = mockAxiosResponse(payload);
    expect(res.data).toBe(payload);
    expect(res.status).toBe(200);
    expect(res.statusText).toBe("OK");
  });
});
