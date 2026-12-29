import { describe, it, expect } from "vitest";
import { z } from "zod";
import { FeedResponseSchema } from "@/lib/types/feedSchema";
import feedEmptyFixture from "@/test/fixtures/feed/empty.json";
import feedPopulatedFixture from "@/test/fixtures/feed/populated.json";

/**
 * Reaudit Testing Infra Phase 2.2 (RT-14) — fixture-parse canary for
 * `/feed`. Before Phase 2.2 the endpoint had NO envelope pin on either
 * side and the backend was emitting `{data, meta: {next_cursor, ...}}`
 * while the frontend hook read `.has_more`/`.next_cursor` at root —
 * latent drift that would have silently broken infinite scroll under
 * load. Phase 2.2 reworked the backend envelope to
 * `{data, next_cursor, has_more}` and pinned both sides.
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

describe("feedSchema — captured fixture canaries", () => {
  it("FeedResponseSchema parses the empty /feed envelope", () => {
    const parsed = parse(FeedResponseSchema, feedEmptyFixture, "/feed (empty)");
    expect(parsed.data).toEqual([]);
    expect(parsed.next_cursor).toBe(null);
    expect(parsed.has_more).toBe(false);
  });

  it("FeedResponseSchema parses the populated /feed envelope", () => {
    const parsed = parse(
      FeedResponseSchema,
      feedPopulatedFixture,
      "/feed (populated)",
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.has_more).toBe("boolean");
    // next_cursor is nullable string.
    expect(
      parsed.next_cursor === null || typeof parsed.next_cursor === "string",
    ).toBe(true);
    // Discriminated-union item shape: every entry has `type`,
    // `created_at`, and an `item` object.
    for (const row of parsed.data) {
      expect(["exercise", "exercise_bundle", "workout", "program"]).toContain(row.type);
      expect(typeof row.created_at).toBe("string");
      expect(row.item).toBeDefined();
    }
  });

  it("rejects the legacy `meta.next_cursor` wrapper (regression guard)", () => {
    const legacy = {
      data: [],
      meta: { next_cursor: null, prev_cursor: null },
    };
    const result = FeedResponseSchema.safeParse(legacy);
    expect(result.success).toBe(false);
  });
});
