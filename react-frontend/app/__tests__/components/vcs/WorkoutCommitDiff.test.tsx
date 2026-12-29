import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import {
  WorkoutCommitDiff,
  mapWorkoutCommitDiff,
  type WorkoutDiffSections,
} from "@/components/vcs/WorkoutCommitDiff";
import type {
  WorkoutBlockDiffEntry,
  WorkoutBlockExerciseDiffEntry,
  WorkoutCommitDiffResponse,
} from "@/lib/types";

function blockEntry(
  uuid: string,
  overrides: Partial<WorkoutBlockDiffEntry> = {}
): WorkoutBlockDiffEntry {
  return {
    uuid,
    block_type_id: 1,
    parent_block_uuid: null,
    order_index: 0,
    sets: 3,
    rest_after_round_seconds: 60,
    ...overrides,
  };
}

function exerciseEntry(
  uuid: string,
  overrides: Partial<WorkoutBlockExerciseDiffEntry> = {}
): WorkoutBlockExerciseDiffEntry {
  return {
    uuid,
    exercise_id: 1,
    parent_block_uuid: "parent-uuid",
    order_index: 0,
    target_rep_range_min: 8,
    target_rep_range_max: 12,
    ...overrides,
  };
}

function emptySections(): WorkoutDiffSections {
  return {
    blocks: { added: [], removed: [], modified: [], unchanged: [] },
    exercises: { added: [], removed: [], modified: [], unchanged: [] },
  };
}

describe("WorkoutCommitDiff", () => {
  afterEach(() => cleanup());

  it("renders 'no changes' when every section is empty", () => {
    render(<WorkoutCommitDiff sections={emptySections()} />);
    expect(
      screen.getByText(/no changes vs\. the parent commit/i)
    ).toBeInTheDocument();
  });

  it("renders an added block in the right column only", () => {
    const sections = emptySections();
    sections.blocks.added = [blockEntry("uuid-add")];
    render(<WorkoutCommitDiff sections={sections} />);
    expect(screen.getByText(/block changes/i)).toBeInTheDocument();
    // Cell label: "Block" followed by the 6-char uuid prefix.
    expect(screen.getByText(/uuid-a/)).toBeInTheDocument();
  });

  it("renders a removed block in the left column only", () => {
    const sections = emptySections();
    sections.blocks.removed = [blockEntry("uuid-rm")];
    render(<WorkoutCommitDiff sections={sections} />);
    expect(screen.getByText(/block changes/i)).toBeInTheDocument();
    expect(screen.getByText(/uuid-r/)).toBeInTheDocument();
  });

  it("renders a modified block in BOTH columns with a 'modified' marker", () => {
    const sections = emptySections();
    sections.blocks.modified = [
      {
        uuid: "uuid-mod",
        from: {
          block_type_id: 1,
          parent_block_uuid: null,
          order_index: 0,
          sets: 3,
          rest_after_round_seconds: 60,
        },
        to: {
          block_type_id: 1,
          parent_block_uuid: null,
          order_index: 0,
          sets: 5,
          rest_after_round_seconds: 90,
        },
      },
    ];
    render(<WorkoutCommitDiff sections={sections} />);
    // Two cells render the same uuid prefix (left + right column).
    const matches = screen.getAllByText(/uuid-m/);
    expect(matches.length).toBe(2);
    // Source side: 3 sets, target side: 5 sets.
    expect(screen.getByText(/3 × sets/)).toBeInTheDocument();
    expect(screen.getByText(/5 × sets/)).toBeInTheDocument();
  });

  it("renders BOTH blocks and exercises sub-sections when both have changes", () => {
    const sections = emptySections();
    sections.blocks.added = [blockEntry("block-added")];
    sections.exercises.added = [exerciseEntry("ex-added")];
    render(<WorkoutCommitDiff sections={sections} />);
    expect(screen.getByText(/block changes/i)).toBeInTheDocument();
    expect(screen.getByText(/exercise changes/i)).toBeInTheDocument();
    expect(screen.getByText(/exercise #1/i)).toBeInTheDocument();
  });
});

describe("mapWorkoutCommitDiff", () => {
  it("preserves the nested blocks + exercises shape", () => {
    const backend: WorkoutCommitDiffResponse = {
      source_commit_id: 1,
      target_commit_id: 2,
      blocks: {
        added: [blockEntry("b1")],
        removed: [blockEntry("b2")],
        modified: [],
        unchanged: [blockEntry("b3")],
      },
      exercises: {
        added: [exerciseEntry("e1")],
        removed: [],
        modified: [],
        unchanged: [],
      },
    };
    const result = mapWorkoutCommitDiff(backend);
    expect(result.blocks.added).toHaveLength(1);
    expect(result.blocks.removed).toHaveLength(1);
    expect(result.blocks.unchanged).toHaveLength(1);
    expect(result.exercises.added).toHaveLength(1);
  });

  it("does not mutate the input arrays", () => {
    const backend: WorkoutCommitDiffResponse = {
      source_commit_id: 1,
      target_commit_id: 2,
      blocks: {
        added: [blockEntry("b")],
        removed: [],
        modified: [],
        unchanged: [],
      },
      exercises: {
        added: [],
        removed: [],
        modified: [],
        unchanged: [],
      },
    };
    const before = [...backend.blocks.added];
    const result = mapWorkoutCommitDiff(backend);
    result.blocks.added.push(blockEntry("extra"));
    expect(backend.blocks.added).toEqual(before);
  });
});
