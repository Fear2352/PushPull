import { z } from "zod";
import { PaginatedResponseSchema } from "./sharedSchema";

// ── ExerciseMuscle ──────────────────────────────────────────────────────
//
// Wire shape per `ExerciseMuscleResource`. Always embedded on exercise
// responses.
export const ExerciseMuscleSchema = z.object({
  muscle_id: z.number(),
  muscle_name: z.string(),
  // Feature 04 — muscle hierarchy: display name in "English (latin)" form
  // and group snippet for the chip badge. Optional so pre-migration
  // fixtures still parse; new callers rely on them.
  muscle_display_name: z.string().optional(),
  muscle_group_id: z.number().optional(),
  muscle_group_name: z.string().optional(),
  muscle_group_display_name: z.string().optional(),
  category_id: z.number(),
  category_name: z.string(),
});
export type ExerciseMuscle = z.infer<typeof ExerciseMuscleSchema>;

// ── Exercise ────────────────────────────────────────────────────────────
//
// Wire shape per `ExerciseResource`. `muscles` is always present (not
// gated on relation load — the resource uses the collection directly).
// `forked_origin` is gated on relationLoaded — show routes only.
// `is_starred` is gated on `$request->user()` — unauth index skips it.
// `forks_count` is populated only by the discover `withCount('forks')`
// path.
//
// Phase 8.4 migration drift: the backend uses PHP's null-relation
// fallthrough for soft-deleted exercises inside snapshots. When that
// happens, EVERY field is null at runtime even though the schema says
// non-null. `isDeletedExerciseStub` (in `exercise.ts`) recognises this
// shape. The runtime guard on the endpoint returning the stub would
// fail zod — so the soft-deleted-inside-commit path must NOT round-trip
// through `parseResponse` until the backend returns a proper
// DeletedExerciseStubResource. For now, exercise parsing only runs at
// the call sites where the backend guarantees a live exercise (the
// top-level exercise endpoints); nested snapshot paths stay
// cast-through.
export const ExerciseSchema = z.object({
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
  muscles: z.array(ExerciseMuscleSchema),
  stars_count: z.number(),
  is_starred: z.boolean().optional(),
  forks_count: z.number().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Exercise = z.infer<typeof ExerciseSchema>;

/**
 * Permissive Exercise schema for embeds inside commit snapshots
 * (workout blocks, bundle exercise slots). Accepts both live exercises
 * AND the all-null stub shape the backend emits when
 * `$this->exercise` is null on a soft-deleted reference (see
 * `isDeletedExerciseStub` in `exercise.ts`). Top-level exercise
 * endpoints still use the strict `ExerciseSchema` because a deleted
 * exercise returns 404 before it can ship.
 *
 * Typed as `Exercise` via `z.custom` so downstream consumers keep the
 * same surface — stub handling stays behind the existing helper.
 */
export const LooseExerciseSchema: z.ZodType<Exercise> = z.custom<Exercise>(
  (val) => typeof val === "object" && val !== null
);

// ── Response envelopes ──────────────────────────────────────────────────

export const ExerciseShowResponseSchema = z.object({ data: ExerciseSchema });
export const ExercisesListResponseSchema =
  PaginatedResponseSchema(ExerciseSchema);
