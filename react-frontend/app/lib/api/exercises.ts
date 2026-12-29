import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import {
  ExerciseShowResponseSchema,
  ExerciseMuscleSchema,
} from "@/lib/types/exerciseSchema";
import { z } from "zod";
import type { Exercise, ExerciseMuscle } from "@/lib/types";

const ExerciseMusclesResponseSchema = z.object({
  data: z.array(ExerciseMuscleSchema),
});

/**
 * Repo slug rework: detail + all action routes live under
 * `/users/{user:username}/exercises/{exercise:slug}`. Callers must pass
 * the repo owner's username and the exercise's current slug. Both
 * segments are percent-encoded defensively.
 */
export const getExercise = async (username: string, slug: string) => {
  const res = await apiClient.get<{ data: Exercise }>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}`
  );
  parseResponse(
    ExerciseShowResponseSchema,
    res.data,
    "GET /users/:username/exercises/:slug"
  );
  return res;
};

export interface CreateExercisePayload {
  name: string;
  description: string;
  visibility_type_id: number;
  is_library?: boolean;
  /**
   * Muscle assignments applied atomically during creation. The backend's
   * `StoreExerciseRequest` accepts the same `muscles[]` shape as the
   * `PUT /users/{username}/exercises/{slug}/muscles` endpoint, and handles
   * it inside a single DB transaction in the controller. Inline muscles
   * avoid the two-call partial-success window where the exercise is
   * created but the muscle update fails (which would be unrecoverable on
   * retry without complex state tracking).
   */
  muscles?: { muscle_id: number; category_id: number }[];
}

/**
 * Create an exercise. Endpoint is now scoped to the owner's username:
 * `POST /users/{user:username}/exercises`. Callers read the authenticated
 * user's username from `useAuth()` and pass it in — the API module stays
 * a pure HTTP wrapper.
 *
 * The slug is derived server-side from `name` via `Slugger::slug()` and
 * validated against the reserved-keyword list. Collisions with the same
 * user's existing slugs return 422 with a `name` field error.
 */
export const createExercise = async (
  username: string,
  data: CreateExercisePayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Exercise }>(
    `/users/${encodeURIComponent(username)}/exercises`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseShowResponseSchema,
    res.data,
    "POST /users/:username/exercises"
  );
  return res;
};

export interface UpdateExercisePayload {
  description?: string;
}

export interface UpdateExerciseMetadataPayload {
  name?: string;
  visibility_type_id?: number;
  is_library?: boolean;
}

export const updateExercise = async (
  username: string,
  slug: string,
  data: UpdateExercisePayload
) => {
  const res = await apiClient.put<{ data: Exercise }>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}`,
    data
  );
  parseResponse(
    ExerciseShowResponseSchema,
    res.data,
    "PUT /users/:username/exercises/:slug"
  );
  return res;
};

export const updateExerciseMetadata = async (
  username: string,
  slug: string,
  data: UpdateExerciseMetadataPayload
) => {
  const res = await apiClient.put<{ data: Exercise }>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/metadata`,
    data
  );
  parseResponse(
    ExerciseShowResponseSchema,
    res.data,
    "PUT /users/:username/exercises/:slug/metadata"
  );
  return res;
};

export const deleteExercise = (username: string, slug: string) =>
  apiClient.delete(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}`
  );

/**
 * Fork an exercise. The backend accepts an optional `name` in the body
 * so the frontend can retry with a user-chosen name after a 422 slug
 * collision (via `ForkNameDialog`).
 */
export const forkExercise = async (
  username: string,
  slug: string,
  data?: { name?: string },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: Exercise }>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/fork`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseShowResponseSchema,
    res.data,
    "POST /users/:username/exercises/:slug/fork"
  );
  return res;
};

export const getExerciseMuscles = async (username: string, slug: string) => {
  const res = await apiClient.get<{ data: ExerciseMuscle[] }>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/muscles`
  );
  parseResponse(
    ExerciseMusclesResponseSchema,
    res.data,
    "GET /users/:username/exercises/:slug/muscles"
  );
  return res;
};

export const updateExerciseMuscles = (
  username: string,
  slug: string,
  muscles: { muscle_id: number; category_id: number }[]
) =>
  apiClient.put(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/muscles`,
    { muscles }
  );

export const starExercise = (username: string, slug: string) =>
  apiClient.post(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/star`
  );

export const unstarExercise = (username: string, slug: string) =>
  apiClient.delete(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/star`
  );
