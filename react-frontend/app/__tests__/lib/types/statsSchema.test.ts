import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  ExerciseStatsResponseSchema,
  ExerciseSummariesResponseSchema,
  MuscleVolumeResponseSchema,
} from "@/lib/types/statsSchema";
import exerciseStatsFixture from "@/test/fixtures/stats/exercise-stats.json";
import exerciseSummariesFixture from "@/test/fixtures/stats/exercise-summaries.json";
import muscleVolumeFixture from "@/test/fixtures/stats/muscle-volume.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for the stats endpoints.
 * `/stats/muscle-volume` uses the weighted-by-engagement shape
 * (`muscle_volumes` + `group_volumes`) documented in
 * `feedback_muscle_volume_weighting.md`.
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

describe("statsSchema — captured fixture canaries", () => {
  it("ExerciseStatsResponseSchema parses /users/:u/exercises/:slug/stats", () => {
    parse(
      ExerciseStatsResponseSchema,
      exerciseStatsFixture,
      "/users/:u/exercises/:slug/stats"
    );
  });

  it("ExerciseSummariesResponseSchema parses /stats/exercises", () => {
    parse(
      ExerciseSummariesResponseSchema,
      exerciseSummariesFixture,
      "/stats/exercises"
    );
  });

  it("MuscleVolumeResponseSchema parses /stats/muscle-volume", () => {
    const parsed = parse(
      MuscleVolumeResponseSchema,
      muscleVolumeFixture,
      "/stats/muscle-volume"
    );
    // Returns both weighted and raw shapes per
    // feedback_muscle_volume_weighting.md.
    expect(parsed).toBeDefined();
  });
});
