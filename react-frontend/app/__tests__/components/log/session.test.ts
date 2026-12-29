import { describe, expect, it } from "vitest";
import {
  addSet,
  buildLogSubmission,
  countFilledSets,
  createLogSession,
  flattenWorkoutCommitToLogSession,
  logDraftKey,
  removeSet,
  sessionIdFromDraftKey,
  updateSet,
} from "@/components/log/session";
import type { LogSessionState } from "@/components/log/session";
import type { WorkoutCommit } from "@/lib/types";

function makeCommit(): WorkoutCommit {
  return {
    id: 1,
    name: "Initial commit",
    message: "First version",
    hash: "abc1234",
    parent_commit_id: null,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "alice" },
    created_at: "2026-04-08T00:00:00Z",
    blocks: [
      {
        uuid: "block-1",
        block_type: "straight_set",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        order_index: 0,
        exercises: [
          {
            uuid: "ex-a",
            exercise: {
              id: 1,
              name: "Bench Press",
              slug: "bench-press",
              description: null,
              creator: { id: 1, username: "alice" },
              visibility_type_id: 1,
              visibility: "public",
              is_library: true,
              is_forked: false,
              forked_origin_id: null,
              stars_count: 0,
              is_starred: false,
              created_at: "",
              updated_at: "",
              muscles: [],
            },
            order_index: 0,
            target_rep_range_min: 8,
            target_rep_range_max: 12,
          },
          {
            uuid: "ex-b",
            exercise: {
              id: 2,
              name: "Overhead Press",
              slug: "overhead-press",
              description: null,
              creator: { id: 1, username: "alice" },
              visibility_type_id: 1,
              visibility: "public",
              is_library: true,
              is_forked: false,
              forked_origin_id: null,
              stars_count: 0,
              is_starred: false,
              created_at: "",
              updated_at: "",
              muscles: [],
            },
            order_index: 2,
            target_rep_range_min: 6,
            target_rep_range_max: 10,
          },
        ],
        children: [
          {
            uuid: "block-2",
            block_type: "superset",
            block_type_id: 2,
            sets: 2,
            rest_after_round_seconds: 45,
            order_index: 1,
            exercises: [
              {
                uuid: "ex-c",
                exercise: {
                  id: 3,
                  name: "Dumbbell Row",
                  slug: "dumbbell-row",
                  description: null,
                  creator: { id: 1, username: "alice" },
                  visibility_type_id: 1,
                  visibility: "public",
                  is_library: true,
                  is_forked: false,
                  forked_origin_id: null,
                  stars_count: 0,
                  is_starred: false,
                  created_at: "",
                  updated_at: "",
                  muscles: [],
                },
                order_index: 0,
                target_rep_range_min: 10,
                target_rep_range_max: 12,
              },
            ],
            children: [],
          },
        ],
      },
    ],
  };
}

describe("flattenWorkoutCommitToLogSession", () => {
  it("interleaves exercises and nested blocks by order_index", () => {
    const commit = makeCommit();
    const flat = flattenWorkoutCommitToLogSession(commit);
    // order: ex-a (idx 0), block-2.ex-c (idx 1), ex-b (idx 2)
    expect(flat.map((e) => e.exerciseName)).toEqual([
      "Bench Press",
      "Dumbbell Row",
      "Overhead Press",
    ]);
    expect(flat.map((e) => e.orderIndex)).toEqual([0, 1, 2]);
  });

  it("uses the containing block's set count to seed initial sets", () => {
    const flat = flattenWorkoutCommitToLogSession(makeCommit());
    // Bench Press is in the top-level block with 3 sets
    expect(flat[0].sets).toHaveLength(3);
    // Dumbbell Row is inside the nested superset with 2 sets
    expect(flat[1].sets).toHaveLength(2);
    // Overhead Press is in the top-level block with 3 sets
    expect(flat[2].sets).toHaveLength(3);
  });

  it("copies target rep range from the block exercise", () => {
    const flat = flattenWorkoutCommitToLogSession(makeCommit());
    expect(flat[0].targetRepRangeMin).toBe(8);
    expect(flat[0].targetRepRangeMax).toBe(12);
    expect(flat[1].targetRepRangeMin).toBe(10);
    expect(flat[1].targetRepRangeMax).toBe(12);
  });
});

describe("createLogSession", () => {
  it("creates an empty session when no workout is provided", () => {
    const session = createLogSession({
      workoutId: null,
      workoutCommit: null,
      workoutName: null,
      userActiveProgramId: null,
      performedAt: "2026-04-08T12:00:00Z",
    });
    expect(session.exercises).toEqual([]);
    expect(session.workoutCommitId).toBeNull();
    expect(session.workoutSnapshot).toBeNull();
    expect(session.notes).toBe("");
    expect(session.rpe).toBeNull();
    expect(session.performedAt).toBe("2026-04-08T12:00:00Z");
  });

  it("populates workout snapshot and flattened exercises from a commit", () => {
    const session = createLogSession({
      workoutId: 42,
      workoutCommit: makeCommit(),
      workoutName: "Push Day",
      userActiveProgramId: null,
      performedAt: "2026-04-08T12:00:00Z",
    });
    expect(session.workoutId).toBe(42);
    expect(session.workoutCommitId).toBe(1);
    expect(session.workoutSnapshot).toEqual({
      workoutName: "Push Day",
      commitName: "Initial commit",
      commitHash: "abc1234",
    });
    expect(session.exercises).toHaveLength(3);
  });
});

describe("set helpers", () => {
  function blankSession(): LogSessionState {
    return createLogSession({
      workoutId: 1,
      workoutCommit: makeCommit(),
      workoutName: "Push Day",
      userActiveProgramId: null,
      performedAt: "2026-04-08T12:00:00Z",
    });
  }

  it("updateSet patches reps / weight / rir immutably", () => {
    const s = blankSession();
    const next = updateSet(s, 0, 0, { reps: 10, weightKg: 80, rir: 2 });
    expect(next.exercises[0].sets[0].reps).toBe(10);
    expect(next.exercises[0].sets[0].weightKg).toBe(80);
    expect(next.exercises[0].sets[0].rir).toBe(2);
    // original unchanged
    expect(s.exercises[0].sets[0].reps).toBeNull();
  });

  it("addSet appends a new blank set", () => {
    const s = blankSession();
    const next = addSet(s, 0);
    expect(next.exercises[0].sets).toHaveLength(4);
    expect(next.exercises[0].sets[3].setIndex).toBe(3);
    expect(next.exercises[0].sets[3].reps).toBeNull();
  });

  it("removeSet drops a row and re-packs setIndex values", () => {
    const s = blankSession();
    const filled = updateSet(s, 0, 1, { reps: 8, weightKg: 85 });
    const next = removeSet(filled, 0, 0);
    expect(next.exercises[0].sets).toHaveLength(2);
    // the remaining previously-[1] row gets index 0 now
    expect(next.exercises[0].sets[0].setIndex).toBe(0);
    expect(next.exercises[0].sets[0].reps).toBe(8);
    expect(next.exercises[0].sets[1].setIndex).toBe(1);
  });

  it("removeSet on the last set leaves one blank row behind", () => {
    const s = blankSession();
    // Drop all sets for exercise 0 (starts with 3)
    let cur = removeSet(s, 0, 0);
    cur = removeSet(cur, 0, 0);
    cur = removeSet(cur, 0, 0);
    // should still have one blank row
    expect(cur.exercises[0].sets).toHaveLength(1);
    expect(cur.exercises[0].sets[0].reps).toBeNull();
    expect(cur.exercises[0].sets[0].setIndex).toBe(0);
  });
});

describe("buildLogSubmission", () => {
  function blankSession(): LogSessionState {
    return createLogSession({
      workoutId: 1,
      workoutCommit: makeCommit(),
      workoutName: "Push Day",
      userActiveProgramId: null,
      performedAt: "2026-04-08T12:00:00Z",
    });
  }

  it("requires a performed_at date", () => {
    const s = { ...blankSession(), performedAt: "" };
    const result = buildLogSubmission(s);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path === "performed_at")).toBe(true);
    }
  });

  it("rejects out-of-range RPE", () => {
    const s = { ...blankSession(), rpe: 11 };
    const result = buildLogSubmission(s);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.path === "rpe")).toBe(true);
    }
  });

  it("drops completely empty set rows and packs set_index", () => {
    let s = blankSession();
    // Fill set 0 and set 2 on exercise 0, leaving set 1 empty
    s = updateSet(s, 0, 0, { reps: 10, weightKg: 80 });
    s = updateSet(s, 0, 2, { reps: 8, weightKg: 85 });
    // Fill one set on exercise 1
    s = updateSet(s, 1, 0, { reps: 12, weightKg: 40 });
    const result = buildLogSubmission(s);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const ex0 = result.payload.exercises.filter(
        (e) => e.exercise_id === 1,
      );
      // Only 2 filled sets (row 0 and row 2)
      expect(ex0).toHaveLength(2);
      // set_index is packed from 0, not the original indices
      expect(ex0[0].set_index).toBe(0);
      expect(ex0[0].reps).toBe(10);
      expect(ex0[1].set_index).toBe(1);
      expect(ex0[1].reps).toBe(8);
      // ex 1 row
      const ex1 = result.payload.exercises.find((e) => e.exercise_id === 3);
      expect(ex1?.reps).toBe(12);
    }
  });

  it("rejects a set with reps filled but no weight", () => {
    let s = blankSession();
    s = updateSet(s, 0, 0, { reps: 10 });
    const result = buildLogSubmission(s);
    expect(result.ok).toBe(false);
  });

  it("passes weight_kg through as a kg number", () => {
    let s = blankSession();
    s = updateSet(s, 0, 0, { reps: 10, weightKg: 82.5 });
    const result = buildLogSubmission(s);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.exercises[0].weight).toBe(82.5);
    }
  });

  it("preserves workout_block_exercise_uuid on the wire payload", () => {
    let s = blankSession();
    s = updateSet(s, 0, 0, { reps: 10, weightKg: 80 });
    const result = buildLogSubmission(s);
    if (result.ok) {
      expect(result.payload.exercises[0].workout_block_exercise_uuid).toBe(
        "ex-a",
      );
    }
  });
});

describe("countFilledSets", () => {
  it("counts only rows with both reps and weight filled", () => {
    let s = createLogSession({
      workoutId: 1,
      workoutCommit: makeCommit(),
      workoutName: "Push Day",
      userActiveProgramId: null,
      performedAt: "2026-04-08T12:00:00Z",
    });
    expect(countFilledSets(s)).toBe(0);
    s = updateSet(s, 0, 0, { reps: 10, weightKg: 80 });
    expect(countFilledSets(s)).toBe(1);
    s = updateSet(s, 0, 1, { reps: 10 });
    // still 1 — missing weight
    expect(countFilledSets(s)).toBe(1);
    s = updateSet(s, 0, 1, { weightKg: 80 });
    expect(countFilledSets(s)).toBe(2);
  });
});

describe("logDraftKey / sessionIdFromDraftKey", () => {
  it("round-trips a session id through the key format", () => {
    const key = logDraftKey("1711234567");
    expect(key).toBe("workout-log:new:1711234567");
    expect(sessionIdFromDraftKey(key)).toBe("1711234567");
  });

  it("returns null for unrelated keys", () => {
    expect(sessionIdFromDraftKey("commit-edit:bundles:42")).toBeNull();
  });
});
