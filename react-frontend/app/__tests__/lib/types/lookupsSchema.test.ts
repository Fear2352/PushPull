import { describe, it, expect } from "vitest";
import {
  MusclesResponseSchema,
  MuscleGroupsResponseSchema,
  CategoriesResponseSchema,
  BlockTypesResponseSchema,
  VisibilityTypesResponseSchema,
} from "@/lib/types/lookupsSchema";
import musclesFixture from "@/test/fixtures/lookups/muscles.json";
import muscleGroupsFixture from "@/test/fixtures/lookups/muscle-groups.json";
import categoriesFixture from "@/test/fixtures/lookups/categories.json";
import blockTypesFixture from "@/test/fixtures/lookups/block-types.json";
import visibilityTypesFixture from "@/test/fixtures/lookups/visibility-types.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the lookup endpoints.
 * Any drift between `*Resource::toArray` on the backend and the zod
 * schemas here now fails a vitest run instead of surfacing as
 * `ApiShapeError` in the browser.
 */
function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown } } }, data: unknown, label: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2)
    );
  }
  return result.data;
}

describe("lookupsSchema — captured fixture canaries", () => {
  it("MusclesResponseSchema parses /muscles", () => {
    const parsed = parse(MusclesResponseSchema, musclesFixture, "/muscles");
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.data[0].muscle_group_id).toBe("number");
  });

  it("MuscleGroupsResponseSchema parses /muscle-groups", () => {
    const parsed = parse(
      MuscleGroupsResponseSchema,
      muscleGroupsFixture,
      "/muscle-groups"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.data[0].sort_order).toBe("number");
  });

  it("CategoriesResponseSchema parses /categories", () => {
    const parsed = parse(
      CategoriesResponseSchema,
      categoriesFixture,
      "/categories"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });

  it("BlockTypesResponseSchema parses /block-types", () => {
    const parsed = parse(
      BlockTypesResponseSchema,
      blockTypesFixture,
      "/block-types"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.data[0].is_default).toBe("boolean");
  });

  it("VisibilityTypesResponseSchema parses /visibility-types", () => {
    const parsed = parse(
      VisibilityTypesResponseSchema,
      visibilityTypesFixture,
      "/visibility-types"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });
});
