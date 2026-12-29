// Exercise types — derived from exerciseSchema.ts (Phase 8.4).

export type { Exercise, ExerciseMuscle } from "./exerciseSchema";
import type { Exercise } from "./exerciseSchema";

/**
 * Detect a soft-deleted exercise inside a committed snapshot.
 *
 * Background: the backend's `Exercise` model uses the `SoftDeletes` trait,
 * and the `ExerciseBundleExercise::exercise()` / `WorkoutBlockExercise::exercise()`
 * relationships do NOT call `->withTrashed()`. When a user soft-deletes an
 * exercise that's still referenced inside a committed bundle / workout
 * snapshot, eager-loading the relationship returns `null` for that slot.
 * The backend's `ExerciseResource::toArray()` is then called with a null
 * resource, PHP's magic `__get` delegates `$this->id` to `$this->resource->id`
 * (which is `null->id`), and Laravel ships an object with every field set to
 * `null` back to the frontend. So the slot still has an `exercise` object,
 * but its `id` and `name` are `null`.
 *
 * This helper recognises the stub shape so read-only viewers can render a
 * muted "[exercise deleted]" placeholder instead of a broken link.
 *
 * Resolves Audit 13 #20 (open since Phase 9, 2026-04-07) for the read-only
 * viewer paths. Editor hydration paths are out of scope — the picker types
 * still expect a concrete `Exercise` because users can only pick live
 * library exercises.
 */
export function isDeletedExerciseStub(
  ex: Exercise | null | undefined
): boolean {
  if (ex == null) return true;
  // PHP's `null->id` returns `null` — the stub has id === null, not missing.
  // Guard against undefined / non-number / non-string just in case.
  if (typeof ex.id !== "number") return true;
  if (typeof ex.name !== "string" || ex.name.length === 0) return true;
  return false;
}
