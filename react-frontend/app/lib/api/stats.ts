import apiClient, { parseResponse } from "./apiConfig";
import {
  ExerciseStatsResponseSchema,
  ExerciseSummariesResponseSchema,
  MuscleVolumeResponseSchema,
} from "@/lib/types/statsSchema";

// ─── Per-exercise stats (`GET /users/{username}/exercises/{slug}/stats`) ─
// Shape authoritatively defined by `ExerciseStatsService::getStats` in the
// Laravel backend. Do NOT drift from the backend — verified in Phase 18
// pre-work (frontend Audit 25, backend Audit 26). All weights are kg at the
// API boundary; the frontend converts for display via `useWeightUnit`.
//
// Repo slug rework: the stats detail route is scoped under the owning
// user's profile, nested under the exercise (not under `/stats/`).

export interface VolumeOverTimeEntry {
  date: string; // YYYY-MM-DD
  total_volume: number;
  total_sets: number;
}

export interface Estimated1rmProgressionEntry {
  date: string; // YYYY-MM-DD
  estimated_1rm: number;
}

export interface HeaviestWeightRecord {
  weight: number;
  reps: number;
  date: string;
}

export interface MostRepsRecord {
  weight: number;
  reps: number;
  date: string;
}

export interface HighestVolumeSetRecord {
  weight: number;
  reps: number;
  volume: number;
  date: string;
}

export interface BestEstimated1rmRecord {
  weight: number;
  reps: number;
  estimated_1rm: number;
  date: string;
}

export interface PersonalRecords {
  heaviest_weight: HeaviestWeightRecord | null;
  most_reps: MostRepsRecord | null;
  highest_volume_set: HighestVolumeSetRecord | null;
  best_estimated_1rm: BestEstimated1rmRecord | null;
}

export interface RecentSet {
  date: string; // YYYY-MM-DD
  set_index: number;
  reps: number;
  weight: number;
  rir: number | null;
}

export interface ExerciseStats {
  volume_over_time: VolumeOverTimeEntry[];
  estimated_1rm_progression: Estimated1rmProgressionEntry[];
  personal_records: PersonalRecords;
  recent_sets: RecentSet[];
}

export interface ExerciseStatsResponse {
  data: ExerciseStats;
}

// ─── Per-exercise summaries (`GET /stats/exercises`) ──────────────────
// Added in Phase 18 (frontend Audit 25, backend Audit 26). One row per
// exercise the user has logged sets against within the optional date range,
// sorted by `total_volume` DESC. Includes soft-deleted exercises via
// `Exercise::withTrashed()` so historical stats survive exercise deletion.

export interface ExerciseSummaryMuscle {
  muscle_id: number;
  muscle_name: string;
  category_id: number;
  category_name: string;
  // Feature 04 — muscle hierarchy (optional today; required for the new
  // group chip on the atomic muscle table).
  muscle_group_id?: number;
  muscle_group_name?: string;
}

export interface ExerciseSummaryExercise {
  id: number;
  name: string;
  slug: string;
  creator: {
    username: string;
  };
  /** ISO 8601 timestamp when the exercise has been soft-deleted. Null when live. */
  deleted_at: string | null;
  muscles: ExerciseSummaryMuscle[];
}

export interface ExerciseSummaryBestSet {
  weight: number;
  reps: number;
  date: string;
}

export interface ExerciseSummaryTrueOneRm {
  weight: number;
  reps: 1;
  date: string;
}

export interface ExerciseSummaryEstimatedOneRm {
  weight: number;
  reps: number;
  estimated_1rm: number;
  date: string;
}

export interface ExerciseSummary {
  exercise: ExerciseSummaryExercise;
  total_volume: number;
  total_sets: number;
  last_logged_at: string; // YYYY-MM-DD
  best_set: ExerciseSummaryBestSet;
  /** Populated only when the user has logged a set with exactly 1 rep. */
  true_1rm: ExerciseSummaryTrueOneRm | null;
  /** Always present when the summary row exists (zero-rep sets are excluded). */
  estimated_1rm: ExerciseSummaryEstimatedOneRm;
}

export interface ExerciseSummariesResponse {
  data: ExerciseSummary[];
}

// ─── Muscle volume (`GET /stats/muscle-volume`) ───────────────────────
// Feature 04 — muscle hierarchy: the response carries two parallel
// arrays — `muscle_volumes` (atomic, with group snippet) and
// `group_volumes` (parent tier, drives the heatmap).
// Engagement weighting unchanged: primary 1.0, secondary 0.5, stabilizer 0.25.

export interface MuscleVolumeEntry {
  muscle_id: number;
  muscle_name: string;
  muscle_display_name: string;
  muscle_group_id: number;
  muscle_group_name: string;
  muscle_group_display_name: string;
  svg_region_id: string | null;
  weighted_volume: number;
  raw_volume: number;
}

export interface MuscleGroupVolumeEntry {
  muscle_group_id: number;
  muscle_group_name: string;
  muscle_group_display_name: string;
  svg_region_id: string | null;
  weighted_volume: number;
  raw_volume: number;
}

export interface MuscleVolumeResponse {
  data: {
    muscle_volumes: MuscleVolumeEntry[];
    group_volumes: MuscleGroupVolumeEntry[];
  };
}

// ─── API functions ────────────────────────────────────────────────────

export const getExerciseStats = async (
  username: string,
  slug: string,
  params?: { from?: string; to?: string }
) => {
  const res = await apiClient.get<ExerciseStatsResponse>(
    `/users/${encodeURIComponent(username)}/exercises/${encodeURIComponent(slug)}/stats`,
    { params }
  );
  parseResponse(
    ExerciseStatsResponseSchema,
    res.data,
    "GET /users/:username/exercises/:slug/stats"
  );
  return res;
};

/**
 * Fetch the per-exercise summary list for the stats page exercise
 * performance section. Both date params are optional — omitted means
 * all-time. When supplied, both must be Y-m-d and `to >= from` or the
 * backend returns 422.
 */
export const getExerciseSummaries = async (params?: {
  from?: string;
  to?: string;
}) => {
  const res = await apiClient.get<ExerciseSummariesResponse>(
    "/stats/exercises",
    { params }
  );
  parseResponse(
    ExerciseSummariesResponseSchema,
    res.data,
    "GET /stats/exercises"
  );
  return res;
};

export const getMuscleVolume = async (params: { from: string; to: string }) => {
  const res = await apiClient.get<MuscleVolumeResponse>(
    "/stats/muscle-volume",
    { params }
  );
  parseResponse(
    MuscleVolumeResponseSchema,
    res.data,
    "GET /stats/muscle-volume"
  );
  return res;
};
