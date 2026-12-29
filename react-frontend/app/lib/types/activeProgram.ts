// Active program types — response types derived from
// activeProgramSchema.ts (Phase 8.4). Request-payload types stay
// hand-written.

export type {
  UserActiveProgram,
  ActiveProgramCommitEmbed,
  TodayWorkoutResponse,
  TodayWorkoutItem,
  TodayWorkoutCommitEmbed,
  TodayWorkoutBlock,
  TodayWorkoutBlockExercise,
  ScheduleResponse,
  ScheduleDayEntry,
  ScheduleDayItem,
} from "./activeProgramSchema";

// Muscle embed type for the today renderer — matches
// `ActiveProgramController::buildBlockTree` output shape.
export interface TodayWorkoutExerciseMuscleEmbed {
  muscle_id: number;
  muscle_name: string | null;
  category_id: number;
  category_name: string | null;
}

// Exercise embed on today blocks — matches `buildBlockTree` output.
export interface TodayWorkoutExerciseEmbed {
  id: number;
  name: string;
  creator: {
    id: number;
    username: string;
  } | null;
  muscles: TodayWorkoutExerciseMuscleEmbed[];
}

/**
 * `POST /active-programs` payload. Dates must be `YYYY-MM-DD`.
 * Source: `StoreActiveProgramRequest::rules()`.
 */
export interface CreateActiveProgramPayload {
  program_commit_id: number;
  start_date: string;
  end_date?: string | null;
  repeat_forever?: boolean;
}

/**
 * `PUT /active-programs/{id}` payload. Only `end_date` and `repeat_forever`
 * are mutable. Source: `UpdateActiveProgramRequest::rules()`.
 */
export interface UpdateActiveProgramPayload {
  end_date?: string | null;
  repeat_forever?: boolean;
}
