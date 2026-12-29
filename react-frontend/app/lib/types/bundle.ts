// Exercise bundle types — response types derived from bundleSchema.ts
// (Phase 8.4). Request-payload types stay hand-written.

export type {
  ExerciseBundle,
  ExerciseBundleCommit,
  ExerciseBundleCommitListItem,
  BundleExerciseSnapshot,
} from "./bundleSchema";

// ── Input types (request payloads) ────────────────────────────────────

/**
 * Exercise input used by both repo-create and child-commit payloads.
 *
 * - On repo create (POST /exercise-bundles) all items are new, so `uuid`
 *   is omitted (server generates).
 * - On child commit (POST /exercise-bundles/{id}/commits) existing items
 *   from the parent commit send their original UUID; new items send
 *   `uuid: null` (server generates).
 */
export interface BundleExerciseInput {
  uuid?: string | null;
  exercise_id: number;
}

/**
 * Payload for `POST /exercise-bundles`. Backend requires non-empty
 * `exercises` (at least one item) per the Option 3 rule. See backend
 * `StoreExerciseBundleRequest` for the authoritative contract.
 */
export interface CreateBundlePayload {
  name: string;
  description: string;
  visibility_type_id: number;
  is_library?: boolean;
  commit_name: string;
  commit_message: string;
  exercises: BundleExerciseInput[];
}

/**
 * Payload for `POST /exercise-bundles/{id}/commits`. The child-commit
 * endpoint uses `name` + `message` (NOT `commit_name` / `commit_message`
 * like the repo-create payload) and requires a non-null `parent_commit_id`.
 */
export interface CreateBundleCommitPayload {
  name: string;
  message: string;
  parent_commit_id: number;
  exercises: BundleExerciseInput[];
}
