// Workout log types — response types derived from logSchema.ts
// (Phase 8.4). Request-payload types stay hand-written.

export type {
  WorkoutLog,
  WorkoutExerciseLog,
  WorkoutLogCommitEmbed,
  WorkoutExerciseLogExerciseEmbed,
  CalendarEntry,
} from "./logSchema";

// Muscle embed used by the exercise-log payload.
export interface WorkoutExerciseLogMuscle {
  muscle_id: number;
  muscle_name: string | null;
  category_id: number;
  category_name: string | null;
}

// Input types for POST / PUT payloads. Wire names mirror
// StoreWorkoutLogRequest / StoreWorkoutExerciseLogRequest.

export interface WorkoutExerciseLogInput {
  workout_block_exercise_uuid?: string | null;
  exercise_id: number;
  order_index: number;
  set_index: number;
  reps: number;
  /** Always kg at the API boundary. Convert via toKg() before sending. */
  weight: number;
  rir?: number | null;
}

export interface CreateWorkoutLogPayload {
  workout_commit_id?: number | null;
  user_active_program_id?: number | null;
  /** ISO date / datetime string. Backend validates as `date`. */
  performed_at: string;
  notes?: string | null;
  rpe?: number | null;
  exercises?: WorkoutExerciseLogInput[];
}

export interface UpdateWorkoutLogPayload {
  workout_commit_id?: number | null;
  user_active_program_id?: number | null;
  performed_at?: string;
  notes?: string | null;
  rpe?: number | null;
}

export interface UpdateExerciseLogPayload {
  reps?: number;
  weight?: number;
  rir?: number | null;
}
