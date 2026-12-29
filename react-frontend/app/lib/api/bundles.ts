import axios from "axios";
import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import {
  ExerciseBundleShowResponseSchema,
  ExerciseBundleCommitShowResponseSchema,
  ExerciseBundleCommitsListResponseSchema,
  BundleExerciseSnapshotSchema,
} from "@/lib/types/bundleSchema";
import { z } from "zod";
import type {
  PaginatedResponse,
  ExerciseBundle,
  ExerciseBundleCommit,
  ExerciseBundleCommitListItem,
  BundleExerciseSnapshot,
  CreateBundlePayload,
  CreateBundleCommitPayload,
  CommitDiff,
  BundleMergeConflictResponse,
} from "@/lib/types";

const BundleExercisesListResponseSchema = z.object({
  data: z.array(BundleExerciseSnapshotSchema),
});

/**
 * Inspect an unknown error and return the structured 409 conflict body
 * if the error is the expected `MergeConflictException` shape from the
 * backend, or `null` otherwise. Used by Phase 12's merge mutation
 * `onError` to detect conflicts and render the resolver.
 */
export function extractBundleMergeConflict(
  error: unknown
): BundleMergeConflictResponse | null {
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
    return data as BundleMergeConflictResponse;
  }
  return null;
}

// ──────────────────────────────────────────────────────────────────────
// URL construction
//
// Backend URL segment for bundles is `exercise-bundles` (matches the DB
// table name and the historical route layout). The frontend address bar
// uses the shorter `bundles` segment — the API module bridges the two.
// Every helper that builds a URL goes through `bundlePath()` so the
// backend-side segment name lives in exactly one place.
// ──────────────────────────────────────────────────────────────────────

const bundleBase = (username: string, slug: string): string =>
  `/users/${encodeURIComponent(username)}/exercise-bundles/${encodeURIComponent(slug)}`;

// --- Bundle CRUD ---

export const getBundle = async (username: string, slug: string) => {
  const res = await apiClient.get<{ data: ExerciseBundle }>(
    bundleBase(username, slug)
  );
  parseResponse(
    ExerciseBundleShowResponseSchema,
    res.data,
    "GET /users/:username/exercise-bundles/:slug"
  );
  return res;
};

/**
 * Create a bundle with its required initial commit in one atomic call.
 *
 * Backend contract (Option 3): `exercises` must contain at least one
 * item. Empty repos are not allowed — the store endpoint agrees with the
 * /commits endpoint. See `StoreExerciseBundleRequest` and backend Audit 25.
 *
 * Endpoint: `POST /users/{user:username}/exercise-bundles`. Callers read
 * the authenticated user's username from `useAuth()` and pass it in.
 */
export const createBundle = async (
  username: string,
  data: CreateBundlePayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ExerciseBundle }>(
    `/users/${encodeURIComponent(username)}/exercise-bundles`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseBundleShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles"
  );
  return res;
};

export const updateBundle = async (
  username: string,
  slug: string,
  data: { description?: string }
) => {
  const res = await apiClient.put<{ data: ExerciseBundle }>(
    bundleBase(username, slug),
    data
  );
  parseResponse(
    ExerciseBundleShowResponseSchema,
    res.data,
    "PUT /users/:username/exercise-bundles/:slug"
  );
  return res;
};

export const updateBundleMetadata = async (
  username: string,
  slug: string,
  data: { name?: string; visibility_type_id?: number; is_library?: boolean }
) => {
  const res = await apiClient.put<{ data: ExerciseBundle }>(
    `${bundleBase(username, slug)}/metadata`,
    data
  );
  parseResponse(
    ExerciseBundleShowResponseSchema,
    res.data,
    "PUT /users/:username/exercise-bundles/:slug/metadata"
  );
  return res;
};

export const deleteBundle = (username: string, slug: string) =>
  apiClient.delete(bundleBase(username, slug));

// --- Fork & Stars ---

export const forkBundle = async (
  username: string,
  slug: string,
  data?: { name?: string },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ExerciseBundle }>(
    `${bundleBase(username, slug)}/fork`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseBundleShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles/:slug/fork"
  );
  return res;
};

export const starBundle = (username: string, slug: string) =>
  apiClient.post(`${bundleBase(username, slug)}/star`);

export const unstarBundle = (username: string, slug: string) =>
  apiClient.delete(`${bundleBase(username, slug)}/star`);

// --- Exercises in bundle ---

/**
 * List the exercises in a bundle commit's snapshot. The endpoint returns
 * snapshot rows (`{ uuid, exercise }`), not bare exercises — matches the
 * `BundleExerciseSnapshot` shape.
 */
export const getBundleExercises = async (
  username: string,
  slug: string,
  params?: { commit_id?: number }
) => {
  const res = await apiClient.get<{ data: BundleExerciseSnapshot[] }>(
    `${bundleBase(username, slug)}/exercises`,
    { params }
  );
  parseResponse(
    BundleExercisesListResponseSchema,
    res.data,
    "GET /users/:username/exercise-bundles/:slug/exercises"
  );
  return res;
};

// --- Commits ---

export const getBundleCommits = async (
  username: string,
  slug: string,
  params?: { page?: number; per_page?: number }
) => {
  const res = await apiClient.get<PaginatedResponse<ExerciseBundleCommitListItem>>(
    `${bundleBase(username, slug)}/commits`,
    { params }
  );
  res.data = parseResponse(
    ExerciseBundleCommitsListResponseSchema,
    res.data,
    "GET /users/:username/exercise-bundles/:slug/commits"
  );
  return res;
};

/**
 * Create a child commit on an existing bundle.
 *
 * Backend contract: `parent_commit_id` is required (non-null — root
 * commits are only created via the repo store flow, not here). The
 * `exercises` array must be non-empty. Items with an existing UUID from
 * the parent commit preserve their identity; items with `uuid: null` (or
 * omitted) are new and get a fresh server-generated UUID.
 */
export const createBundleCommit = async (
  username: string,
  slug: string,
  data: CreateBundleCommitPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ExerciseBundleCommit }>(
    `${bundleBase(username, slug)}/commits`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseBundleCommitShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles/:slug/commits"
  );
  return res;
};

/**
 * Fetch a single commit. `commitRef` may be the numeric primary key
 * (legacy) OR the 64-hex content hash (MT-67 canonical). The backend's
 * `ExerciseBundleCommit::resolveRouteBinding` handles both shapes.
 */
export const getBundleCommit = async (
  username: string,
  slug: string,
  commitRef: number | string
) => {
  const res = await apiClient.get<{ data: ExerciseBundleCommit }>(
    `${bundleBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}`
  );
  parseResponse(
    ExerciseBundleCommitShowResponseSchema,
    res.data,
    "GET /users/:username/exercise-bundles/:slug/commits/:ref"
  );
  return res;
};

export const diffBundleCommits = (
  username: string,
  slug: string,
  commitRef: number | string,
  targetRef: number | string
) =>
  apiClient.get<{ data: CommitDiff<BundleExerciseSnapshot> }>(
    `${bundleBase(username, slug)}/commits/${encodeURIComponent(String(commitRef))}/diff/${encodeURIComponent(String(targetRef))}`
  );

// --- Merge & Squash ---

/**
 * Merge two commits.
 *
 * **Success (200/201)**: returns `{ data: ExerciseBundleCommit }` — the
 * new merge or fast-forward commit. Status code is 200 for fast-forward
 * (target is an ancestor of source) and 201 for an actual merge commit.
 *
 * **Conflict (409)**: throws an `AxiosError` whose `response.data` is
 * a `BundleMergeConflictResponse` (NOT wrapped in a `data:` envelope).
 * The frontend extracts the conflicts via `extractBundleMergeConflict`
 * and renders the `MergeConflictResolver`.
 */
export const mergeBundle = async (
  username: string,
  slug: string,
  data: { target_commit_id: number; source_commit_id: number; squash?: boolean },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ExerciseBundleCommit }>(
    `${bundleBase(username, slug)}/merge`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseBundleCommitShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles/:slug/merge"
  );
  return res;
};

/**
 * Submit user-resolved conflicts and create the merge commit.
 *
 * Backend contract (`MergeResolveExerciseBundleRequest`):
 *   - `target_commit_id`, `source_commit_id`: required ints
 *   - `exercises`: array of `{ uuid: string, exercise_id: int }` for the
 *     full resolved tree (auto_merged + user picks).
 *
 * The route is non-idempotent — pass an `idempotencyKey` so retries
 * cannot create duplicate merge commits.
 */
export const mergeBundleResolve = async (
  username: string,
  slug: string,
  data: {
    target_commit_id: number;
    source_commit_id: number;
    exercises: { uuid: string; exercise_id: number }[];
  },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: ExerciseBundleCommit }>(
    `${bundleBase(username, slug)}/merge/resolve`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseBundleCommitShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles/:slug/merge/resolve"
  );
  return res;
};

export const squashBundle = async (
  username: string,
  slug: string,
  data: { from_commit_id: number; to_commit_id: number }
) => {
  const res = await apiClient.post<{ data: ExerciseBundleCommit }>(
    `${bundleBase(username, slug)}/squash`,
    data
  );
  parseResponse(
    ExerciseBundleCommitShowResponseSchema,
    res.data,
    "POST /users/:username/exercise-bundles/:slug/squash"
  );
  return res;
};

