import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import { z } from "zod";
import {
  WorkoutLogSchema,
  WorkoutLogShowResponseSchema,
  WorkoutLogsListResponseSchema,
  WorkoutExerciseLogSchema,
  WorkoutExerciseLogShowResponseSchema,
  CalendarResponseSchema,
} from "@/lib/types/logSchema";
import type {
  PaginatedResponse,
  WorkoutLog,
  WorkoutExerciseLog,
  CalendarEntry,
  CreateWorkoutLogPayload,
  UpdateWorkoutLogPayload,
  UpdateExerciseLogPayload,
  WorkoutExerciseLogInput,
} from "@/lib/types";

void WorkoutLogSchema;

const ExerciseLogsListResponseSchema = z.object({
  data: z.array(WorkoutExerciseLogSchema),
});

export interface LogFilters {
  from?: string;
  to?: string;
  exercise_id?: number;
  page?: number;
  per_page?: number;
}

export const getWorkoutLogs = async (params?: LogFilters) => {
  const res = await apiClient.get<PaginatedResponse<WorkoutLog>>(
    "/workout-logs",
    { params }
  );
  res.data = parseResponse(
    WorkoutLogsListResponseSchema,
    res.data,
    "GET /workout-logs"
  );
  return res;
};

// Per Phase B (log_user_index.md): the URL slot now carries the per-user
// `user_log_index`, not the global `workout_logs.id`. Callers must pass
// the index from a WorkoutLog response, never the bare global id.
export const getWorkoutLog = async (logIndex: number) => {
  const res = await apiClient.get<{ data: WorkoutLog }>(
    `/workout-logs/${logIndex}`
  );
  parseResponse(
    WorkoutLogShowResponseSchema,
    res.data,
    "GET /workout-logs/:logIndex"
  );
  return res;
};

/**
 * Create a workout log atomically with its exercise-set entries.
 * Backend: POST /workout-logs (StoreWorkoutLogRequest). The `exercises` array
 * is optional per the backend rules, but callers should pass the full set
 * list so the log is persisted in one idempotent round-trip.
 *
 * All `weight` values must be in kilograms. Convert from the user's
 * preferred unit via `useWeightUnit.toKg()` before calling.
 */
export const createWorkoutLog = async (
  data: CreateWorkoutLogPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: WorkoutLog }>(
    "/workout-logs",
    data,
    idempotencyKey
  );
  parseResponse(
    WorkoutLogShowResponseSchema,
    res.data,
    "POST /workout-logs"
  );
  return res;
};

export const updateWorkoutLog = async (
  logIndex: number,
  data: UpdateWorkoutLogPayload
) => {
  const res = await apiClient.put<{ data: WorkoutLog }>(
    `/workout-logs/${logIndex}`,
    data
  );
  parseResponse(
    WorkoutLogShowResponseSchema,
    res.data,
    "PUT /workout-logs/:logIndex"
  );
  return res;
};

export const deleteWorkoutLog = (logIndex: number) =>
  apiClient.delete(`/workout-logs/${logIndex}`);

export const createExerciseLogs = async (
  logIndex: number,
  data: { exercises: WorkoutExerciseLogInput[] },
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: WorkoutExerciseLog[] }>(
    `/workout-logs/${logIndex}/exercises`,
    data,
    idempotencyKey
  );
  parseResponse(
    ExerciseLogsListResponseSchema,
    res.data,
    "POST /workout-logs/:logIndex/exercises"
  );
  return res;
};

export const updateExerciseLog = async (
  logIndex: number,
  exerciseLogId: number,
  data: UpdateExerciseLogPayload
) => {
  const res = await apiClient.put<{ data: WorkoutExerciseLog }>(
    `/workout-logs/${logIndex}/exercises/${exerciseLogId}`,
    data
  );
  parseResponse(
    WorkoutExerciseLogShowResponseSchema,
    res.data,
    "PUT /workout-logs/:logIndex/exercises/:exerciseLogId"
  );
  return res;
};

export const deleteExerciseLog = (logIndex: number, exerciseLogId: number) =>
  apiClient.delete(`/workout-logs/${logIndex}/exercises/${exerciseLogId}`);

export const getCalendar = async (params: { from: string; to: string }) => {
  const res = await apiClient.get<{ data: CalendarEntry[] }>(
    "/workout-logs/calendar",
    { params }
  );
  parseResponse(
    CalendarResponseSchema,
    res.data,
    "GET /workout-logs/calendar"
  );
  return res;
};
