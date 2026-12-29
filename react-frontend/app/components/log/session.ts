/**
 * Workout log session types + helpers.
 *
 * The `/log/new` page owns a `LogSessionState` that captures:
 *  - Metadata (performed_at, notes, rpe, optional user_active_program_id)
 *  - The list of exercises to log, in the order the user will walk through
 *    them (flattened from the workout commit's recursive block tree)
 *  - Per-exercise set entries (reps / weight_kg / rir)
 *
 * Weight is stored internally in kilograms (the backend's canonical unit).
 * The UI converts to / from the user's preferred display unit via
 * `useWeightUnit().fromKg()` and `toKg()` at the render / submit boundary.
 * Flipping the unit mid-session re-renders the inputs with the converted
 * value automatically — no extra state needed.
 *
 * A session is serialised to IndexedDB as a `WorkoutLog` draft keyed by
 * `workout-log:new:{sessionId}`, where `sessionId` is a timestamp chosen
 * at mount. Multiple concurrent sessions are supported because each gets
 * its own unique key.
 *
 * On save (POST /workout-logs) the full session is sent in one atomic
 * payload via `createWorkoutLog()`. On success the IDB draft is cleared
 * and the user is redirected to `/log/{user_log_index}` (per-user URL contract).
 *
 * Backend source-of-truth:
 *   - `StoreWorkoutLogRequest` (rules for performed_at / rpe / exercises)
 *   - `WorkoutLogController::store` (transaction, exercise insertion)
 *   - `WorkoutLogResource` / `WorkoutExerciseLogResource` (response shapes)
 */

import type {
  WorkoutBlock,
  WorkoutBlockExercise,
  WorkoutCommit,
  WorkoutExerciseLogInput,
} from "@/lib/types";

/** A single logged set within one exercise. */
export interface LogSet {
  /** Client-side stable key for React. Not sent to the backend. */
  rowId: string;
  /**
   * 0-indexed position of this set within the exercise's set list. Matches
   * `exercises.*.set_index` on the backend. Re-computed on submit from
   * array position so holes (e.g. after removing a set mid-list) are
   * always packed.
   */
  setIndex: number;
  /** Reps performed. Null while the field is empty. */
  reps: number | null;
  /** Weight in KILOGRAMS. The SetLogger converts to/from the display unit. */
  weightKg: number | null;
  /** Reps-in-reserve. Null when not tracked. */
  rir: number | null;
}

/** One exercise row in the logging session. */
export interface LogSessionExercise {
  /**
   * 0-indexed position of this exercise within the flattened exercise
   * sequence. Matches `exercises.*.order_index` on the backend. The
   * order is the tree walk of the workout commit (inside-out block
   * tree) — it is the same order the user will physically perform them.
   */
  orderIndex: number;
  /** Stable client-side key (exercise UUID from the commit, or generated). */
  rowId: string;
  /**
   * The UUID of the `workout_block_exercises` row that prescribed this
   * exercise, so analytics / stats can link the log entry back to the
   * source workout. Null for ad-hoc (no workout commit) sessions or
   * when the logged exercise doesn't correspond to a specific block slot.
   */
  workoutBlockExerciseUuid: string | null;
  /** Backend exercise id — the resolving FK. */
  exerciseId: number;
  /** Display-only: exercise name at the time of logging. */
  exerciseName: string;
  /**
   * Label describing which block this exercise came from (e.g. "Block 1 ·
   * Straight set · 3×"). Purely presentational — helps the user see the
   * structure while logging. Empty for ad-hoc exercises.
   */
  contextLabel: string;
  /** Prescribed rep range if the block provides one. */
  targetRepRangeMin: number | null;
  targetRepRangeMax: number | null;
  /**
   * Prescribed set count from the block. Used to seed the initial set
   * rows so the user has N blank rows ready for quick entry.
   */
  targetSetCount: number;
  sets: LogSet[];
}

/** The full draft stored in IndexedDB. */
export interface LogSessionState {
  sessionId: string;
  /** Populated when the session was started from a specific workout commit. */
  workoutId: number | null;
  workoutCommitId: number | null;
  /**
   * Denormalised commit meta so the session UI can render without an
   * extra fetch after an IDB restore. Populated once on session start.
   */
  workoutSnapshot: {
    workoutName: string;
    commitName: string;
    commitHash: string;
  } | null;
  /** Active program this session is tied to (for the today → log flow). */
  userActiveProgramId: number | null;
  /** ISO datetime string. Backend `StoreWorkoutLogRequest` requires `date`. */
  performedAt: string;
  notes: string;
  rpe: number | null;
  exercises: LogSessionExercise[];
}

// ── Helpers ──────────────────────────────────────────────────────────────

/**
 * Flatten a workout commit's recursive block tree into a linear sequence
 * of exercises in the order they should be performed.
 *
 * Walk order: for each top-level block, interleave its `exercises[]` and
 * `children[]` by `order_index` (matching the interleaved-items invariant
 * from `WorkoutCommitService::resolveBlockTreeRecursive`), then recurse
 * into child blocks. The resulting list is what the user will log in
 * order — an AMRAP block with 3 sets emits its exercises once (the user
 * enters 3 sets per exercise in the SetLogger), and a straight-set block
 * with 2 exercises emits both exercises back-to-back.
 *
 * `targetSetCount` for an exercise is the containing block's `sets`
 * value. For nested blocks, the set count is the innermost parent's
 * sets — matching how the user would perform it.
 */
export function flattenWorkoutCommitToLogSession(
  commit: WorkoutCommit,
): LogSessionExercise[] {
  const out: LogSessionExercise[] = [];
  let orderCursor = 0;

  const visit = (block: WorkoutBlock, indexPath: number[]): void => {
    const contextLabel = buildContextLabel(block, indexPath);
    // Interleave exercises and children by order_index (same invariant as
    // `interleaveBlockChildren` in WorkoutCommitContent.tsx).
    const items: Array<
      | { kind: "exercise"; data: WorkoutBlockExercise }
      | { kind: "block"; data: WorkoutBlock }
    > = [];
    for (const ex of block.exercises ?? []) {
      items.push({ kind: "exercise", data: ex });
    }
    for (const ch of block.children ?? []) {
      items.push({ kind: "block", data: ch });
    }
    items.sort((a, b) => a.data.order_index - b.data.order_index);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "exercise") {
        const ex = item.data;
        const name = ex.exercise?.name ?? "Unknown exercise";
        out.push({
          orderIndex: orderCursor++,
          rowId: ex.uuid,
          workoutBlockExerciseUuid: ex.uuid,
          exerciseId: ex.exercise?.id ?? 0,
          exerciseName: name,
          contextLabel,
          targetRepRangeMin: ex.target_rep_range_min,
          targetRepRangeMax: ex.target_rep_range_max,
          targetSetCount: block.sets ?? 1,
          sets: initialSetsFor(block.sets ?? 1),
        });
      } else {
        visit(item.data, [...indexPath, i]);
      }
    }
  };

  const topLevel = [...(commit.blocks ?? [])].sort(
    (a, b) => a.order_index - b.order_index,
  );
  for (let i = 0; i < topLevel.length; i++) {
    visit(topLevel[i], [i]);
  }
  return out;
}

function buildContextLabel(block: WorkoutBlock, indexPath: number[]): string {
  const depth = indexPath.length;
  const position = indexPath[indexPath.length - 1] + 1;
  const prefix = depth === 1 ? `Block ${position}` : `Sub-block ${position}`;
  const kind = block.block_type
    ? humanizeBlockTypeName(block.block_type)
    : "";
  const sets = block.sets ? `${block.sets}×` : "";
  return [prefix, kind, sets].filter(Boolean).join(" · ");
}

function humanizeBlockTypeName(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Seed N empty set rows for a fresh exercise. */
function initialSetsFor(count: number): LogSet[] {
  const clamped = Math.max(1, Math.min(count, 20));
  return Array.from({ length: clamped }, (_, i) => makeEmptySet(i));
}

export function makeEmptySet(setIndex: number): LogSet {
  return {
    rowId: `set-${setIndex}-${Math.random().toString(36).slice(2, 10)}`,
    setIndex,
    reps: null,
    weightKg: null,
    rir: null,
  };
}

/**
 * Build a fresh session starting from a workout commit (can be null for
 * ad-hoc sessions).
 */
export function createLogSession(args: {
  workoutId: number | null;
  workoutCommit: WorkoutCommit | null;
  workoutName: string | null;
  userActiveProgramId: number | null;
  performedAt: string;
}): LogSessionState {
  const sessionId = String(Date.now());
  return {
    sessionId,
    workoutId: args.workoutId,
    workoutCommitId: args.workoutCommit?.id ?? null,
    workoutSnapshot: args.workoutCommit
      ? {
          workoutName: args.workoutName ?? "Untitled workout",
          commitName: args.workoutCommit.name,
          commitHash: args.workoutCommit.hash,
        }
      : null,
    userActiveProgramId: args.userActiveProgramId,
    performedAt: args.performedAt,
    notes: "",
    rpe: null,
    exercises: args.workoutCommit
      ? flattenWorkoutCommitToLogSession(args.workoutCommit)
      : [],
  };
}

/** IDB draft key for a log session. Matches architecture doc convention. */
export function logDraftKey(sessionId: string): string {
  return `workout-log:new:${sessionId}`;
}

/**
 * Extract the session id from a draft key, or null if the key doesn't
 * match the expected shape. Used by the /log page carousel so it can
 * link each restored draft back to `/log/new?session={id}`.
 */
export function sessionIdFromDraftKey(key: string): string | null {
  const match = /^workout-log:new:(.+)$/.exec(key);
  return match ? match[1] : null;
}

// ── Submission ───────────────────────────────────────────────────────────

export interface ValidatedLogSession {
  workoutCommitId: number | null;
  userActiveProgramId: number | null;
  performedAt: string;
  notes: string | null;
  rpe: number | null;
  exercises: WorkoutExerciseLogInput[];
}

export interface LogValidationError {
  path: string;
  message: string;
}

/**
 * Validate a session state and, if valid, produce the wire payload for
 * `POST /workout-logs`.
 *
 * Rules (mirror `StoreWorkoutLogRequest`):
 *   - `performed_at` required
 *   - If `exercises` are present, each set must have non-null reps and
 *     non-negative weight_kg. Empty set rows (both reps and weight null)
 *     are dropped silently so the user can leave blank trailing rows.
 *   - RPE, if set, must be 1..10
 *   - Notes <= 5000 chars
 *
 * Rationale for dropping empty sets: the backend requires reps + weight
 * on every exercise entry. Letting the user pre-seed N rows then only
 * fill M of them is the expected UX; blank rows should not become 0-rep
 * sets and the backend should not be asked to store them.
 */
export function buildLogSubmission(
  state: LogSessionState,
): { ok: true; payload: ValidatedLogSession } | {
  ok: false;
  errors: LogValidationError[];
} {
  const errors: LogValidationError[] = [];

  if (!state.performedAt) {
    errors.push({
      path: "performed_at",
      message: "Please pick a date for this session.",
    });
  }
  if (state.rpe !== null && (state.rpe < 1 || state.rpe > 10)) {
    errors.push({ path: "rpe", message: "RPE must be between 1 and 10." });
  }
  if (state.notes.length > 5000) {
    errors.push({ path: "notes", message: "Notes cannot exceed 5000 characters." });
  }

  const exerciseOut: WorkoutExerciseLogInput[] = [];
  state.exercises.forEach((exercise, exIndex) => {
    const filled = exercise.sets.filter(
      (s) => s.reps !== null || s.weightKg !== null,
    );
    filled.forEach((set, setIdx) => {
      if (set.reps === null) {
        errors.push({
          path: `exercises.${exIndex}.sets.${setIdx}.reps`,
          message: "Enter reps for this set.",
        });
        return;
      }
      if (set.weightKg === null) {
        errors.push({
          path: `exercises.${exIndex}.sets.${setIdx}.weight`,
          message: "Enter weight for this set.",
        });
        return;
      }
      if (set.reps < 0) {
        errors.push({
          path: `exercises.${exIndex}.sets.${setIdx}.reps`,
          message: "Reps cannot be negative.",
        });
        return;
      }
      if (set.weightKg < 0) {
        errors.push({
          path: `exercises.${exIndex}.sets.${setIdx}.weight`,
          message: "Weight cannot be negative.",
        });
        return;
      }
      if (set.rir !== null && set.rir < 0) {
        errors.push({
          path: `exercises.${exIndex}.sets.${setIdx}.rir`,
          message: "RIR cannot be negative.",
        });
        return;
      }
      exerciseOut.push({
        workout_block_exercise_uuid: exercise.workoutBlockExerciseUuid,
        exercise_id: exercise.exerciseId,
        order_index: exercise.orderIndex,
        set_index: setIdx,
        reps: set.reps,
        weight: roundWeightKg(set.weightKg),
        rir: set.rir,
      });
    });
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    payload: {
      workoutCommitId: state.workoutCommitId,
      userActiveProgramId: state.userActiveProgramId,
      performedAt: state.performedAt,
      notes: state.notes.trim() === "" ? null : state.notes,
      rpe: state.rpe,
      exercises: exerciseOut,
    },
  };
}

/** Round weight to 3 decimal places to avoid floating-point noise on save. */
function roundWeightKg(kg: number): number {
  return Math.round(kg * 1000) / 1000;
}

// ── Pure set-list helpers ────────────────────────────────────────────────

export function updateSet(
  session: LogSessionState,
  exerciseIdx: number,
  setIdx: number,
  patch: Partial<Pick<LogSet, "reps" | "weightKg" | "rir">>,
): LogSessionState {
  return {
    ...session,
    exercises: session.exercises.map((ex, i) => {
      if (i !== exerciseIdx) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s, j) => (j === setIdx ? { ...s, ...patch } : s)),
      };
    }),
  };
}

export function addSet(
  session: LogSessionState,
  exerciseIdx: number,
): LogSessionState {
  return {
    ...session,
    exercises: session.exercises.map((ex, i) => {
      if (i !== exerciseIdx) return ex;
      const nextIdx = ex.sets.length;
      return { ...ex, sets: [...ex.sets, makeEmptySet(nextIdx)] };
    }),
  };
}

export function removeSet(
  session: LogSessionState,
  exerciseIdx: number,
  setIdx: number,
): LogSessionState {
  return {
    ...session,
    exercises: session.exercises.map((ex, i) => {
      if (i !== exerciseIdx) return ex;
      const next = ex.sets
        .filter((_, j) => j !== setIdx)
        .map((s, j) => ({ ...s, setIndex: j }));
      return { ...ex, sets: next.length > 0 ? next : [makeEmptySet(0)] };
    }),
  };
}

/** Count the filled (submittable) set rows across the whole session. */
export function countFilledSets(session: LogSessionState): number {
  let n = 0;
  for (const ex of session.exercises) {
    for (const s of ex.sets) {
      if (s.reps !== null && s.weightKg !== null) n += 1;
    }
  }
  return n;
}
