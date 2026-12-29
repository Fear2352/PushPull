import { describe, it, expect } from "vitest";
import { mapBundleCommitDiff } from "@/components/vcs/CommitDiffPanel";
import type {
  BundleExerciseSnapshot,
  CommitDiff,
  Exercise,
} from "@/lib/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: null,
    creator: { id: 1, username: "tester" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    muscles: [],
    stars_count: 0,
    is_starred: false,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  };
}

function snapshot(uuid: string, ex: Exercise): BundleExerciseSnapshot {
  return { uuid, exercise: ex };
}

describe("mapBundleCommitDiff", () => {
  it("passes through added / removed / unchanged unchanged", () => {
    const ex1 = makeExercise(1, "Bench");
    const ex2 = makeExercise(2, "Squat");
    const ex3 = makeExercise(3, "Deadlift");
    const diff: CommitDiff<BundleExerciseSnapshot> = {
      added: [snapshot("u1", ex1)],
      removed: [snapshot("u2", ex2)],
      modified: [],
      unchanged: [snapshot("u3", ex3)],
    };
    const result = mapBundleCommitDiff(diff);
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.unchanged).toHaveLength(1);
    expect(result.added[0].uuid).toBe("u1");
    expect(result.removed[0].uuid).toBe("u2");
  });

  it("folds 'modified' entries into add+remove pairs (bundles)", () => {
    const ex = makeExercise(1, "Bench");
    const diff: CommitDiff<BundleExerciseSnapshot> = {
      added: [],
      removed: [],
      modified: [snapshot("uM", ex)],
      unchanged: [],
    };
    const result = mapBundleCommitDiff(diff);
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.added[0].uuid).toBe("uM");
    expect(result.removed[0].uuid).toBe("uM");
    expect(result.unchanged).toHaveLength(0);
  });

  it("returns empty arrays when the diff is empty", () => {
    const diff: CommitDiff<BundleExerciseSnapshot> = {
      added: [],
      removed: [],
      modified: [],
      unchanged: [],
    };
    const result = mapBundleCommitDiff(diff);
    expect(result.added).toHaveLength(0);
    expect(result.removed).toHaveLength(0);
    expect(result.unchanged).toHaveLength(0);
  });

  it("does not mutate the input diff arrays", () => {
    const ex1 = makeExercise(1, "Bench");
    const original: CommitDiff<BundleExerciseSnapshot> = {
      added: [snapshot("u1", ex1)],
      removed: [],
      modified: [],
      unchanged: [],
    };
    const result = mapBundleCommitDiff(original);
    result.added.push(snapshot("u2", ex1));
    expect(original.added).toHaveLength(1);
  });
});
