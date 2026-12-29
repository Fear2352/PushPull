import { z } from "zod";

// ── Program-commit embed (ships on every response) ─────────────────────
export const ActiveProgramCommitEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  hash: z.string(),
  program_id: z.number(),
  program_name: z.string().optional(),
  program_slug: z.string().optional(),
  program_creator: z
    .object({
      id: z.number(),
      username: z.string(),
    })
    .optional(),
});
export type ActiveProgramCommitEmbed = z.infer<
  typeof ActiveProgramCommitEmbedSchema
>;

// ── UserActiveProgram ───────────────────────────────────────────────────
// Position fields (`current_day_index`, `total_days`, `is_complete`) are
// always attached via `enrichWithPosition`.
export const UserActiveProgramSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  program_commit_id: z.number(),
  start_date: z.string(),
  end_date: z.string().nullable(),
  repeat_forever: z.boolean(),
  current_day_index: z.number().nullable(),
  total_days: z.number(),
  is_complete: z.boolean(),
  program_commit: ActiveProgramCommitEmbedSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type UserActiveProgram = z.infer<typeof UserActiveProgramSchema>;

// ── Today response ──────────────────────────────────────────────────────
// Discriminated union per `ActiveProgramController::today`.

export const TodayWorkoutExerciseMuscleEmbedSchema = z.object({
  muscle_id: z.number(),
  muscle_name: z.string().nullable(),
  muscle_display_name: z.string().nullable().optional(),
  muscle_group_id: z.number().nullable().optional(),
  muscle_group_name: z.string().nullable().optional(),
  muscle_group_display_name: z.string().nullable().optional(),
  category_id: z.number(),
  category_name: z.string().nullable(),
});

export const TodayWorkoutExerciseEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  creator: z
    .object({
      id: z.number(),
      username: z.string(),
    })
    .nullable(),
  muscles: z.array(TodayWorkoutExerciseMuscleEmbedSchema),
});

export const TodayWorkoutBlockExerciseSchema = z.object({
  uuid: z.string(),
  order_index: z.number(),
  target_rep_range_min: z.number(),
  target_rep_range_max: z.number(),
  exercise: TodayWorkoutExerciseEmbedSchema.nullable(),
});
export type TodayWorkoutBlockExercise = z.infer<
  typeof TodayWorkoutBlockExerciseSchema
>;

// Recursive block: mirrors WorkoutBlock pattern.
export interface TodayWorkoutBlock {
  uuid: string;
  block_type_id: number;
  block_type: string | null;
  order_index: number;
  sets: number;
  rest_after_round_seconds: number;
  exercises?: TodayWorkoutBlockExercise[];
  children?: TodayWorkoutBlock[];
}
export const TodayWorkoutBlockSchema: z.ZodType<TodayWorkoutBlock> = z.lazy(
  () =>
    z.object({
      uuid: z.string(),
      block_type_id: z.number(),
      block_type: z.string().nullable(),
      order_index: z.number(),
      sets: z.number(),
      rest_after_round_seconds: z.number(),
      exercises: z.array(TodayWorkoutBlockExerciseSchema).optional(),
      children: z.array(TodayWorkoutBlockSchema).optional(),
    })
);

export const TodayWorkoutCommitEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  hash: z.string().nullable().optional(),
  workout_id: z.number(),
  workout_name: z.string().nullable(),
  workout_slug: z.string().nullable().optional(),
  workout_creator: z
    .object({ id: z.number(), username: z.string() })
    .nullable()
    .optional(),
  blocks: z.array(TodayWorkoutBlockSchema),
});
export type TodayWorkoutCommitEmbed = z.infer<
  typeof TodayWorkoutCommitEmbedSchema
>;

export const TodayWorkoutItemSchema = z.object({
  uuid: z.string(),
  workout_commit_id: z.number(),
  workout_modifier_json: z.unknown(),
  workout_commit: TodayWorkoutCommitEmbedSchema.nullable(),
});
export type TodayWorkoutItem = z.infer<typeof TodayWorkoutItemSchema>;

export const TodayWorkoutResponseSchema = z.union([
  z.object({
    date: z.string(),
    day_index: z.null(),
    day: z.null(),
    message: z.string(),
  }),
  z.object({
    date: z.string(),
    day_index: z.number(),
    is_rest_day: z.boolean(),
    items: z.array(TodayWorkoutItemSchema),
  }),
]);
export type TodayWorkoutResponse = z.infer<typeof TodayWorkoutResponseSchema>;

// ── Schedule response ──────────────────────────────────────────────────
export const ScheduleWorkoutCommitEmbedSchema = z.object({
  id: z.number(),
  name: z.string(),
  workout_id: z.number().optional(),
  workout_name: z.string().nullable().optional(),
  workout_slug: z.string().nullable().optional(),
  workout_creator: z
    .object({ id: z.number(), username: z.string() })
    .nullable()
    .optional(),
  hash: z.string().nullable().optional(),
});

export const ScheduleDayItemSchema = z.object({
  uuid: z.string(),
  workout_commit_id: z.number(),
  workout_modifier_json: z.unknown(),
  workout_commit: ScheduleWorkoutCommitEmbedSchema.nullable().optional(),
});
export type ScheduleDayItem = z.infer<typeof ScheduleDayItemSchema>;

export const ScheduleDayEntrySchema = z.object({
  date: z.string(),
  day_index: z.number().nullable(),
  is_rest_day: z.boolean().nullable(),
  active_program_id: z.number().optional(),
  program_name: z.string().nullable().optional(),
  items: z.array(ScheduleDayItemSchema).optional(),
});
export type ScheduleDayEntry = z.infer<typeof ScheduleDayEntrySchema>;

export const ScheduleResponseSchema = z.object({
  data: z.array(ScheduleDayEntrySchema),
});
export type ScheduleResponse = z.infer<typeof ScheduleResponseSchema>;

// ── Response envelopes ──────────────────────────────────────────────────

export const UserActiveProgramShowResponseSchema = z.object({
  data: UserActiveProgramSchema,
});
export const UserActiveProgramsListResponseSchema = z.object({
  data: z.array(UserActiveProgramSchema),
});
