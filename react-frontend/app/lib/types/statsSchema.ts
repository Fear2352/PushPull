import { z } from "zod";

// ── Per-exercise stats (`GET /users/{u}/exercises/{slug}/stats`) ───────

export const VolumeOverTimeEntrySchema = z.object({
  date: z.string(),
  total_volume: z.number(),
  total_sets: z.number(),
});

export const Estimated1rmProgressionEntrySchema = z.object({
  date: z.string(),
  estimated_1rm: z.number(),
});

export const HeaviestWeightRecordSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  date: z.string(),
});

export const MostRepsRecordSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  date: z.string(),
});

export const HighestVolumeSetRecordSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  volume: z.number(),
  date: z.string(),
});

export const BestEstimated1rmRecordSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  estimated_1rm: z.number(),
  date: z.string(),
});

export const PersonalRecordsSchema = z.object({
  heaviest_weight: HeaviestWeightRecordSchema.nullable(),
  most_reps: MostRepsRecordSchema.nullable(),
  highest_volume_set: HighestVolumeSetRecordSchema.nullable(),
  best_estimated_1rm: BestEstimated1rmRecordSchema.nullable(),
});

export const RecentSetSchema = z.object({
  date: z.string(),
  set_index: z.number(),
  reps: z.number(),
  weight: z.number(),
  rir: z.number().nullable(),
});

export const ExerciseStatsSchema = z.object({
  volume_over_time: z.array(VolumeOverTimeEntrySchema),
  estimated_1rm_progression: z.array(Estimated1rmProgressionEntrySchema),
  personal_records: PersonalRecordsSchema,
  recent_sets: z.array(RecentSetSchema),
});

export const ExerciseStatsResponseSchema = z.object({
  data: ExerciseStatsSchema,
});

// ── Exercise summaries (`GET /stats/exercises`) ────────────────────────

export const ExerciseSummaryMuscleSchema = z.object({
  muscle_id: z.number(),
  muscle_name: z.string(),
  category_id: z.number(),
  category_name: z.string(),
  // Feature 04 — muscle hierarchy: optional in response today because not
  // every caller has been updated yet. Required by the stats table.
  muscle_group_id: z.number().optional(),
  muscle_group_name: z.string().optional(),
});

export const ExerciseSummaryExerciseSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  creator: z.object({ username: z.string() }),
  deleted_at: z.string().nullable(),
  muscles: z.array(ExerciseSummaryMuscleSchema),
});

export const ExerciseSummaryBestSetSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  date: z.string(),
});

export const ExerciseSummaryTrueOneRmSchema = z.object({
  weight: z.number(),
  reps: z.literal(1),
  date: z.string(),
});

export const ExerciseSummaryEstimatedOneRmSchema = z.object({
  weight: z.number(),
  reps: z.number(),
  estimated_1rm: z.number(),
  date: z.string(),
});

export const ExerciseSummarySchema = z.object({
  exercise: ExerciseSummaryExerciseSchema,
  total_volume: z.number(),
  total_sets: z.number(),
  last_logged_at: z.string(),
  best_set: ExerciseSummaryBestSetSchema,
  true_1rm: ExerciseSummaryTrueOneRmSchema.nullable(),
  estimated_1rm: ExerciseSummaryEstimatedOneRmSchema,
});

export const ExerciseSummariesResponseSchema = z.object({
  data: z.array(ExerciseSummarySchema),
});

// ── Muscle volume (`GET /stats/muscle-volume`) ─────────────────────────
// Feature 04 — muscle hierarchy: the response now surfaces two parallel
// arrays — `muscle_volumes` (atomic) and `group_volumes` (parent tier).
// The heatmap consumes `group_volumes` (one SVG region per group), the
// atomic table consumes `muscle_volumes` with group chip badges.

export const MuscleVolumeEntrySchema = z.object({
  muscle_id: z.number(),
  muscle_name: z.string(),
  muscle_display_name: z.string(),
  muscle_group_id: z.number(),
  muscle_group_name: z.string(),
  muscle_group_display_name: z.string(),
  svg_region_id: z.string().nullable(),
  weighted_volume: z.number(),
  raw_volume: z.number(),
});

export const MuscleGroupVolumeEntrySchema = z.object({
  muscle_group_id: z.number(),
  muscle_group_name: z.string(),
  muscle_group_display_name: z.string(),
  svg_region_id: z.string().nullable(),
  weighted_volume: z.number(),
  raw_volume: z.number(),
});

export const MuscleVolumeResponseSchema = z.object({
  data: z.object({
    muscle_volumes: z.array(MuscleVolumeEntrySchema),
    group_volumes: z.array(MuscleGroupVolumeEntrySchema),
  }),
});
