// Workout types
//
// Response types are derived from zod schemas in `workoutSchema.ts`.
// Request-payload types below stay hand-written — zod Phase 8 covers
// responses only; request validation lives in the backend's FormRequests.

export type {
  Workout,
  WorkoutCommit,
  WorkoutCommitListItem,
  WorkoutBlock,
  WorkoutBlockExercise,
} from "./workoutSchema";

// ── Input types (request payloads) ────────────────────────────────────

/**
 * Per-exercise input inside a block. Used by both repo-create and
 * child-commit payloads.
 *
 * - On repo create: `uuid` is omitted (all items are new).
 * - On child commit: existing items send their parent UUID; new items
 *   send `uuid: null`.
 */
export interface WorkoutBlockExerciseInput {
  uuid?: string | null;
  exercise_id: number;
  order_index: number;
  target_rep_range_min: number;
  target_rep_range_max: number;
}

/**
 * Recursive block input. `children` and `exercises` share a single
 * `order_index` sequence within a parent block (collisions rejected by
 * the backend at validation time). Maximum nesting depth is
 * `WorkoutCommitService::MAX_BLOCK_DEPTH` (10).
 */
export interface WorkoutBlockInput {
  uuid?: string | null;
  block_type_id: number;
  order_index: number;
  sets?: number;
  rest_after_round_seconds: number;
  exercises?: WorkoutBlockExerciseInput[];
  children?: WorkoutBlockInput[];
}

/**
 * Payload for `POST /workouts`. Backend requires non-empty `blocks` (at
 * least one top-level block) per the Option 3 rule.
 */
export interface CreateWorkoutPayload {
  name: string;
  description: string;
  visibility_type_id: number;
  is_library?: boolean;
  commit_name: string;
  commit_message: string;
  blocks: WorkoutBlockInput[];
}

/**
 * Payload for `POST /workouts/{id}/commits`. The child-commit endpoint
 * uses `name` + `message` and requires a non-null `parent_commit_id`.
 */
export interface CreateWorkoutCommitPayload {
  name: string;
  message: string;
  parent_commit_id: number;
  blocks: WorkoutBlockInput[];
}
