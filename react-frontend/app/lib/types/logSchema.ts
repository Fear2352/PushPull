import { z } from "zod";
import { PaginatedResponseSchema } from "./sharedSchema";

// ── Exercise embed shapes used inside logs ─────────────────────────────
// Logging ships a MINI exercise shape (id, name, creator, muscles) —
// NOT a full ExerciseResource. Keep local to logSchema.

export const WorkoutExerciseLogMuscleSchema = z.object({
  muscle_id: z.number(),
  muscle_name: z.string().nullable(),
  // Feature 04 — muscle hierarchy: optional so historical fixture data
  // without the muscle hierarchy still parses.
  muscle_display_name: z.string().nullable().optional(),
  muscle_group_id: z.number().nullable().optional(),
  muscle_group_name: z.string().nullable().optional(),
  muscle_group_display_name: z.string().nullable().optional(),
  category_id: z.number(),
  category_name: z.string().nullable(),
});

export const WorkoutExerciseLogExerciseEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  creator: z
    .object({
      id: z.number(),
      username: z.string(),
    })
    .optional(),
  muscles: z.array(WorkoutExerciseLogMuscleSchema).optional(),
});
export type WorkoutExerciseLogExerciseEmbed = z.infer<
  typeof WorkoutExerciseLogExerciseEmbedSchema
>;

// ── WorkoutExerciseLog ─────────────────────────────────────────────────
export const WorkoutExerciseLogSchema = z.object({
  id: z.number(),
  workout_log_id: z.number(),
  workout_block_exercise_uuid: z.string().nullable(),
  exercise_id: z.number(),
  order_index: z.number(),
  set_index: z.number(),
  reps: z.number(),
  // Laravel `decimal:2` serializes as a string in some PDO configs. Use
  // coerce so both `"100.00"` and `100` parse successfully.
  weight: z.coerce.number(),
  rir: z.number().nullable(),
  exercise: WorkoutExerciseLogExerciseEmbedSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type WorkoutExerciseLog = z.infer<typeof WorkoutExerciseLogSchema>;

// ── WorkoutLog ──────────────────────────────────────────────────────────
export const WorkoutLogCommitEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  workout_id: z.number(),
  workout_name: z.string().optional(),
  workout_slug: z.string().optional(),
  workout_creator: z
    .object({
      id: z.number(),
      username: z.string(),
    })
    .optional(),
});
export type WorkoutLogCommitEmbed = z.infer<typeof WorkoutLogCommitEmbedSchema>;

export const WorkoutLogSchema = z.object({
  id: z.number(),
  // Per-user URL-facing identifier (log_user_index.md Phase A). The
  // global `id` stays the FK target + primary key; URLs use this index.
  user_log_index: z.number(),
  user_id: z.number(),
  workout_commit_id: z.number().nullable(),
  user_active_program_id: z.number().nullable(),
  performed_at: z.string(),
  notes: z.string().nullable(),
  rpe: z.number().nullable(),
  workout_commit: WorkoutLogCommitEmbedSchema.nullable().optional(),
  exercise_logs: z.array(WorkoutExerciseLogSchema).optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type WorkoutLog = z.infer<typeof WorkoutLogSchema>;

// ── Calendar ────────────────────────────────────────────────────────────
export const CalendarEntrySchema = z.object({
  date: z.string(),
  count: z.number(),
});
export type CalendarEntry = z.infer<typeof CalendarEntrySchema>;

// ── Response envelopes ──────────────────────────────────────────────────

export const WorkoutLogShowResponseSchema = z.object({ data: WorkoutLogSchema });
export const WorkoutLogsListResponseSchema =
  PaginatedResponseSchema(WorkoutLogSchema);
export const WorkoutExerciseLogShowResponseSchema = z.object({
  data: WorkoutExerciseLogSchema,
});
export const CalendarResponseSchema = z.object({
  data: z.array(CalendarEntrySchema),
});
