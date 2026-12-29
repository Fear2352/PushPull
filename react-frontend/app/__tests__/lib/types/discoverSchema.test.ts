import { describe, it, expect } from "vitest";
import { z } from "zod";
import { DiscoverResponseSchema } from "@/lib/types/discoverSchema";
import discoverDefaultFixture from "@/test/fixtures/discover/default.json";
import discoverSearchFixture from "@/test/fixtures/discover/search.json";
import discoverEmptyFixture from "@/test/fixtures/discover/empty.json";

/**
 * Reaudit Testing Infra Phase 2.3 (RT-14) — fixture-parse canary for
 * `/discover`. Pins the bespoke envelope
 * `{data, next_cursor, has_more, types_included, warnings}` — a
 * deliberate departure from the Laravel resource-collection shape that
 * carries structured warnings + a post-validation types_included set.
 *
 * Companion backend pins:
 *   - `tests/Feature/ApiEnvelopeContractTest::test_discover_bespoke_envelope_*`
 *   - `tests/Feature/DiscoverTest::test_discover_response_has_expected_top_level_shape`
 */
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2),
    );
  }
  return result.data;
}

describe("discoverSchema — captured fixture canaries", () => {
  it("parses the default (unfiltered) /discover response", () => {
    const parsed = parse(
      DiscoverResponseSchema,
      discoverDefaultFixture,
      "/discover?limit=20",
    );
    expect(Array.isArray(parsed.data)).toBe(true);
    expect(Array.isArray(parsed.types_included)).toBe(true);
    expect(Array.isArray(parsed.warnings)).toBe(true);
    expect(typeof parsed.has_more).toBe("boolean");
  });

  it("parses a search-filtered /discover response", () => {
    const parsed = parse(
      DiscoverResponseSchema,
      discoverSearchFixture,
      "/discover?limit=20&search=bench",
    );
    // Every returned item is a valid discriminated-union entry.
    for (const row of parsed.data) {
      expect(["exercise", "bundle", "workout", "program"]).toContain(row.type);
      expect(row.data).toBeDefined();
    }
  });

  it("parses the empty-result /discover response (zero matches)", () => {
    const parsed = parse(
      DiscoverResponseSchema,
      discoverEmptyFixture,
      "/discover?limit=20&search=zzz_no_match_zzz",
    );
    expect(parsed.data).toEqual([]);
    expect(parsed.has_more).toBe(false);
    expect(parsed.next_cursor).toBe(null);
    // warnings + types_included are still arrays (possibly empty) even
    // for a zero-match query — the envelope never omits them.
    expect(Array.isArray(parsed.warnings)).toBe(true);
    expect(Array.isArray(parsed.types_included)).toBe(true);
  });

  it("rejects a payload missing `warnings`", () => {
    const bad = {
      data: [],
      next_cursor: null,
      has_more: false,
      types_included: [],
    };
    const result = DiscoverResponseSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });
});
