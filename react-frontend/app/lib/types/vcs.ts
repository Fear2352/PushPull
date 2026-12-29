// Version control system types

export interface CommitDiff<T = unknown> {
  added: T[];
  removed: T[];
  modified: T[];
  unchanged: T[];
}

/**
 * Flat block payload returned by `WorkoutCommitController::diff` inside
 * each of `blocks.{added, removed, modified, unchanged}`. Matches the
 * shape emitted by `flattenBlocksRecursive`: every row carries its uuid,
 * parent block uuid, position, and block-level fields.
 *
 * Modified entries carry `{uuid, from, to}` rather than a flat row —
 * see `WorkoutDiffModifiedEntry` below.
 */
export interface WorkoutBlockDiffEntry {
  uuid: string;
  block_type_id: number;
  parent_block_uuid: string | null;
  order_index: number;
  sets: number;
  rest_after_round_seconds: number | null;
}

/**
 * Flat exercise-slot payload returned by the diff endpoint inside
 * `exercises.{added, removed, modified, unchanged}`.
 */
export interface WorkoutBlockExerciseDiffEntry {
  uuid: string;
  exercise_id: number;
  parent_block_uuid: string;
  order_index: number;
  target_rep_range_min: number | null;
  target_rep_range_max: number | null;
}

/**
 * A modified entry in a diff — carries both the pre and post payloads
 * so the UI can render a side-by-side. `from` and `to` are whichever
 * flat payload type matches the diff context (block fields or exercise
 * fields). The uuid is stable across the two sides.
 */
export interface WorkoutDiffModifiedEntry<T> {
  uuid: string;
  from: Omit<T, "uuid">;
  to: Omit<T, "uuid">;
}

/**
 * Top-level response shape for `GET /workouts/{id}/commits/{src}/diff/{tgt}`.
 * IMPORTANT: the backend does NOT wrap this in a `{data: ...}` envelope —
 * the body IS the top-level object. See `WorkoutCommitController::diff`.
 */
export interface WorkoutCommitDiffResponse {
  source_commit_id: number;
  target_commit_id: number;
  blocks: {
    added: WorkoutBlockDiffEntry[];
    removed: WorkoutBlockDiffEntry[];
    modified: WorkoutDiffModifiedEntry<WorkoutBlockDiffEntry>[];
    unchanged: WorkoutBlockDiffEntry[];
  };
  exercises: {
    added: WorkoutBlockExerciseDiffEntry[];
    removed: WorkoutBlockExerciseDiffEntry[];
    modified: WorkoutDiffModifiedEntry<WorkoutBlockExerciseDiffEntry>[];
    unchanged: WorkoutBlockExerciseDiffEntry[];
  };
}

/**
 * A single conflict cell — the three sides of the three-way merge for one
 * UUID. Each side is `null` when the item is absent on that side (added
 * after the base / removed in target / removed in source).
 *
 * `T` is the per-side payload shape. For bundles the backend ships
 * `{ exercise_id: number }` rather than the full `BundleExerciseSnapshot`,
 * so the conflict carries IDs that the frontend resolves to full
 * exercise objects via React Query lookups.
 */
export interface MergeConflict<T = unknown> {
  uuid: string;
  base_version: T | null;
  target_version: T | null;
  source_version: T | null;
}

/**
 * 409 conflict body returned by `POST /{repo}/merge`. NOT wrapped in a
 * `data:` envelope — Laravel exception handlers serialise this directly
 * as the response body.
 *
 * `auto_merged` is the list of items the engine could merge automatically;
 * the user only has to resolve `conflicts`. The frontend submits
 * `auto_merged + user resolutions` as the final exercises array via
 * `POST /{repo}/merge/resolve`.
 *
 * For bundles, `T = { uuid: string; exercise_id: number }` (auto_merged
 * items) and the per-side payload inside conflicts is
 * `{ exercise_id: number }`.
 */
export interface MergeConflictResponse<T = unknown, S = unknown> {
  message: string;
  target_commit_id: number;
  source_commit_id: number;
  auto_merged: T[];
  conflicts: MergeConflict<S>[];
  /** Map of exercise_id → exercise name. Present on bundle/workout conflicts. */
  exercise_names?: Record<number, string>;
}

/**
 * Bundle-specific merge conflict shapes derived from the generic ones.
 * The auto-merged item carries `{ uuid, exercise_id }` (matching the
 * `MergeResolveExerciseBundleRequest` validation), while each conflict
 * side is `{ exercise_id }`.
 */
export interface BundleAutoMergedItem {
  uuid: string;
  exercise_id: number;
}

export interface BundleConflictSide {
  exercise_id: number;
}

export type BundleMergeConflictResponse = MergeConflictResponse<
  BundleAutoMergedItem,
  BundleConflictSide
>;

/**
 * Workout-specific merge conflict shapes.
 *
 * The backend's `WorkoutMergeService` flattens both blocks AND exercises
 * into UUID-keyed maps and runs three-way merges on each separately. The
 * conflicts that come back share a single array but each entry's side
 * payload is one of two shapes:
 *
 *   Block side  : { block_type_id, parent_block_uuid, order_index, sets, rest_after_round_seconds }
 *   Exercise side: { exercise_id, parent_block_uuid, order_index, target_rep_range_min, target_rep_range_max }
 *
 * The frontend tells them apart by inspecting the side payload — block
 * conflicts have a `block_type_id` field, exercise conflicts have an
 * `exercise_id` field.
 *
 * `auto_merged` is the rebuilt block tree (recursive blocks/exercises)
 * containing the items the engine could merge automatically. Resolution
 * submission flattens that tree, splices in the user's resolved choices,
 * and rebuilds the tree before POSTing to `/workouts/{id}/merge/resolve`.
 */
export interface WorkoutBlockConflictSide {
  block_type_id: number;
  parent_block_uuid: string | null;
  order_index: number;
  sets: number | null;
  rest_after_round_seconds: number | null;
}

export interface WorkoutExerciseConflictSide {
  exercise_id: number;
  parent_block_uuid: string | null;
  order_index: number;
  target_rep_range_min: number | null;
  target_rep_range_max: number | null;
}

export type WorkoutConflictSide =
  | WorkoutBlockConflictSide
  | WorkoutExerciseConflictSide;

export function isWorkoutBlockConflictSide(
  side: WorkoutConflictSide | null | undefined
): side is WorkoutBlockConflictSide {
  return (
    side != null &&
    typeof side === "object" &&
    "block_type_id" in side
  );
}

export function isWorkoutExerciseConflictSide(
  side: WorkoutConflictSide | null | undefined
): side is WorkoutExerciseConflictSide {
  return (
    side != null &&
    typeof side === "object" &&
    "exercise_id" in side
  );
}

/**
 * Auto-merged tree node from the backend conflict response. Same recursive
 * shape as `WorkoutBlockInput` (matching the input the resolver POSTs back).
 */
export interface WorkoutAutoMergedBlock {
  uuid: string;
  block_type_id: number;
  order_index: number;
  sets: number | null;
  rest_after_round_seconds: number | null;
  exercises?: WorkoutAutoMergedExercise[];
  children?: WorkoutAutoMergedBlock[];
}

export interface WorkoutAutoMergedExercise {
  uuid: string;
  exercise_id: number;
  order_index: number;
  target_rep_range_min: number;
  target_rep_range_max: number;
}

export type WorkoutMergeConflictResponse = MergeConflictResponse<
  WorkoutAutoMergedBlock,
  WorkoutConflictSide
>;

// ─── Programs ────────────────────────────────────────────────────────────

/**
 * Flat day payload returned by `ProgramCommitController::diff` inside
 * `days.{added, removed, modified, unchanged}`. Matches `flattenDays`:
 * `{uuid, day_index, is_rest_day}` (no items — items are diffed in the
 * sibling `items` section by their own uuid).
 *
 * Modified entries carry `{uuid, from, to}` — see `ProgramDiffModifiedEntry`.
 */
export interface ProgramDayDiffEntry {
  uuid: string;
  day_index: number;
  is_rest_day: boolean;
}

/**
 * Flat day-item payload returned by the diff endpoint inside
 * `items.{added, removed, modified, unchanged}`. The item is associated
 * with its parent day via `parent_day_uuid`.
 */
export interface ProgramDayItemDiffEntry {
  uuid: string;
  parent_day_uuid: string;
  workout_commit_id: number;
  workout_modifier_json: { modifiers?: unknown[] } | null;
}

/**
 * Generic modified-entry shape shared with workouts (reuses
 * `WorkoutDiffModifiedEntry`'s generic, re-aliased here for symmetry).
 */
export type ProgramDiffModifiedEntry<T> = WorkoutDiffModifiedEntry<T>;

/**
 * Top-level response shape for `GET /programs/{id}/commits/{src}/diff/{tgt}`.
 * IMPORTANT: the backend does NOT wrap this in a `{data: ...}` envelope —
 * the body IS the top-level object. See `ProgramCommitController::diff`.
 */
export interface ProgramCommitDiffResponse {
  source_commit_id: number;
  target_commit_id: number;
  days: {
    added: ProgramDayDiffEntry[];
    removed: ProgramDayDiffEntry[];
    modified: ProgramDiffModifiedEntry<ProgramDayDiffEntry>[];
    unchanged: ProgramDayDiffEntry[];
  };
  items: {
    added: ProgramDayItemDiffEntry[];
    removed: ProgramDayItemDiffEntry[];
    modified: ProgramDiffModifiedEntry<ProgramDayItemDiffEntry>[];
    unchanged: ProgramDayItemDiffEntry[];
  };
}

/**
 * Program-specific merge conflict shapes. Mirrors the workout pattern:
 * the backend's `ProgramMergeService` flattens days AND items into
 * UUID-keyed maps and runs three-way merges on each separately. The
 * resulting conflict array is a union of two shapes distinguished by
 * their field names:
 *
 *   Day side  : { day_index, is_rest_day }
 *   Item side : { parent_day_uuid, workout_commit_id, workout_modifier_json }
 *
 * `auto_merged` is the rebuilt day tree (each day with its items nested).
 */
export interface ProgramDayConflictSide {
  day_index: number;
  is_rest_day: boolean;
}

export interface ProgramItemConflictSide {
  parent_day_uuid: string;
  workout_commit_id: number;
  workout_modifier_json: { modifiers?: unknown[] } | null;
}

export type ProgramConflictSide =
  | ProgramDayConflictSide
  | ProgramItemConflictSide;

export function isProgramDayConflictSide(
  side: ProgramConflictSide | null | undefined
): side is ProgramDayConflictSide {
  return (
    side != null &&
    typeof side === "object" &&
    "day_index" in side &&
    "is_rest_day" in side
  );
}

export function isProgramItemConflictSide(
  side: ProgramConflictSide | null | undefined
): side is ProgramItemConflictSide {
  return (
    side != null &&
    typeof side === "object" &&
    "workout_commit_id" in side
  );
}

/**
 * Auto-merged day node from the backend conflict response. Same shape as
 * `ProgramDayInput` minus the optional UUID — every auto-merged entry has
 * a stable UUID already.
 */
export interface ProgramAutoMergedDay {
  uuid: string;
  day_index: number;
  is_rest_day: boolean;
  items: ProgramAutoMergedDayItem[];
}

export interface ProgramAutoMergedDayItem {
  uuid: string;
  workout_commit_id: number;
  workout_modifier_json: { modifiers?: unknown[] } | null;
}

export type ProgramMergeConflictResponse = MergeConflictResponse<
  ProgramAutoMergedDay,
  ProgramConflictSide
>;
