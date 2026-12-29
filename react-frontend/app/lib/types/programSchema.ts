import { z } from "zod";
import { PaginatedResponseSchema } from "./sharedSchema";

// ── Modifier JSON ───────────────────────────────────────────────────────
//
// Delta-based workout modifier attached to a program day item. Fields
// match the backend enum in `StoreProgramRequest` / `StoreProgramCommitRequest`.
export const WorkoutModifierFieldSchema = z.enum([
  "sets",
  "rest_after_round_seconds",
  "target_rep_range_min",
  "target_rep_range_max",
]);
export type WorkoutModifierField = z.infer<typeof WorkoutModifierFieldSchema>;

export const WorkoutModifierSchema = z.object({
  target_uuid: z.string(),
  target_type: z.enum(["block", "exercise"]),
  field: WorkoutModifierFieldSchema,
  delta: z.number(),
});
export type WorkoutModifier = z.infer<typeof WorkoutModifierSchema>;

export const WorkoutModifierPayloadSchema = z.object({
  modifiers: z.array(WorkoutModifierSchema),
});
export type WorkoutModifierPayload = z.infer<
  typeof WorkoutModifierPayloadSchema
>;

// ── ProgramDayItem ──────────────────────────────────────────────────────
//
// `workout_commit` embed is heavily `$this->when(relationLoaded(...))`
// gated — every sub-field may or may not be present depending on which
// endpoint produced the item.
export const ProgramDayItemWorkoutCommitSchema = z.object({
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
export type ProgramDayItemWorkoutCommit = z.infer<
  typeof ProgramDayItemWorkoutCommitSchema
>;

export const ProgramDayItemSchema = z.object({
  uuid: z.string(),
  workout_commit_id: z.number(),
  workout_modifier_json: WorkoutModifierPayloadSchema.nullable(),
  workout_commit: ProgramDayItemWorkoutCommitSchema.nullable().optional(),
});
export type ProgramDayItem = z.infer<typeof ProgramDayItemSchema>;

// ── ProgramDay ──────────────────────────────────────────────────────────
//
// `items` is `when(relationLoaded)` but always eager-loaded on the
// commit-facing endpoints.
export const ProgramDaySchema = z.object({
  uuid: z.string(),
  day_index: z.number(),
  is_rest_day: z.boolean(),
  items: z.array(ProgramDayItemSchema),
});
export type ProgramDay = z.infer<typeof ProgramDaySchema>;

// ── ProgramCommit ───────────────────────────────────────────────────────
//
// `days_count` (Phase 68 / MT-186) is the total number of `ProgramDay`
// rows the commit owns, regardless of whether the `days` array itself
// was eager-loaded. Always present on every `ProgramCommitResource`
// payload — the resource's fallback chain (`withCount('days')` →
// `relation->count()` → direct query) ensures it. Used by
// `ActivateProgramDialog` + `EditActiveProgramDialog` to compute the
// program's natural end date and warn users when their picked
// `end_date` exceeds it.
export const ProgramCommitSchema = z.object({
  id: z.number(),
  name: z.string(),
  message: z.string(),
  hash: z.string(),
  parent_commit_id: z.number().nullable(),
  merge_parent_commit_id: z.number().nullable(),
  creator: z.object({
    id: z.number(),
    username: z.string(),
  }),
  days_count: z.number(),
  days: z.array(ProgramDaySchema),
  created_at: z.string(),
});
export type ProgramCommit = z.infer<typeof ProgramCommitSchema>;

// ── Program ─────────────────────────────────────────────────────────────
export const ProgramSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  creator: z.object({
    id: z.number(),
    username: z.string(),
  }),
  visibility_type_id: z.number(),
  visibility: z.string(),
  is_forked: z.boolean(),
  forked_origin_id: z.number().nullable(),
  forked_origin: z
    .object({
      slug: z.string(),
      name: z.string(),
      creator: z.object({ username: z.string() }),
    })
    .optional(),
  is_library: z.boolean(),
  stars_count: z.number(),
  is_starred: z.boolean().optional(),
  forks_count: z.number().optional(),
  latest_commit: ProgramCommitSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Program = z.infer<typeof ProgramSchema>;

// ── Commit list item ────────────────────────────────────────────────────
//
// The commit-list endpoint (`GET /users/:u/programs/:slug/commits`) does
// not eager-load `days`, so the resource omits the field via
// `$this->when(relationLoaded('days'), ...)`. The list schema drops
// `days` to match. Show responses continue to use the full
// `ProgramCommitSchema` which requires `days`.
export const ProgramCommitListItemSchema = ProgramCommitSchema.omit({
  days: true,
});
export type ProgramCommitListItem = z.infer<typeof ProgramCommitListItemSchema>;

// ── Response envelopes ──────────────────────────────────────────────────

export const ProgramShowResponseSchema = z.object({ data: ProgramSchema });
export const ProgramCommitShowResponseSchema = z.object({
  data: ProgramCommitSchema,
});
export const ProgramsListResponseSchema = PaginatedResponseSchema(ProgramSchema);
export const ProgramCommitsListResponseSchema = PaginatedResponseSchema(
  ProgramCommitListItemSchema
);
