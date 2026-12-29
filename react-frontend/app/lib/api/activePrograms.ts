import apiClient, { idempotentPost, parseResponse } from "./apiConfig";
import {
  UserActiveProgramSchema,
  UserActiveProgramShowResponseSchema,
  TodayWorkoutResponseSchema,
  ScheduleResponseSchema,
} from "@/lib/types/activeProgramSchema";
import { PaginatedResponseSchema } from "@/lib/types/sharedSchema";
import type {
  PaginatedResponse,
  UserActiveProgram,
  CreateActiveProgramPayload,
  UpdateActiveProgramPayload,
  TodayWorkoutResponse,
  ScheduleResponse,
} from "@/lib/types";

// The `index` endpoint paginates, so the real wire shape is the Laravel
// paginator envelope — not the bare `{data: [...]}` used by `show`.
const PaginatedUserActiveProgramsResponseSchema = PaginatedResponseSchema(
  UserActiveProgramSchema
);

/**
 * Backend `ActiveProgramController::index` paginates (default 20/page, max
 * 100). Returns a `PaginatedResponse<UserActiveProgram>` — not a bare array.
 */
export const getActivePrograms = async (params?: {
  page?: number;
  per_page?: number;
}) => {
  const res = await apiClient.get<PaginatedResponse<UserActiveProgram>>(
    "/active-programs",
    { params }
  );
  res.data = parseResponse(
    PaginatedUserActiveProgramsResponseSchema,
    res.data,
    "GET /active-programs"
  );
  return res;
};

export const getActiveProgram = async (id: number) => {
  const res = await apiClient.get<{ data: UserActiveProgram }>(
    `/active-programs/${id}`
  );
  parseResponse(
    UserActiveProgramShowResponseSchema,
    res.data,
    "GET /active-programs/:id"
  );
  return res;
};

export const createActiveProgram = async (
  data: CreateActiveProgramPayload,
  idempotencyKey?: string
) => {
  const res = await idempotentPost<{ data: UserActiveProgram }>(
    "/active-programs",
    data,
    idempotencyKey
  );
  parseResponse(
    UserActiveProgramShowResponseSchema,
    res.data,
    "POST /active-programs"
  );
  return res;
};

export const updateActiveProgram = async (
  id: number,
  data: UpdateActiveProgramPayload
) => {
  const res = await apiClient.put<{ data: UserActiveProgram }>(
    `/active-programs/${id}`,
    data
  );
  parseResponse(
    UserActiveProgramShowResponseSchema,
    res.data,
    "PUT /active-programs/:id"
  );
  return res;
};

export const deleteActiveProgram = (id: number) =>
  apiClient.delete(`/active-programs/${id}`);

/**
 * Returns today's prescribed workout(s) with modifiers applied. See
 * `ActiveProgramController::today`. Discriminated response — check
 * `day_index` before reading `items`.
 *
 * Reaudit 1 L-BE3: passes the browser's local date (`YYYY-MM-DD`) as
 * `?date=` so users in non-UTC timezones don't see a day jump at
 * midnight UTC. Omit `date` to fall back to the server clock.
 */
export const getTodayWorkout = async (id: number, date?: string) => {
  const res = await apiClient.get<TodayWorkoutResponse>(
    `/active-programs/${id}/today`,
    { params: date ? { date } : undefined }
  );
  parseResponse(
    TodayWorkoutResponseSchema,
    res.data,
    "GET /active-programs/:id/today"
  );
  return res;
};

/**
 * Build a YYYY-MM-DD string for the browser's local calendar day. Use
 * this when calling `getTodayWorkout` so the date we send matches what
 * the user sees on their device.
 */
export const todayLocalDateString = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

export const getActiveProgramSchedule = async (
  id: number,
  params: { from: string; to: string }
) => {
  const res = await apiClient.get<ScheduleResponse>(
    `/active-programs/${id}/schedule`,
    { params }
  );
  parseResponse(
    ScheduleResponseSchema,
    res.data,
    "GET /active-programs/:id/schedule"
  );
  return res;
};

/**
 * Aggregate schedule across ALL of the authenticated user's active programs
 * for the given `from`..`to` range (max 6 months). Each entry carries
 * `active_program_id` + `program_name` so the calendar can color-code by
 * program.
 */
export const getAggregateSchedule = async (params: {
  from: string;
  to: string;
}) => {
  const res = await apiClient.get<ScheduleResponse>(
    "/active-programs/schedule",
    { params }
  );
  parseResponse(
    ScheduleResponseSchema,
    res.data,
    "GET /active-programs/schedule"
  );
  return res;
};
