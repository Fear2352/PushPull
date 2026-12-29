import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import {
  BundleCommitDiff,
  computeBundleDiff,
} from "@/components/vcs/BundleCommitDiff";
import type { BundleExerciseSnapshot, Exercise } from "@/lib/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: `${name} desc`,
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

describe("BundleCommitDiff", () => {
  afterEach(() => cleanup());

  it("renders 'no changes' when added and removed are empty", () => {
    render(
      <BundleCommitDiff
        sections={{ added: [], removed: [], unchanged: [] }}
      />
    );
    expect(screen.getByText(/no changes vs\. the parent commit/i)).toBeInTheDocument();
  });

  it("renders added rows in the right column", () => {
    const ex = makeExercise(1, "Bench Press");
    render(
      <BundleCommitDiff
        sections={{
          added: [snapshot("uuid-new", ex)],
          removed: [],
          unchanged: [],
        }}
      />
    );
    expect(screen.getByLabelText(/added: bench press/i)).toBeInTheDocument();
  });

  it("renders removed rows in the left column", () => {
    const ex = makeExercise(2, "Squat");
    render(
      <BundleCommitDiff
        sections={{
          added: [],
          removed: [snapshot("uuid-old", ex)],
          unchanged: [],
        }}
      />
    );
    expect(screen.getByLabelText(/removed: squat/i)).toBeInTheDocument();
  });

  it("renders unchanged rows in BOTH columns", () => {
    const ex = makeExercise(3, "Deadlift");
    render(
      <BundleCommitDiff
        sections={{
          added: [],
          removed: [],
          unchanged: [snapshot("uuid-stable", ex)],
        }}
      />
    );
    // Two cells with the same name (left + right column).
    const matches = screen.getAllByText("Deadlift");
    expect(matches.length).toBe(2);
  });

  it("renders a soft-deleted exercise snapshot as '[exercise deleted]' without a link (Audit 13 #20 / Audit 22)", () => {
    const deletedStub = {
      id: null as unknown as number,
      name: null as unknown as string,
      slug: null as unknown as string,
      description: null,
      creator: { id: null as unknown as number, username: null as unknown as string },
      visibility_type_id: null as unknown as number,
      visibility: null as unknown as string,
      is_forked: false,
      forked_origin_id: null,
      is_library: false,
      muscles: [],
      stars_count: 0,
      is_starred: false,
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-01T00:00:00Z",
    };
    const { container } = render(
      <BundleCommitDiff
        sections={{
          added: [],
          removed: [snapshot("uuid-removed", deletedStub)],
          unchanged: [],
        }}
      />
    );
    expect(screen.getByText("[exercise deleted]")).toBeInTheDocument();
    expect(screen.getByLabelText(/removed: deleted exercise/i)).toBeInTheDocument();
    // Row is flagged for CSS targeting.
    const cell = container.querySelector('.bundle-diff-cell[data-deleted="true"]');
    expect(cell).not.toBeNull();
  });
});

describe("computeBundleDiff", () => {
  const ex1 = makeExercise(1, "Bench");
  const ex2 = makeExercise(2, "Squat");
  const ex3 = makeExercise(3, "Deadlift");

  it("returns all unchanged when prev and next are identical", () => {
    const prev = [snapshot("u1", ex1), snapshot("u2", ex2)];
    const next = [
      { uuid: "u1", exercise: ex1 },
      { uuid: "u2", exercise: ex2 },
    ];
    const result = computeBundleDiff(prev, next);
    expect(result.added).toHaveLength(0);
    expect(result.removed).toHaveLength(0);
    expect(result.unchanged).toHaveLength(2);
  });

  it("classifies a null-uuid item as added", () => {
    const prev: BundleExerciseSnapshot[] = [];
    const next = [{ uuid: null, exercise: ex1 }];
    const result = computeBundleDiff(prev, next);
    expect(result.added).toHaveLength(1);
    expect(result.added[0].exercise.id).toBe(1);
  });

  it("classifies a missing-from-prev item with new uuid as added", () => {
    const prev: BundleExerciseSnapshot[] = [];
    const next = [{ uuid: "fresh-uuid", exercise: ex1 }];
    const result = computeBundleDiff(prev, next);
    expect(result.added).toHaveLength(1);
  });

  it("classifies a removed item correctly", () => {
    const prev = [snapshot("u1", ex1), snapshot("u2", ex2)];
    const next = [{ uuid: "u1", exercise: ex1 }]; // u2 dropped
    const result = computeBundleDiff(prev, next);
    expect(result.removed).toHaveLength(1);
    expect(result.removed[0].uuid).toBe("u2");
    expect(result.unchanged).toHaveLength(1);
  });

  it("handles a mix: added + removed + unchanged in one diff", () => {
    const prev = [snapshot("u1", ex1), snapshot("u2", ex2)];
    const next = [
      { uuid: "u1", exercise: ex1 }, // unchanged
      { uuid: null, exercise: ex3 }, // added
    ];
    // u2 removed
    const result = computeBundleDiff(prev, next);
    expect(result.unchanged).toHaveLength(1);
    expect(result.unchanged[0].uuid).toBe("u1");
    expect(result.added).toHaveLength(1);
    expect(result.added[0].exercise.id).toBe(3);
    expect(result.removed).toHaveLength(1);
    expect(result.removed[0].uuid).toBe("u2");
  });
});
