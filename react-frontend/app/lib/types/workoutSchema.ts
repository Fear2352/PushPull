import { z } from "zod";
import { LooseExerciseSchema } from "./exerciseSchema";
import { PaginatedResponseSchema } from "./sharedSchema";

// ── Block exercise ──────────────────────────────────────────────────────
//
// Wire shape per `WorkoutBlockExerciseResource`. No `id` is returned —
// the existing TS type claimed `id: number` but the resource never
// surfaces it. Drop 1 of 2 H2-style latents caught by Phase 8.2.
export const WorkoutBlockExerciseSchema = z.object({
  uuid: z.string(),
  order_index: z.number(),
  target_rep_range_min: z.number(),
  target_rep_range_max: z.number(),
  // Gated on `relationLoaded('exercise')` in the resource, but every
  // workout-commit endpoint the frontend hits eager-loads it via
  // `WorkoutCommitService::commitEagerLoads()`. Required here so
  // consumers don't have to thread undefined through the whole block
  // tree. If a new endpoint ever returns a lean commit, the zod parse
  // will surface the drift loudly. Uses the **loose** variant because
  // nested snapshots can contain the all-null deleted-exercise stub
  // (handled by `isDeletedExerciseStub`).
  exercise: LooseExerciseSchema,
});

export type WorkoutBlockExercise = z.infer<typeof WorkoutBlockExerciseSchema>;

// ── Workout block (recursive) ───────────────────────────────────────────
//
// `children` nests `WorkoutBlock[]`. Recursive types in zod require an
// explicit `z.ZodType<T>` annotation with a hand-written type. Dropped
// `id` here too — the resource never returns it.
export interface WorkoutBlock {
  uuid: string;
  block_type_id: number;
  /**
   * Block type NAME (e.g. `"straight_set"`).
   *
   * H2 root cause: the old TS type declared this as
   * `{ id: number; name: string }` but the wire sends a plain string.
   * The mismatch crashed the Content tab and the commit-retry path.
   *
   * Gated on `relationLoaded('blockType')` in the resource but always
   * eager-loaded by `WorkoutCommitService::commitEagerLoads()`, so
   * required here.
   */
  block_type: string;
  order_index: number;
  sets: number;
  rest_after_round_seconds: number;
  /**
   * Gated on `relationLoaded('exercises')` in the resource but always
   * eager-loaded by `WorkoutCommitService::commitEagerLoads()`. Empty
   * array when a block has only nested children, never absent.
   */
  exercises: WorkoutBlockExercise[];
  /**
   * Gated on `relationLoaded('childBlocks')` but always eager-loaded.
   * Empty array for leaf blocks.
   */
  children: WorkoutBlock[];
}

export const WorkoutBlockSchema: z.ZodType<WorkoutBlock> = z.lazy(() =>
  z.object({
    uuid: z.string(),
    block_type_id: z.number(),
    block_type: z.string(),
    order_index: z.number(),
    sets: z.number(),
    rest_after_round_seconds: z.number(),
    exercises: z.array(WorkoutBlockExerciseSchema),
    children: z.array(WorkoutBlockSchema),
  })
);

// ── Workout commit ──────────────────────────────────────────────────────
//
// Wire shape per `WorkoutCommitResource`. `blocks` is `$this->when(
// relationLoaded('blocks'), ...)` → optional.
//
// MT-190 (Phase 71): `workout_name`, `workout_slug`, `workout_creator` are
// gated on `relationLoaded('workout')` in the resource — present on
// `show` (the controller attaches the route-bound $workout via
// setRelation) and absent from list rows (which intentionally don't
// load the workout — it's redundant when every row belongs to one).
export const WorkoutCommitSchema = z.object({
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
  // Gated on `relationLoaded('blocks')` in the resource but always
  // eager-loaded by every frontend-facing commit endpoint.
  blocks: z.array(WorkoutBlockSchema),
  // MT-190 parent-workout context — present on show, absent on list.
  workout_name: z.string().nullable().optional(),
  workout_slug: z.string().nullable().optional(),
  workout_creator: z
    .object({ id: z.number(), username: z.string() })
    .nullable()
    .optional(),
  created_at: z.string(),
});

export type WorkoutCommit = z.infer<typeof WorkoutCommitSchema>;

// ── Workout ─────────────────────────────────────────────────────────────
//
// Wire shape per `WorkoutResource`. Every `$this->when(...)` field is
// `.optional()`; unconditional fields are present. `latest_commit` is
// nullable because the resource returns `null` when there's no tip
// commit (though the Option 3 rule means this effectively never fires).
export const WorkoutSchema = z.object({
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
  // Gated on `$request->user() !== null` — absent for unauthenticated
  // index/show requests.
  is_starred: z.boolean().optional(),
  // Only populated by discover `withCount('forks')`; normal responses
  // omit it.
  forks_count: z.number().optional(),
  latest_commit: WorkoutCommitSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Workout = z.infer<typeof WorkoutSchema>;

// ── Commit list item ────────────────────────────────────────────────────
//
// The commit-list endpoint (`GET /users/:u/workouts/:slug/commits`) does
// not eager-load `blocks`, so the resource omits the field via
// `$this->when(relationLoaded('blocks'), ...)`. The list schema drops
// `blocks` to match. Show responses continue to use the full
// `WorkoutCommitSchema` which requires `blocks`.
export const WorkoutCommitListItemSchema = WorkoutCommitSchema.omit({
  blocks: true,
});
export type WorkoutCommitListItem = z.infer<typeof WorkoutCommitListItemSchema>;

// ── Response envelopes ──────────────────────────────────────────────────

export const WorkoutShowResponseSchema = z.object({ data: WorkoutSchema });
export const WorkoutCommitShowResponseSchema = z.object({
  data: WorkoutCommitSchema,
});

export const WorkoutsListResponseSchema =
  PaginatedResponseSchema(WorkoutSchema);
export const WorkoutCommitsListResponseSchema =
  PaginatedResponseSchema(WorkoutCommitListItemSchema);
