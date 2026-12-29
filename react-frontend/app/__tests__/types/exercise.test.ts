import { describe, it, expect } from "vitest";
import { isDeletedExerciseStub, type Exercise } from "@/lib/types/exercise";

/**
 * Tests for the `isDeletedExerciseStub` helper introduced in Audit 22 to
 * close Audit 13 #20 (soft-deleted exercise rendering). The helper recognises
 * the shape the Laravel backend ships when an `ExerciseResource` is
 * constructed from a null Eloquent relationship (every field falls through
 * to `null` via PHP's magic `__get`).
 */
describe("isDeletedExerciseStub", () => {
  const validExercise: Exercise = {
    id: 1,
    name: "Bench Press",
    slug: "bench-press",
    description: null,
    creator: { id: 1, username: "tester" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    muscles: [],
    stars_count: 0,
    is_starred: false,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  };

  it("returns false for a fully-populated exercise", () => {
    expect(isDeletedExerciseStub(validExercise)).toBe(false);
  });

  it("returns true for null", () => {
    expect(isDeletedExerciseStub(null)).toBe(true);
  });

  it("returns true for undefined", () => {
    expect(isDeletedExerciseStub(undefined)).toBe(true);
  });

  it("returns true when `id` is null (PHP null->id fallthrough)", () => {
    const stub = { ...validExercise, id: null as unknown as number };
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });

  it("returns true when `name` is null", () => {
    const stub = { ...validExercise, name: null as unknown as string };
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });

  it("returns true when `name` is an empty string", () => {
    const stub = { ...validExercise, name: "" };
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });

  it("returns true when `id` is a string instead of a number (broken wire)", () => {
    const stub = { ...validExercise, id: "1" as unknown as number };
    expect(isDeletedExerciseStub(stub)).toBe(true);
  });
});
