import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  WorkoutCommitShowResponseSchema,
  WorkoutBlockSchema,
  WorkoutCommitSchema,
  WorkoutShowResponseSchema,
  WorkoutsListResponseSchema,
  WorkoutCommitsListResponseSchema,
} from "@/lib/types/workoutSchema";
import workoutCommitFixture from "@/test/fixtures/workout-commit.json";
import workoutShowFixture from "@/test/fixtures/workouts/show.public.json";
import workoutsOwnFixture from "@/test/fixtures/workouts/index.own.json";
import workoutsUserPublicFixture from "@/test/fixtures/workouts/index.user-public.json";
import workoutCommitShowFixture from "@/test/fixtures/workouts/commit.show.json";
import workoutCommitsListFixture from "@/test/fixtures/workouts/commits.list.json";
import fullPushNestedCommitShowFixture from "@/test/fixtures/workouts/full-push-nested.commit.show.json";

function parse<S extends z.ZodTypeAny>(schema: S, data: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2)
    );
  }
  return result.data;
}

/**
 * Reaudit 1 Phase 8.2 — canary. The canonical workout-commit fixture is
 * captured from the Laravel backend's wire format
 * (`WorkoutCommitTest.php::test_show_returns_commit_with_full_block_tree`).
 * Parsing it through `WorkoutCommitShowResponseSchema` proves the zod
 * schema agrees with the real wire shape. Any future backend change that
 * breaks this test forces a schema update in the same PR — the Phase 8
 * runtime guard stops H2-style drift from shipping unnoticed.
 */
describe("workoutSchema — captured fixture canary", () => {
  it("parses the canonical workout-commit.json fixture", () => {
    const result = WorkoutCommitShowResponseSchema.safeParse(
      workoutCommitFixture
    );
    if (!result.success) {
      throw new Error(
        "Fixture failed schema validation:\n" +
          JSON.stringify(result.error.issues, null, 2)
      );
    }
    expect(result.data.data.blocks).toHaveLength(1);
    expect(result.data.data.blocks[0].block_type).toBe("straight_set");
    expect(result.data.data.blocks[0].block_type_id).toBe(1);
  });

  it("rejects the old {id, name} block_type shape (H2 regression)", () => {
    const bad = {
      data: {
        ...workoutCommitFixture.data,
        blocks: [
          {
            ...workoutCommitFixture.data.blocks[0],
            block_type: { id: 1, name: "straight_set" },
          },
        ],
      },
    };
    const result = WorkoutCommitShowResponseSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it("WorkoutBlockSchema rejects a missing block_type field", () => {
    const source = workoutCommitFixture.data.blocks[0] as Record<
      string,
      unknown
    >;
    const withoutBlockType: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      if (key !== "block_type") withoutBlockType[key] = source[key];
    }
    const result = WorkoutBlockSchema.safeParse(withoutBlockType);
    expect(result.success).toBe(false);
  });

  it("WorkoutCommitSchema requires id and hash", () => {
    const result = WorkoutCommitSchema.safeParse({
      name: "x",
      message: "y",
      creator: { id: 1, username: "a" },
      parent_commit_id: null,
      merge_parent_commit_id: null,
      blocks: [],
      created_at: "2026-04-08T00:00:00Z",
    });
    expect(result.success).toBe(false);
  });
});

/**
 * Phase A Phase 7 — fixture-parse canaries pulled from the live dev
 * stack by `make capture-fixtures`. Covers the full list/show split for
 * workouts + the commit list/show split introduced in this phase.
 */
describe("workoutSchema — Phase 7 fixture-parse canaries", () => {
  it("WorkoutShowResponseSchema parses /users/:u/workouts/:slug", () => {
    const parsed = parse(
      WorkoutShowResponseSchema,
      workoutShowFixture,
      "/users/fixture_alice/workouts/push-day"
    );
    expect(parsed.data.slug).toBeDefined();
    // Show eager-loads latestTipCommit with full block tree.
    expect(parsed.data.latest_commit).toBeDefined();
    if (parsed.data.latest_commit) {
      expect(Array.isArray(parsed.data.latest_commit.blocks)).toBe(true);
    }
  });

  it("WorkoutsListResponseSchema parses authed /workouts", () => {
    const parsed = parse(
      WorkoutsListResponseSchema,
      workoutsOwnFixture,
      "/workouts (own)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
    // Index does NOT load latestTipCommit, so `latest_commit` is
    // absent via $this->when(relationLoaded(...)).
    expect((parsed.data[0] as unknown as { latest_commit?: unknown }).latest_commit).toBeUndefined();
  });

  it("WorkoutsListResponseSchema parses public /users/:u/workouts", () => {
    const parsed = parse(
      WorkoutsListResponseSchema,
      workoutsUserPublicFixture,
      "/users/fixture_alice/workouts (public)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });

  it("WorkoutCommitShowResponseSchema parses show (with blocks)", () => {
    const parsed = parse(
      WorkoutCommitShowResponseSchema,
      workoutCommitShowFixture,
      "/users/fixture_alice/workouts/push-day/commits/:id"
    );
    expect(Array.isArray(parsed.data.blocks)).toBe(true);
    expect(parsed.data.blocks.length).toBeGreaterThan(0);
  });

  it("WorkoutCommitsListResponseSchema parses list (no blocks)", () => {
    const parsed = parse(
      WorkoutCommitsListResponseSchema,
      workoutCommitsListFixture,
      "/users/fixture_alice/workouts/push-day/commits"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    // Controller does NOT eager-load `blocks` on index → list schema
    // (`WorkoutCommitListItemSchema.omit({blocks})`) pins the absence.
    expect((parsed.data[0] as unknown as { blocks?: unknown }).blocks).toBeUndefined();
    expect(typeof parsed.data[0].hash).toBe("string");
  });

  /**
   * MT-190 contract canary — the commit-show payload now carries
   * `workout_name`, `workout_slug`, and `workout_creator: { id, username }`
   * (gated on `relationLoaded('workout')` in the resource). Until the
   * captured fixture is regenerated via `make capture-fixtures`, hand-build
   * a minimal show payload to fence the parse path. The list-side fixture
   * canary above already proves the omit-them path stays valid (the new
   * fields are `.optional()` on the schema).
   */
  it("WorkoutCommitSchema accepts the MT-190 parent-workout context fields", () => {
    const populated = {
      data: {
        ...workoutCommitShowFixture.data,
        workout_name: "Push Day",
        workout_slug: "push-day",
        workout_creator: { id: 921, username: "fixture_alice" },
      },
    };
    const parsed = parse(
      WorkoutCommitShowResponseSchema,
      populated,
      "/users/.../workouts/.../commits/:id (MT-190 populated)"
    );
    expect(parsed.data.workout_name).toBe("Push Day");
    expect(parsed.data.workout_slug).toBe("push-day");
    expect(parsed.data.workout_creator).toEqual({
      id: 921,
      username: "fixture_alice",
    });
  });

  // Phase 3 (RT-02) depth-invariant canary. The prior fixtures all had
  // a single top-level straight_set block with `children: []` — so the
  // recursive `WorkoutBlockSchema` never saw a non-empty children
  // array and a regression that silently flattened the block tree
  // would have passed. This canary uses the nested-workout fixture
  // where block 1 is a superset with 2 inner blocks, each with an
  // exercise. If the backend ever drops `childBlocks` from the eager
  // load or the Resource stops serialising nested `children`, this
  // fails.
  it("WorkoutCommitShowResponseSchema recurses into nested block children", () => {
    const parsed = parse(
      WorkoutCommitShowResponseSchema,
      fullPushNestedCommitShowFixture,
      "/users/fixture_alice/workouts/full-push-nested/commits/:id"
    );
    expect(parsed.data.blocks.length).toBeGreaterThanOrEqual(3);
    const withChildren = parsed.data.blocks.find((b) => b.children.length > 0);
    expect(withChildren).toBeDefined();
    expect(withChildren!.children.length).toBeGreaterThanOrEqual(2);
    // Each child block still carries a leaf exercise — pins that the
    // recursion continues past the first hop (children-of-children
    // isn't exercised in this fixture; depth 2 is enough to catch a
    // flattening regression).
    for (const child of withChildren!.children) {
      expect(child.exercises.length).toBeGreaterThanOrEqual(1);
    }
  });
});
