import axios from "axios";
import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import {
  WorkoutShowResponseSchema,
  WorkoutCommitShowResponseSchema,
  WorkoutCommitsListResponseSchema,
} from "@/lib/types/workoutSchema";
import type {
  PaginatedResponse,
  Workout,
  WorkoutCommit,
  WorkoutCommitListItem,
  WorkoutBlockInput,
  CreateWorkoutPayload,
  CreateWorkoutCommitPayload,
  WorkoutCommitDiffResponse,
  WorkoutMergeConflictResponse,
} from "@/lib/types";

/**
 * Inspect an unknown error and return the structured 409 conflict body
 * if the error is the expected `MergeConflictException` shape from the
 * backend, or `null` otherwise. Used by Phase 13's merge mutation
 * `onError` to detect conflicts and render the resolver. Mirror of
 * `extractBundleMergeConflict` from `lib/api/bundles.ts`.
 */
export function extractWorkoutMergeConflict(
  error: unknown
): WorkoutMergeConflictResponse | null {
  if (!axios.isAxiosError(error)) return null;
  if (error.response?.status !== 409) return null;
  const data = error.response.data;
  if (
    data &&
    typeof data === "object" &&
    "conflicts" in data &&
    Array.isArray((data as { conflicts: unknown }).conflicts) &&
    "auto_merged" in data &&
    Array.isArray((data as { auto_merged: unknown }).auto_merged) &&
    "target_commit_id" in data &&
    "source_commit_id" in data
  ) {
    return data as WorkoutMergeConflictResponse;
  }
  return null;
}

// URL helper — backend + frontend segment match (`workouts`).
const workoutBase = (username: string, slug: string): string =>
  `/users/${encodeURIComponent(username)}/workouts/${encodeURIComponent(slug)}`;

// --- Workout CRUD ---

export const getWorkout = async (username: string, slug: string) => {
  const res = await apiClient.get<{ data: Workout }>(
    workoutBase(username, slug)
  );
  parseResponse(
    WorkoutShowResponseSchema,
    res.data,
    "GET /users/:username/workouts/:slug"
  );
  return res;
};

/**
 * Create a workout with its required initial commit in one atomic call.
 *
 * Backend contract (Option 3): `blocks` must contain at least one
 * top-level block. Empty workouts are not allowed. See
 * `StoreWorkoutRequest` and backend Audit 25.
 *
 * Endpoint: `POST /users/{user:username}/workouts`. The username segment
 * is read from `useAuth()` at the call site.
 */
export const createWorkout = async (
  username: string,
  data: CreateWorkoutPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Workout }>(
    `/users/${encodeURIComponent(username)}/workouts`,
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutShowResponseSchema,
    res.data,
    "POST /users/:username/workouts"
  );
  return res;
};

export const updateWorkout = async (
  username: string,
  slug: string,
  data: { description?: string }
) => {
  const res = await apiClient.put<{ data: Workout }>(
    workoutBase(username, slug),
    data
  );
  parseResponse(
    WorkoutShowResponseSchema,
    res.data,
    "PUT /users/:username/workouts/:slug"
  );
  return res;
};

export const updateWorkoutMetadata = async (
  username: string,
  slug: string,
  data: { name?: string; visibility_type_id?: number; is_library?: boolean }
) => {
  const res = await apiClient.put<{ data: Workout }>(
    `${workoutBase(username, slug)}/metadata`,
    data
  );
  parseResponse(
    WorkoutShowResponseSchema,
    res.data,
    "PUT /users/:username/workouts/:slug/metadata"
  );
  return res;
};

export const deleteWorkout = (username: string, slug: string) =>
  apiClient.delete(workoutBase(username, slug));

// --- Fork & Stars ---

export const forkWorkout = async (
  username: string,
  slug: string,
  data?: { name?: string },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Workout }>(
    `${workoutBase(username, slug)}/fork`,
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutShowResponseSchema,
    res.data,
    "POST /users/:username/workouts/:slug/fork"
  );
  return res;
};

export const starWorkout = (username: string, slug: string) =>
  apiClient.post(`${workoutBase(username, slug)}/star`);

export const unstarWorkout = (username: string, slug: string) =>
  apiClient.delete(`${workoutBase(username, slug)}/star`);

// --- Commits ---

export const getWorkoutCommits = async (
  username: string,
  slug: string,
  params?: { page?: number; per_page?: number }
) => {
  const res = await apiClient.get<PaginatedResponse<WorkoutCommitListItem>>(
    `${workoutBase(username, slug)}/commits`,
    { params }
  );
  res.data = parseResponse(
    WorkoutCommitsListResponseSchema,
    res.data,
    "GET /users/:username/workouts/:slug/commits"
  );
  return res;
};

/**
 * Create a child commit on an existing workout.
 *
 * Backend contract: `parent_commit_id` is required (non-null — root
 * commits are only created via the repo store flow). The `blocks` array
 * must be non-empty. Blocks and exercises with an existing UUID from the
 * parent commit preserve their identity; new items have `uuid: null` (or
 * omitted) and get a fresh server-generated UUID.
 */
export const createWorkoutCommit = async (
  username: string,
  slug: string,
  data: CreateWorkoutCommitPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: WorkoutCommit }>(
    `${workoutBase(username, slug)}/commits`,
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutCommitShowResponseSchema,
    res.data,
    "POST /users/:username/workouts/:slug/commits"
  );
  return res;
};

/**
 * Fetch a single workout commit. `commitRef` may be the numeric primary
 * key (legacy) OR the 64-hex content hash (MT-67 canonical).
 */
export const getWorkoutCommit = async (
  username: string,
  slug: string,
  commitRef: number | string
) => {
  const res = await apiClient.get<{ data: WorkoutCommit }>(
    `${workoutBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}`
  );
  parseResponse(
    WorkoutCommitShowResponseSchema,
    res.data,
    "GET /users/:username/workouts/:slug/commits/:ref"
  );
  return res;
};

/**
 * Diff two workout commits.
 *
 * **Response shape**: the backend wraps the body in a `data:` envelope
 * (matches the Resource convention used by `show` / `store` / `merge`):
 * ```
 * { data: {
 *   source_commit_id, target_commit_id,
 *   blocks:    { added, removed, modified, unchanged },
 *   exercises: { added, removed, modified, unchanged },
 * } }
 * ```
 * Each entry carries flat block/exercise fields; modified entries are
 * `{ uuid, from, to }` pairs. See `WorkoutCommitController::diff`.
 */
export const diffWorkoutCommits = (
  username: string,
  slug: string,
  commitRef: number | string,
  targetRef: number | string
) =>
  apiClient.get<{ data: WorkoutCommitDiffResponse }>(
    `${workoutBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}/diff/${encodeURIComponent(String(targetRef))}`
  );

// --- Merge & Squash ---

/**
 * Merge two commits.
 *
 * **Success (200/201)**: returns `{ data: WorkoutCommit }` — the new
 * merge or fast-forward commit. Status 200 for fast-forward, 201 for an
 * actual merge commit.
 *
 * **Conflict (409)**: throws an `AxiosError` whose `response.data` is a
 * `WorkoutMergeConflictResponse` (NOT wrapped in a `data:` envelope).
 * The frontend extracts the conflicts via `extractWorkoutMergeConflict`
 * and renders `WorkoutMergeConflictResolver`.
 */
export const mergeWorkout = async (
  username: string,
  slug: string,
  data: { target_commit_id: number; source_commit_id: number; squash?: boolean },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: WorkoutCommit }>(
    `${workoutBase(username, slug)}/merge`,
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutCommitShowResponseSchema,
    res.data,
    "POST /users/:username/workouts/:slug/merge"
  );
  return res;
};

/**
 * Submit user-resolved conflicts and create the merge commit.
 *
 * Backend contract (`MergeResolveWorkoutRequest`):
 *   - `target_commit_id`, `source_commit_id`: required ints
 *   - `blocks`: array of `WorkoutBlockInput` representing the FULL
 *     resolved tree (auto_merged + user picks). Each block must have a
 *     UUID (existing or freshly generated client-side).
 *
 * The route is non-idempotent — pass an `idempotencyKey` so retries
 * cannot create duplicate merge commits.
 */
export const mergeWorkoutResolve = async (
  username: string,
  slug: string,
  data: {
    target_commit_id: number;
    source_commit_id: number;
    blocks: WorkoutBlockInput[];
  },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: WorkoutCommit }>(
    `${workoutBase(username, slug)}/merge/resolve`,
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutCommitShowResponseSchema,
    res.data,
    "POST /users/:username/workouts/:slug/merge/resolve"
  );
  return res;
};

export const squashWorkout = async (
  username: string,
  slug: string,
  data: { from_commit_id: number; to_commit_id: number }
) => {
  const res = await apiClient.post<{ data: WorkoutCommit }>(
    `${workoutBase(username, slug)}/squash`,
    data
  );
  parseResponse(
    WorkoutCommitShowResponseSchema,
    res.data,
    "POST /users/:username/workouts/:slug/squash"
  );
  return res;
};

