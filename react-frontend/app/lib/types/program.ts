// Program types — response types derived from programSchema.ts
// (Phase 8.4). Request-payload types stay hand-written.

export type {
  Program,
  ProgramCommit,
  ProgramCommitListItem,
  ProgramDay,
  ProgramDayItem,
  ProgramDayItemWorkoutCommit,
  WorkoutModifier,
  WorkoutModifierField,
  WorkoutModifierPayload,
} from "./programSchema";

// ── Input types (request payloads) ────────────────────────────────────

/**
 * Per-item input inside a day. References a specific `workout_commit_id`
 * (pinning the workout to a specific version) with optional modifier JSON
 * that delta-modifies fields at read time.
 *
 * - On repo create: `uuid` is omitted (all items are new).
 * - On child commit: existing items send their parent UUID; new items
 *   send `uuid: null`.
 */
export interface ProgramDayItemInput {
  uuid?: string | null;
  workout_commit_id: number;
  workout_modifier_json?: import("./programSchema").WorkoutModifierPayload | null;
}

/**
 * Recursive day input. Rest days have no items. A day without any items
 * is valid (rest day); a program with zero days is NOT valid (Option 3).
 */
export interface ProgramDayInput {
  uuid?: string | null;
  day_index: number;
  is_rest_day: boolean;
  items?: ProgramDayItemInput[];
}

/**
 * Payload for `POST /programs`. Backend requires non-empty `days` (at
 * least one day) per the Option 3 rule.
 */
export interface CreateProgramPayload {
  name: string;
  description: string;
  visibility_type_id: number;
  is_library?: boolean;
  commit_name: string;
  commit_message: string;
  days: ProgramDayInput[];
}

/**
 * Payload for `POST /programs/{id}/commits`. The child-commit endpoint
 * uses `name` + `message` and requires a non-null `parent_commit_id`.
 */
export interface CreateProgramCommitPayload {
  name: string;
  message: string;
  parent_commit_id: number;
  days: ProgramDayInput[];
}
