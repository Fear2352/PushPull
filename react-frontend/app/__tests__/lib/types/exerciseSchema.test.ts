import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  ExerciseShowResponseSchema,
  ExercisesListResponseSchema,
} from "@/lib/types/exerciseSchema";
import exerciseShowFixture from "@/test/fixtures/exercises/show.public.json";
import exercisesOwnFixture from "@/test/fixtures/exercises/index.own.json";
import exercisesUserPublicFixture from "@/test/fixtures/exercises/index.user-public.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the exercise endpoints.
 * Both the authed own-exercises list (`/exercises`) and the
 * public-profile exercises list (`/users/:u/exercises`) share the same
 * `ExercisesListResponseSchema`, so this file pins the envelope for
 * both code paths.
 */
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2)
    );
  }
  return result.data;
}

describe("exerciseSchema — captured fixture canaries", () => {
  it("ExerciseShowResponseSchema parses /users/:u/exercises/:slug", () => {
    const parsed = parse(
      ExerciseShowResponseSchema,
      exerciseShowFixture,
      "/users/fixture_alice/exercises/bench-press"
    );
    expect(parsed.data.slug).toBeDefined();
    expect(typeof parsed.data.is_library).toBe("boolean");
  });

  it("ExercisesListResponseSchema parses authed /exercises", () => {
    const parsed = parse(
      ExercisesListResponseSchema,
      exercisesOwnFixture,
      "/exercises (own)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
    expect(typeof parsed.per_page).toBe("number");
    expect(typeof parsed.total).toBe("number");
    // Transform strips `meta` from the output.
    expect((parsed as unknown as { meta?: unknown }).meta).toBeUndefined();
  });

  it("ExercisesListResponseSchema parses public /users/:u/exercises", () => {
    const parsed = parse(
      ExercisesListResponseSchema,
      exercisesUserPublicFixture,
      "/users/fixture_alice/exercises (public)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.total).toBe("number");
  });
});
