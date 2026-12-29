import { z } from "zod";
import { LooseExerciseSchema } from "./exerciseSchema";
import { PaginatedResponseSchema } from "./sharedSchema";

// ── Bundle exercise snapshot ────────────────────────────────────────────
//
// Wire shape per `ExerciseBundleExerciseResource`: `{uuid, exercise}`.
// The exercise embed uses the LOOSE variant because soft-deleted
// exercises inside a snapshot come through as the all-null stub.
export const BundleExerciseSnapshotSchema = z.object({
  uuid: z.string(),
  exercise: LooseExerciseSchema,
});
export type BundleExerciseSnapshot = z.infer<
  typeof BundleExerciseSnapshotSchema
>;

// ── Bundle commit ───────────────────────────────────────────────────────
//
// Wire shape per `ExerciseBundleCommitResource`. `exercises` is
// `$this->when(relationLoaded('exercises'), ...)` but every
// commit-facing endpoint eager-loads it — required here per the
// workout canary's reasoning.
export const ExerciseBundleCommitSchema = z.object({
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
  exercises: z.array(BundleExerciseSnapshotSchema),
  created_at: z.string(),
});
export type ExerciseBundleCommit = z.infer<typeof ExerciseBundleCommitSchema>;

// ── Bundle ──────────────────────────────────────────────────────────────
//
// Wire shape per `ExerciseBundleResource`. Mirrors `WorkoutResource`
// structure — same auth/fork gating.
export const ExerciseBundleSchema = z.object({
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
  latest_commit: ExerciseBundleCommitSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ExerciseBundle = z.infer<typeof ExerciseBundleSchema>;

// ── Commit list item ────────────────────────────────────────────────────
//
// The commit-list endpoint
// (`GET /users/:u/exercise-bundles/:slug/commits`) does not eager-load
// `exercises`, so the resource omits the field via
// `$this->when(relationLoaded('exercises'), ...)`. The list schema drops
// `exercises` to match. Show responses continue to use the full
// `ExerciseBundleCommitSchema` which requires `exercises`.
export const ExerciseBundleCommitListItemSchema =
  ExerciseBundleCommitSchema.omit({ exercises: true });
export type ExerciseBundleCommitListItem = z.infer<
  typeof ExerciseBundleCommitListItemSchema
>;

// ── Response envelopes ──────────────────────────────────────────────────

export const ExerciseBundleShowResponseSchema = z.object({
  data: ExerciseBundleSchema,
});
export const ExerciseBundleCommitShowResponseSchema = z.object({
  data: ExerciseBundleCommitSchema,
});
export const ExerciseBundlesListResponseSchema = PaginatedResponseSchema(
  ExerciseBundleSchema
);
export const ExerciseBundleCommitsListResponseSchema = PaginatedResponseSchema(
  ExerciseBundleCommitListItemSchema
);
