import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { WorkoutCommitContent } from "@/components/workouts/WorkoutCommitContent";
import type { WorkoutCommit, WorkoutBlock } from "@/lib/types";

function makeBlock(
  uuid: string,
  override: Partial<WorkoutBlock> = {}
): WorkoutBlock {
  return {
    uuid,
    block_type: "straight_set",
    block_type_id: 1,
    sets: 3,
    rest_after_round_seconds: 60,
    order_index: 0,
    children: [],
    exercises: [],
    ...override,
  };
}

function makeCommit(
  override: Partial<WorkoutCommit> = {}
): WorkoutCommit {
  return {
    id: 42,
    name: "Initial commit",
    message: "First version",
    hash: "abc1234567890",
    parent_commit_id: null,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "tester" },
    blocks: [],
    created_at: "2026-04-08T00:00:00Z",
    ...override,
  };
}

describe("WorkoutCommitContent", () => {
  afterEach(() => cleanup());

  it("renders an empty-state note when the commit has no blocks", () => {
    render(<WorkoutCommitContent commit={makeCommit({ blocks: [] })} />);
    expect(screen.getByText(/no blocks/i)).toBeInTheDocument();
  });

  it("renders a flat list of top-level blocks with their type label", () => {
    const commit = makeCommit({
      blocks: [
        makeBlock("b1", { order_index: 0 }),
        makeBlock("b2", {
          order_index: 1,
          block_type: "superset",
          block_type_id: 2,
        }),
      ],
    });
    render(<WorkoutCommitContent commit={commit} />);
    expect(screen.getByText("Block 1")).toBeInTheDocument();
    expect(screen.getByText("Block 2")).toBeInTheDocument();
    expect(screen.getByText(/straight set/i)).toBeInTheDocument();
    expect(screen.getByText(/superset/i)).toBeInTheDocument();
  });

  it("renders an exercise within a block with its rep range", () => {
    const commit = makeCommit({
      blocks: [
        makeBlock("b1", {
          exercises: [
            {
              uuid: "e1",
              exercise: {
                id: 1,
                name: "Squat",
                slug: "squat",
                description: "Squat description",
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
              },
              order_index: 0,
              target_rep_range_min: 5,
              target_rep_range_max: 8,
            },
          ],
        }),
      ],
    });
    render(<WorkoutCommitContent commit={commit} />);
    expect(screen.getByText("Squat")).toBeInTheDocument();
    expect(screen.getByText(/5–8 reps/)).toBeInTheDocument();
  });

  it("renders nested children with the sub-block label", () => {
    const child = makeBlock("c1", {
      block_type: "circuit",
      block_type_id: 1,
      order_index: 0,
    });
    const parent = makeBlock("p1", {
      block_type: "superset",
      block_type_id: 2,
      order_index: 0,
      children: [child],
    });
    render(
      <WorkoutCommitContent commit={makeCommit({ blocks: [parent] })} />
    );
    expect(screen.getByText("Block 1")).toBeInTheDocument();
    expect(screen.getByText("Sub-block 1")).toBeInTheDocument();
    expect(screen.getByText(/circuit/i)).toBeInTheDocument();
  });

  it("renders a soft-deleted exercise as a muted '[exercise deleted]' placeholder with no link (Audit 13 #20 / Audit 22)", () => {
    // Backend simulates the soft-delete scenario: the ExerciseResource is
    // constructed from a null Eloquent relationship, so every field comes
    // through as null via PHP's `__get` fallthrough.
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
    const commit = makeCommit({
      blocks: [
        makeBlock("b1", {
          exercises: [
            {
              uuid: "e1",
              exercise: deletedStub,
              order_index: 0,
              target_rep_range_min: 5,
              target_rep_range_max: 8,
            },
          ],
        }),
      ],
    });
    const { container } = render(<WorkoutCommitContent commit={commit} />);
    // The placeholder text appears.
    expect(screen.getByText("[exercise deleted]")).toBeInTheDocument();
    // There is no link to /library/exercises/null.
    expect(container.querySelector('a[href*="/library/exercises/"]')).toBeNull();
    // The row is flagged with the data attribute for CSS targeting.
    const row = container.querySelector('.workout-content-exercise[data-deleted="true"]');
    expect(row).not.toBeNull();
    // Rep range still renders (it's intrinsic to the slot, not the exercise).
    expect(screen.getByText(/5–8 reps/)).toBeInTheDocument();
  });

  it("**CANARY** — interleaved {exercises:[@0,@2], children:[@1]} renders as [exercise, block, exercise] in DOM order", () => {
    const commit = makeCommit({
      blocks: [
        makeBlock("p1", {
          order_index: 0,
          exercises: [
            {
              uuid: "first",
              exercise: {
                id: 10,
                name: "First",
                slug: "first",
                description: "First exercise",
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
              },
              order_index: 0,
              target_rep_range_min: 5,
              target_rep_range_max: 8,
            },
            {
              uuid: "last",
              exercise: {
                id: 11,
                name: "Last",
                slug: "last",
                description: "Last exercise",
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
              },
              order_index: 2,
              target_rep_range_min: 10,
              target_rep_range_max: 15,
            },
          ],
          children: [
            makeBlock("middle", {
              order_index: 1,
              block_type: "superset",
              block_type_id: 2,
            }),
          ],
        }),
      ],
    });
    const { container } = render(<WorkoutCommitContent commit={commit} />);
    // The parent block's items list holds three direct children in
    // the displayed order.
    const itemsList = container.querySelector(".workout-content-items");
    expect(itemsList).not.toBeNull();
    const directChildren = Array.from(itemsList!.children);
    expect(directChildren).toHaveLength(3);
    expect(directChildren[0]).toHaveTextContent("First");
    // directChildren[1] is the sub-block
    expect(directChildren[1]).toHaveTextContent("Sub-block");
    expect(directChildren[1]).toHaveTextContent(/superset/i);
    expect(directChildren[2]).toHaveTextContent("Last");
  });
});
