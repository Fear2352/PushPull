import { describe, it, expect } from "vitest";
import {
  MAX_BLOCK_DEPTH,
  adjustDropTargetAfterRemoval,
  blockPickerToInput,
  canAddChildAt,
  canDropNodeAt,
  collectBlockUuids,
  getBlockAtPath,
  getNodeAtPath,
  getSubtreeDepth,
  getTreeMaxDepth,
  insertAt,
  isDropOnSourcePosition,
  makeEmptyBlock,
  makeEmptyExercise,
  moveNode,
  removeAt,
  replaceNodeAtPath,
  validateBlocks,
  workoutBlocksToPicker,
  type BlockChildItem,
  type BlockExerciseItem,
  type BlockPickerItem,
  type DropTarget,
  type ItemPath,
} from "@/components/workouts/blockTree";
import type { Exercise, WorkoutBlock } from "@/lib/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: `${name} description`,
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

function exItem(id: number, name: string): BlockExerciseItem {
  return {
    kind: "exercise",
    uuid: null,
    exercise: makeExercise(id, name),
    target_rep_range_min: 8,
    target_rep_range_max: 12,
  };
}

function blockItem(
  uuid: string | null,
  items: BlockChildItem[] = []
): BlockPickerItem {
  return {
    kind: "block",
    uuid,
    block_type_id: 1,
    sets: 3,
    rest_after_round_seconds: 60,
    items,
  };
}

/**
 * Helper: assert a node at path is an exercise with the given id.
 */
function expectExerciseId(
  blocks: BlockPickerItem[],
  path: ItemPath,
  id: number
) {
  const node = getNodeAtPath(blocks, path);
  expect(node?.kind).toBe("exercise");
  if (node && node.kind === "exercise") {
    expect(node.exercise.id).toBe(id);
  }
}

// ── Path helpers ────────────────────────────────────────────────────────

describe("blockTree — path helpers", () => {
  it("getNodeAtPath returns the block at a top-level path", () => {
    const tree = [blockItem("a"), blockItem("b")];
    expect(getNodeAtPath(tree, [0])?.kind).toBe("block");
    expect((getNodeAtPath(tree, [0]) as BlockPickerItem).uuid).toBe("a");
    expect((getNodeAtPath(tree, [1]) as BlockPickerItem).uuid).toBe("b");
    expect(getNodeAtPath(tree, [2])).toBeNull();
    expect(getNodeAtPath(tree, [])).toBeNull();
  });

  it("getNodeAtPath walks into nested items of mixed kind", () => {
    const tree = [
      blockItem("a", [
        exItem(1, "Ex1"),
        blockItem("a-2", [exItem(2, "Ex2"), blockItem("a-2-1")]),
      ]),
    ];
    expect(getNodeAtPath(tree, [0, 0])?.kind).toBe("exercise");
    expect(getNodeAtPath(tree, [0, 1])?.kind).toBe("block");
    expect(getNodeAtPath(tree, [0, 1, 0])?.kind).toBe("exercise");
    expect(getNodeAtPath(tree, [0, 1, 1])?.kind).toBe("block");
    expect(getNodeAtPath(tree, [0, 1, 2])).toBeNull();
  });

  it("getBlockAtPath returns null if the target is an exercise", () => {
    const tree = [blockItem("a", [exItem(1, "Ex")])];
    expect(getBlockAtPath(tree, [0])?.uuid).toBe("a");
    expect(getBlockAtPath(tree, [0, 0])).toBeNull();
  });

  it("replaceNodeAtPath produces an immutable updated tree", () => {
    const tree = [blockItem("a"), blockItem("b")];
    const next = replaceNodeAtPath(tree, [1], (node) => {
      if (node.kind !== "block") return node;
      return { ...node, sets: 99 };
    });
    expect(next).not.toBe(tree);
    expect(next[0]).toBe(tree[0]);
    expect(next[1]).not.toBe(tree[1]);
    expect(next[1].sets).toBe(99);
    expect(tree[1].sets).toBe(3);
  });

  it("replaceNodeAtPath updates a nested item without mutating siblings", () => {
    const tree = [
      blockItem("a", [exItem(1, "Ex1"), blockItem("a-2")]),
      blockItem("b"),
    ];
    const next = replaceNodeAtPath(tree, [0, 1], (node) => {
      if (node.kind !== "block") return node;
      return { ...node, sets: 7 };
    });
    const updated = next[0].items[1];
    expect(updated.kind).toBe("block");
    if (updated.kind === "block") expect(updated.sets).toBe(7);
    expect(next[0].items[0]).toBe(tree[0].items[0]);
    expect(next[1]).toBe(tree[1]);
  });

  it("removeAt removes a top-level block and returns it", () => {
    const tree = [blockItem("a"), blockItem("b"), blockItem("c")];
    const { next, removed } = removeAt(tree, [1]);
    expect(removed?.kind).toBe("block");
    expect((removed as BlockPickerItem).uuid).toBe("b");
    expect(next.map((b) => b.uuid)).toEqual(["a", "c"]);
  });

  it("removeAt removes a nested item without deleting the parent", () => {
    const tree = [blockItem("a", [exItem(1, "Ex1"), exItem(2, "Ex2")])];
    const { next, removed } = removeAt(tree, [0, 0]);
    expect(removed?.kind).toBe("exercise");
    expect(next[0].items).toHaveLength(1);
    expectExerciseId(next, [0, 0], 2);
  });

  it("removeAt leaves an empty block in place (orphan policy)", () => {
    const tree = [blockItem("a", [exItem(1, "Ex")])];
    const { next } = removeAt(tree, [0, 0]);
    expect(next[0].items).toEqual([]);
    expect(next[0].uuid).toBe("a");
  });

  it("insertAt inserts at a root index", () => {
    const tree = [blockItem("a"), blockItem("c")];
    const target: DropTarget = { kind: "root", index: 1 };
    const next = insertAt(tree, target, blockItem("b"));
    expect(next.map((b) => b.uuid)).toEqual(["a", "b", "c"]);
  });

  it("insertAt clamps out-of-range indices", () => {
    const tree = [blockItem("a")];
    const next = insertAt(
      tree,
      { kind: "root", index: 99 },
      blockItem("b")
    );
    expect(next.map((b) => b.uuid)).toEqual(["a", "b"]);
  });

  it("insertAt into a block-items container appends at the given index", () => {
    const tree = [blockItem("a", [exItem(1, "Ex1")])];
    const target: DropTarget = {
      kind: "block-items",
      blockPath: [0],
      index: 0,
    };
    const next = insertAt(tree, target, exItem(2, "Ex2"));
    expect(next[0].items.map((it) => (it.kind === "exercise" ? it.exercise.id : -1)))
      .toEqual([2, 1]);
  });

  it("insertAt rejects a non-block at the root", () => {
    const tree = [blockItem("a")];
    const next = insertAt(
      tree,
      { kind: "root", index: 0 },
      exItem(1, "Ex")
    );
    expect(next).toBe(tree);
  });
});

// ── moveNode ────────────────────────────────────────────────────────────

describe("blockTree — moveNode", () => {
  it("reorders two items in the same block (source before target)", () => {
    const tree = [
      blockItem("a", [
        exItem(1, "Ex1"),
        exItem(2, "Ex2"),
        exItem(3, "Ex3"),
      ]),
    ];
    const next = moveNode(tree, [0, 0], {
      kind: "block-items",
      blockPath: [0],
      index: 2,
    });
    // arrayMove([1,2,3], 0, 2) = [2,3,1]
    expect(
      next[0].items.map((it) => (it.kind === "exercise" ? it.exercise.id : -1))
    ).toEqual([2, 3, 1]);
  });

  it("reorders two items in the same block (source after target)", () => {
    const tree = [
      blockItem("a", [
        exItem(1, "Ex1"),
        exItem(2, "Ex2"),
        exItem(3, "Ex3"),
      ]),
    ];
    const next = moveNode(tree, [0, 2], {
      kind: "block-items",
      blockPath: [0],
      index: 0,
    });
    // arrayMove([1,2,3], 2, 0) = [3,1,2]
    expect(
      next[0].items.map((it) => (it.kind === "exercise" ? it.exercise.id : -1))
    ).toEqual([3, 1, 2]);
  });

  it("moves an exercise from block A to block B (cross-parent)", () => {
    const tree = [
      blockItem("a", [exItem(1, "Ex1"), exItem(2, "Ex2")]),
      blockItem("b", [exItem(3, "Ex3")]),
    ];
    const next = moveNode(tree, [0, 0], {
      kind: "block-items",
      blockPath: [1],
      index: 1,
    });
    expect(next[0].items).toHaveLength(1);
    expect(next[1].items).toHaveLength(2);
    expectExerciseId(next, [0, 0], 2);
    expectExerciseId(next, [1, 0], 3);
    expectExerciseId(next, [1, 1], 1);
  });

  it("moves a nested block (with its own children) between parents", () => {
    const tree = [
      blockItem("a", [
        blockItem("a-1", [exItem(10, "DeepEx")]),
      ]),
      blockItem("b"),
    ];
    const next = moveNode(tree, [0, 0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(next[0].items).toHaveLength(0);
    expect(next[1].items).toHaveLength(1);
    const moved = next[1].items[0];
    expect(moved.kind).toBe("block");
    if (moved.kind === "block") {
      expect(moved.uuid).toBe("a-1");
      expect(moved.items).toHaveLength(1);
      expectExerciseId(next, [1, 0, 0], 10);
    }
  });

  it("moves a top-level block between root positions", () => {
    const tree = [blockItem("a"), blockItem("b"), blockItem("c")];
    const next = moveNode(tree, [0], { kind: "root", index: 2 });
    // arrayMove[a,b,c]: 0→2 → [b,c,a]
    expect(next.map((b) => b.uuid)).toEqual(["b", "c", "a"]);
  });

  it("no-op when sourcePath is invalid", () => {
    const tree = [blockItem("a")];
    const next = moveNode(tree, [5], { kind: "root", index: 0 });
    expect(next).toBe(tree);
  });

  it("leaves source block empty after moving its only item out", () => {
    const tree = [
      blockItem("a", [exItem(1, "Ex1")]),
      blockItem("b"),
    ];
    const next = moveNode(tree, [0, 0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(next[0].items).toEqual([]);
    expect(next[0].uuid).toBe("a");
    expect(next[1].items).toHaveLength(1);
  });

  // Phase 18.1 (MT-69) regression: drag a root-level block INTO a
  // higher-indexed sibling root block's items list. Before the fix the
  // target blockPath ([1]) went stale once A was removed (the sibling
  // shifted down to [0]) and `insertAt` silently dropped the item.
  it("moves a root block into a higher-indexed sibling block's items", () => {
    const tree = [blockItem("a"), blockItem("b")];
    const next = moveNode(tree, [0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    // After the move: only B remains at the root, and A sits inside B.
    expect(next).toHaveLength(1);
    expect(next[0].uuid).toBe("b");
    expect(next[0].items).toHaveLength(1);
    const nested = next[0].items[0];
    expect(nested.kind).toBe("block");
    if (nested.kind === "block") expect(nested.uuid).toBe("a");
  });

  it("moves a root block into a nested descendant of a higher-indexed sibling", () => {
    const tree = [
      blockItem("a"),
      blockItem("b", [blockItem("b-1")]),
    ];
    // Drop A into b-1's items list. Before the fix, [1, 0] goes stale
    // after A is removed — only [0, 0] (the same b-1, relocated) is
    // reachable.
    const next = moveNode(tree, [0], {
      kind: "block-items",
      blockPath: [1, 0],
      index: 0,
    });
    expect(next).toHaveLength(1);
    expect(next[0].uuid).toBe("b");
    const child = next[0].items[0];
    expect(child.kind).toBe("block");
    if (child.kind === "block") {
      expect(child.uuid).toBe("b-1");
      expect(child.items).toHaveLength(1);
      const moved = child.items[0];
      expect(moved.kind).toBe("block");
      if (moved.kind === "block") expect(moved.uuid).toBe("a");
    }
  });

  it("moves a nested item into a sibling-of-parent's items (ancestor shift)", () => {
    // P = [{A, items: [ex1]}, {B, items: []}]
    // Move ex1 out of A into B. A stays, B gets ex1.
    const tree = [
      blockItem("p", [
        blockItem("a", [exItem(1, "Ex")]),
        blockItem("b"),
      ]),
    ];
    const next = moveNode(tree, [0, 0, 0], {
      kind: "block-items",
      blockPath: [0, 1],
      index: 0,
    });
    expect(next[0].items).toHaveLength(2);
    const a = next[0].items[0];
    const b = next[0].items[1];
    expect(a.kind).toBe("block");
    expect(b.kind).toBe("block");
    if (a.kind === "block") expect(a.items).toHaveLength(0);
    if (b.kind === "block") {
      expect(b.items).toHaveLength(1);
      expectExerciseId(next, [0, 1, 0], 1);
    }
  });

  // Phase 18.1 (MT-69) regression: dropping an item on an invalid
  // target (target path sits inside the source's own subtree) must
  // leave the tree untouched — previously the moveNode guard was
  // missing and the item could be silently lost.
  it("no-op when target sits inside the source's own subtree", () => {
    const tree = [blockItem("a", [blockItem("a-1", [exItem(1, "Ex")])])];
    const next = moveNode(tree, [0], {
      kind: "block-items",
      blockPath: [0, 0],
      index: 0,
    });
    expect(next).toBe(tree);
  });
});

// ── adjustDropTargetAfterRemoval (Phase 18.1) ───────────────────────────

describe("blockTree — adjustDropTargetAfterRemoval", () => {
  it("shifts blockPath when the source sat above the target's container", () => {
    const adjusted = adjustDropTargetAfterRemoval([0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(adjusted).toEqual({ kind: "block-items", blockPath: [0], index: 0 });
  });

  it("leaves blockPath unchanged when the source sat below the target's container", () => {
    const adjusted = adjustDropTargetAfterRemoval([2], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(adjusted).toEqual({ kind: "block-items", blockPath: [1], index: 0 });
  });

  it("shifts a mid-path segment when removal happened at an ancestor container", () => {
    // source at [0, 1, 0] → srcParent [0, 1], srcIdx 0.
    // target at [0, 1, 2]  — same srcParent, target segment 2 > 0 → shift.
    const adjusted = adjustDropTargetAfterRemoval([0, 1, 0], {
      kind: "block-items",
      blockPath: [0, 1, 2],
      index: 0,
    });
    expect(adjusted).toEqual({
      kind: "block-items",
      blockPath: [0, 1, 1],
      index: 0,
    });
  });

  it("never shifts root targets (arrayMove semantics cover same-container)", () => {
    const adjusted = adjustDropTargetAfterRemoval([0], {
      kind: "root",
      index: 2,
    });
    expect(adjusted).toEqual({ kind: "root", index: 2 });
  });

  it("never shifts target.index — only blockPath segments", () => {
    // source at [0] sat above target.blockPath[0]=1, so blockPath shifts.
    // target.index = 5 is untouched (same-container reorder semantics).
    const adjusted = adjustDropTargetAfterRemoval([0], {
      kind: "block-items",
      blockPath: [1],
      index: 5,
    });
    expect(adjusted).toEqual({ kind: "block-items", blockPath: [0], index: 5 });
  });
});

// ── isDropOnSourcePosition (Phase 18.1) ─────────────────────────────────

describe("blockTree — isDropOnSourcePosition", () => {
  it("returns true when target is the source's own slot", () => {
    expect(
      isDropOnSourcePosition([0, 2], {
        kind: "block-items",
        blockPath: [0],
        index: 2,
      })
    ).toBe(true);
  });

  it("returns false when target is the slot immediately below the source (real swap)", () => {
    // Phase B (Workout DnD v2): the previous Phase 18 implementation
    // returned `true` here, on the (incorrect) claim that arrayMove(i,
    // i+1) was a no-op. Active drag onto the adjacent sibling is a real
    // swap: [A, B, C] → drop A onto B → removeAt(0); insertAt(1, A) →
    // [B, A, C]. The "released without intent" case the old +1 arm was
    // catching is now caught by the delta-gate in BlockBuilder's
    // handleDragEnd, not here.
    expect(
      isDropOnSourcePosition([0, 2], {
        kind: "block-items",
        blockPath: [0],
        index: 3,
      })
    ).toBe(false);
  });

  it("returns false when target is in a different container", () => {
    expect(
      isDropOnSourcePosition([0, 2], {
        kind: "block-items",
        blockPath: [1],
        index: 2,
      })
    ).toBe(false);
  });

  it("returns false when target is two slots away in the same container", () => {
    expect(
      isDropOnSourcePosition([0, 2], {
        kind: "block-items",
        blockPath: [0],
        index: 0,
      })
    ).toBe(false);
  });

  it("handles the root-level same-container case", () => {
    expect(
      isDropOnSourcePosition([1], { kind: "root", index: 1 })
    ).toBe(true);
    // Phase B: index === srcIdx + 1 is no longer a noop — it's a real
    // adjacent-sibling swap.
    expect(
      isDropOnSourcePosition([1], { kind: "root", index: 2 })
    ).toBe(false);
    expect(
      isDropOnSourcePosition([1], { kind: "root", index: 0 })
    ).toBe(false);
  });
});

// ── canDropNodeAt ───────────────────────────────────────────────────────

describe("blockTree — canDropNodeAt", () => {
  it("accepts a valid same-container reorder", () => {
    const tree = [
      blockItem("a", [exItem(1, "Ex1"), exItem(2, "Ex2")]),
    ];
    const result = canDropNodeAt(tree, [0, 0], {
      kind: "block-items",
      blockPath: [0],
      index: 1,
    });
    expect(result.ok).toBe(true);
  });

  it("accepts a valid cross-parent move", () => {
    const tree = [
      blockItem("a", [exItem(1, "Ex")]),
      blockItem("b"),
    ];
    const result = canDropNodeAt(tree, [0, 0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(result.ok).toBe(true);
  });

  it("accepts moving a block into an empty block", () => {
    const tree = [blockItem("a", [blockItem("a-1")]), blockItem("b")];
    const result = canDropNodeAt(tree, [0, 0], {
      kind: "block-items",
      blockPath: [1],
      index: 0,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects dropping a block into its own descendant", () => {
    const tree = [
      blockItem("a", [blockItem("a-1", [blockItem("a-1-1")])]),
    ];
    const result = canDropNodeAt(tree, [0], {
      kind: "block-items",
      blockPath: [0, 0],
      index: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/cannot be dropped into itself/i);
    }
  });

  it("rejects dropping a block onto itself (cycle, degenerate)", () => {
    const tree = [blockItem("a", [blockItem("a-1")])];
    const result = canDropNodeAt(tree, [0], {
      kind: "block-items",
      blockPath: [0],
      index: 0,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects depth overflow when moving a subtree into a deep slot", () => {
    // Subtree with depth 3 (block > block > block)
    const subtree = blockItem("deep", [
      blockItem("deep-1", [blockItem("deep-1-1")]),
    ]);
    // Destination chain of depth 8 — dropping subtree there would
    // land deepest leaf at 8 + 3 - 1 = 10 → OK at exactly 10
    //    (depth 10 is still allowed)
    let deepDest: BlockPickerItem = blockItem("leaf");
    for (let i = 0; i < 7; i++) {
      deepDest = blockItem(`wrap-${i}`, [deepDest]);
    }
    // Root [0] depth 1, child [0,0] depth 2, ... leaf at [0,0,0,0,0,0,0,0] depth 8
    const tree = [deepDest, subtree];
    const sourcePath = [1];
    // Path of length 8 points to the deepest descendant.
    const deepPath = [0, 0, 0, 0, 0, 0, 0, 0];
    const block = getBlockAtPath(tree, deepPath);
    expect(block?.uuid).toBe("leaf");

    // Dropping subtree of depth 3 as a child of leaf (depth 8) →
    // deepest descendant would land at depth 8 + 3 = 11 > 10
    const result = canDropNodeAt(tree, sourcePath, {
      kind: "block-items",
      blockPath: deepPath,
      index: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/maximum nesting depth/i);
    }
  });

  it("accepts a depth cascade that lands exactly at MAX_BLOCK_DEPTH", () => {
    // Subtree depth 2 → dropping as child of a depth-8 block →
    // deepest descendant at 8 + 2 = 10 → exactly MAX_BLOCK_DEPTH → OK.
    const subtree = blockItem("sub", [blockItem("sub-1")]);
    let deepDest: BlockPickerItem = blockItem("leaf");
    for (let i = 0; i < 7; i++) {
      deepDest = blockItem(`wrap-${i}`, [deepDest]);
    }
    const tree = [deepDest, subtree];
    const deepPath = [0, 0, 0, 0, 0, 0, 0, 0];
    const result = canDropNodeAt(tree, [1], {
      kind: "block-items",
      blockPath: deepPath,
      index: 0,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects dropping an exercise into the root", () => {
    const tree = [blockItem("a", [exItem(1, "Ex")])];
    const result = canDropNodeAt(tree, [0, 0], { kind: "root", index: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/workout root/i);
    }
  });
});

// ── Depth helpers ───────────────────────────────────────────────────────

describe("blockTree — depth helpers", () => {
  it("getSubtreeDepth returns 1 for an exercise", () => {
    expect(getSubtreeDepth(exItem(1, "Ex"))).toBe(1);
  });

  it("getSubtreeDepth returns 1 for a block with no nested blocks", () => {
    expect(getSubtreeDepth(blockItem("a", [exItem(1, "Ex")]))).toBe(1);
  });

  it("getSubtreeDepth counts nested block layers", () => {
    const tree = blockItem("a", [
      exItem(1, "Ex"),
      blockItem("a-2", [
        blockItem("a-2-1", [blockItem("a-2-1-1")]),
      ]),
    ]);
    // a → a-2 → a-2-1 → a-2-1-1 = 4 levels
    expect(getSubtreeDepth(tree)).toBe(4);
  });

  it("getTreeMaxDepth returns 0 for an empty tree", () => {
    expect(getTreeMaxDepth([])).toBe(0);
  });

  it("getTreeMaxDepth returns the max depth across multiple top-level blocks", () => {
    const tree = [
      blockItem("a"),
      blockItem("b", [blockItem("b-1")]),
      blockItem("c", [blockItem("c-1", [blockItem("c-1-1")])]),
    ];
    expect(getTreeMaxDepth(tree)).toBe(3);
  });

  it("canAddChildAt blocks adding a child past MAX_BLOCK_DEPTH", () => {
    const maxDepthPath: number[] = Array(MAX_BLOCK_DEPTH).fill(0);
    expect(canAddChildAt([], maxDepthPath)).toBe(false);
    expect(canAddChildAt([], maxDepthPath.slice(0, -1))).toBe(true);
    expect(canAddChildAt([], [])).toBe(true);
    expect(canAddChildAt([], [0])).toBe(true);
  });
});

// ── blockPickerToInput — the critical fix ──────────────────────────────

describe("blockTree — blockPickerToInput", () => {
  it("emits exercises with shared order_index (no collisions)", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "b1",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: "e1",
            exercise: makeExercise(1, "Bench"),
            target_rep_range_min: 8,
            target_rep_range_max: 12,
          },
          {
            kind: "exercise",
            uuid: null,
            exercise: makeExercise(2, "Row"),
            target_rep_range_min: 6,
            target_rep_range_max: 10,
          },
        ],
      },
    ];
    const result = blockPickerToInput(value);
    expect(result[0].exercises?.[0].order_index).toBe(0);
    expect(result[0].exercises?.[1].order_index).toBe(1);
    expect(result[0].children).toBeUndefined();
  });

  it("emits children with shared order_index (no collisions) and no exercises", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "p",
        block_type_id: 2,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          blockItem("c1"),
          blockItem("c2"),
        ],
      },
    ];
    const result = blockPickerToInput(value);
    expect(result[0].children?.[0].order_index).toBe(0);
    expect(result[0].children?.[1].order_index).toBe(1);
    expect(result[0].exercises).toBeUndefined();
  });

  it("**CRITICAL** — interleaved [exercise, block, exercise] produces shared sequence with no collisions", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "p",
        block_type_id: 2,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          exItem(1, "First"),
          blockItem("middle", [exItem(10, "Deep")]),
          exItem(2, "Last"),
        ],
      },
    ];
    const result = blockPickerToInput(value);
    const exs = result[0].exercises ?? [];
    const kids = result[0].children ?? [];
    expect(exs.map((e) => e.order_index)).toEqual([0, 2]);
    expect(kids.map((k) => k.order_index)).toEqual([1]);
    // Shared sequence — no duplicates anywhere.
    const all = [
      ...exs.map((e) => e.order_index),
      ...kids.map((k) => k.order_index),
    ];
    expect(new Set(all).size).toBe(all.length);
    // Verify the exercise ids landed where expected.
    expect(exs[0].exercise_id).toBe(1);
    expect(exs[1].exercise_id).toBe(2);
    expect(kids[0].uuid).toBe("middle");
  });

  it("recurses into nested children correctly", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "p",
        block_type_id: 2,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "block",
            uuid: "c",
            block_type_id: 1,
            sets: 2,
            rest_after_round_seconds: 30,
            items: [
              {
                kind: "block",
                uuid: "gc",
                block_type_id: 1,
                sets: 1,
                rest_after_round_seconds: 15,
                items: [exItem(99, "GrandExercise")],
              },
            ],
          },
        ],
      },
    ];
    const result = blockPickerToInput(value);
    expect(result[0].children?.[0].uuid).toBe("c");
    expect(result[0].children?.[0].children?.[0].uuid).toBe("gc");
    expect(
      result[0].children?.[0].children?.[0].exercises?.[0].exercise_id
    ).toBe(99);
  });

  it("preserves existing UUIDs and passes null for new items", () => {
    const value: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: "b1",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: "ex-keep",
            exercise: makeExercise(1, "Keep"),
            target_rep_range_min: 5,
            target_rep_range_max: 10,
          },
          {
            kind: "exercise",
            uuid: null,
            exercise: makeExercise(2, "New"),
            target_rep_range_min: 8,
            target_rep_range_max: 12,
          },
        ],
      },
    ];
    const result = blockPickerToInput(value);
    expect(result[0].uuid).toBe("b1");
    expect(result[0].exercises?.[0].uuid).toBe("ex-keep");
    expect(result[0].exercises?.[1].uuid).toBeNull();
  });
});

// ── workoutBlocksToPicker — the hydration fix ──────────────────────────

describe("blockTree — workoutBlocksToPicker", () => {
  function apiBlock(
    overrides: Partial<WorkoutBlock> = {}
  ): WorkoutBlock {
    return {
      uuid: "x",
      block_type: "straight_set",
      block_type_id: 1,
      sets: 3,
      rest_after_round_seconds: 60,
      order_index: 0,
      children: [],
      exercises: [],
      ...overrides,
    };
  }

  it("hydrates a block with only exercises", () => {
    const api: WorkoutBlock[] = [
      apiBlock({
        uuid: "b1",
        order_index: 0,
        exercises: [
          {
            uuid: "e1",
            exercise: makeExercise(1, "Ex1"),
            order_index: 0,
            target_rep_range_min: 5,
            target_rep_range_max: 10,
          },
          {
            uuid: "e2",
            exercise: makeExercise(2, "Ex2"),
            order_index: 1,
            target_rep_range_min: 8,
            target_rep_range_max: 12,
          },
        ],
      }),
    ];
    const picker = workoutBlocksToPicker(api);
    expect(picker).toHaveLength(1);
    expect(picker[0].items).toHaveLength(2);
    expect(picker[0].items[0].kind).toBe("exercise");
    expect(picker[0].items[1].kind).toBe("exercise");
  });

  it("hydrates a block with only children", () => {
    const child = apiBlock({ uuid: "c1", order_index: 0 });
    const api: WorkoutBlock[] = [
      apiBlock({ uuid: "p", order_index: 0, children: [child] }),
    ];
    const picker = workoutBlocksToPicker(api);
    expect(picker[0].items).toHaveLength(1);
    expect(picker[0].items[0].kind).toBe("block");
  });

  it("**CRITICAL** — merges interleaved {exercises: [@0,@2], children: [@1]} into [exercise, block, exercise]", () => {
    const api: WorkoutBlock[] = [
      apiBlock({
        uuid: "p",
        order_index: 0,
        exercises: [
          {
            uuid: "first",
            exercise: makeExercise(1, "First"),
            order_index: 0,
            target_rep_range_min: 5,
            target_rep_range_max: 8,
          },
          {
            uuid: "last",
            exercise: makeExercise(2, "Last"),
            order_index: 2,
            target_rep_range_min: 10,
            target_rep_range_max: 15,
          },
        ],
        children: [
          apiBlock({
            uuid: "middle",
            order_index: 1,
            block_type: "superset",
            block_type_id: 2,
          }),
        ],
      }),
    ];
    const picker = workoutBlocksToPicker(api);
    const items = picker[0].items;
    expect(items).toHaveLength(3);
    expect(items[0].kind).toBe("exercise");
    expect(items[1].kind).toBe("block");
    expect(items[2].kind).toBe("exercise");
    if (items[0].kind === "exercise") {
      expect(items[0].exercise.id).toBe(1);
    }
    if (items[1].kind === "block") {
      expect(items[1].uuid).toBe("middle");
    }
    if (items[2].kind === "exercise") {
      expect(items[2].exercise.id).toBe(2);
    }
  });

  it("sorts sibling top-level blocks by order_index", () => {
    const api: WorkoutBlock[] = [
      apiBlock({ uuid: "b2", order_index: 1 }),
      apiBlock({ uuid: "b1", order_index: 0 }),
    ];
    const picker = workoutBlocksToPicker(api);
    expect(picker.map((p) => p.uuid)).toEqual(["b1", "b2"]);
  });

  it("**CANARY** — round-trip blockPickerToInput(workoutBlocksToPicker(apiBlocks)) reproduces the wire payload", () => {
    // Interleaved block: exercises at @0 and @2, child at @1.
    const api: WorkoutBlock[] = [
      {
        uuid: "p",
        block_type: "superset",
        block_type_id: 2,
        sets: 3,
        rest_after_round_seconds: 60,
        order_index: 0,
        exercises: [
          {
            uuid: "first",
            exercise: makeExercise(1, "First"),
            order_index: 0,
            target_rep_range_min: 5,
            target_rep_range_max: 8,
          },
          {
            uuid: "last",
            exercise: makeExercise(2, "Last"),
            order_index: 2,
            target_rep_range_min: 10,
            target_rep_range_max: 15,
          },
        ],
        children: [
          {
            uuid: "middle",
            block_type: "straight_set",
            block_type_id: 1,
            sets: 2,
            rest_after_round_seconds: 30,
            order_index: 1,
            exercises: [
              {
                uuid: "deep",
                exercise: makeExercise(3, "DeepEx"),
                order_index: 0,
                target_rep_range_min: 8,
                target_rep_range_max: 12,
              },
            ],
            children: [],
          },
        ],
      },
    ];
    const picker = workoutBlocksToPicker(api);
    const wire = blockPickerToInput(picker);

    expect(wire).toHaveLength(1);
    expect(wire[0].uuid).toBe("p");
    expect(wire[0].order_index).toBe(0);
    // Exercises in the parent land at order_index 0 and 2 (shared seq).
    expect(wire[0].exercises).toHaveLength(2);
    expect(wire[0].exercises?.[0].uuid).toBe("first");
    expect(wire[0].exercises?.[0].order_index).toBe(0);
    expect(wire[0].exercises?.[1].uuid).toBe("last");
    expect(wire[0].exercises?.[1].order_index).toBe(2);
    // Child block lands at order_index 1 (shared seq).
    expect(wire[0].children).toHaveLength(1);
    expect(wire[0].children?.[0].uuid).toBe("middle");
    expect(wire[0].children?.[0].order_index).toBe(1);
    // Deep child's own exercises preserve their sequence.
    expect(wire[0].children?.[0].exercises?.[0].uuid).toBe("deep");
    expect(wire[0].children?.[0].exercises?.[0].order_index).toBe(0);
    // No collisions: union of exercise + children order_index values
    // inside the parent must be unique.
    const parentSeq = [
      ...(wire[0].exercises?.map((e) => e.order_index) ?? []),
      ...(wire[0].children?.map((c) => c.order_index) ?? []),
    ];
    expect(new Set(parentSeq).size).toBe(parentSeq.length);
  });
});

// ── validateBlocks ──────────────────────────────────────────────────────

describe("blockTree — validateBlocks", () => {
  it("rejects an empty list", () => {
    expect(validateBlocks([])).toMatch(/at least one block/i);
  });

  it("rejects a block with no items", () => {
    expect(validateBlocks([blockItem(null)])).toMatch(/is empty/i);
  });

  it("accepts a block with at least one exercise", () => {
    expect(validateBlocks([blockItem(null, [exItem(1, "Ex")])])).toBeNull();
  });

  it("accepts a block with only nested children (children contain exercises)", () => {
    const tree = [
      blockItem(null, [blockItem("c", [exItem(1, "Ex")])]),
    ];
    expect(validateBlocks(tree)).toBeNull();
  });

  it("accepts a block with interleaved exercise + block items", () => {
    const tree = [
      blockItem(null, [
        exItem(1, "First"),
        blockItem("middle", [exItem(2, "Deep")]),
        exItem(3, "Last"),
      ]),
    ];
    expect(validateBlocks(tree)).toBeNull();
  });

  it("rejects min reps > max reps", () => {
    const tree: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: null,
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: null,
            exercise: makeExercise(1, "Squat"),
            target_rep_range_min: 12,
            target_rep_range_max: 5,
          },
        ],
      },
    ];
    expect(validateBlocks(tree)).toMatch(/min reps must be ≤ max reps/i);
  });

  it("rejects negative rep ranges", () => {
    const tree: BlockPickerItem[] = [
      {
        kind: "block",
        uuid: null,
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        items: [
          {
            kind: "exercise",
            uuid: null,
            exercise: makeExercise(1, "Squat"),
            target_rep_range_min: -1,
            target_rep_range_max: 12,
          },
        ],
      },
    ];
    expect(validateBlocks(tree)).toMatch(/non-negative/i);
  });

  it("rejects sets < 1", () => {
    const b = blockItem(null, [exItem(1, "Ex")]);
    b.sets = 0;
    expect(validateBlocks([b])).toMatch(/sets must be at least 1/i);
  });

  it("rejects rest_after_round_seconds < 0", () => {
    const b = blockItem(null, [exItem(1, "Ex")]);
    b.rest_after_round_seconds = -5;
    expect(validateBlocks([b])).toMatch(/rest seconds must be non-negative/i);
  });

  it("rejects a tree exceeding MAX_BLOCK_DEPTH", () => {
    let leaf: BlockPickerItem = blockItem("leaf", [exItem(1, "Ex")]);
    for (let i = 0; i < MAX_BLOCK_DEPTH; i++) {
      leaf = blockItem(`level-${i}`, [leaf]);
    }
    expect(validateBlocks([leaf])).toMatch(/maximum nesting depth/i);
  });

  it("walks into nested children to find errors", () => {
    const tree = [
      blockItem("a", [
        exItem(1, "Ex"),
        blockItem("a-1"), // empty — should be flagged
      ]),
    ];
    expect(validateBlocks(tree)).toMatch(/is empty/i);
  });
});

// ── collectBlockUuids ───────────────────────────────────────────────────

describe("blockTree — collectBlockUuids", () => {
  it("collects every block and exercise uuid recursively", () => {
    const blocks: WorkoutBlock[] = [
      {
        uuid: "b1",
        block_type: "straight_set",
        block_type_id: 1,
        sets: 3,
        rest_after_round_seconds: 60,
        order_index: 0,
        exercises: [
          {
            uuid: "e1",
            exercise: makeExercise(1, "Ex1"),
            order_index: 0,
            target_rep_range_min: 5,
            target_rep_range_max: 10,
          },
          {
            uuid: "e2",
            exercise: makeExercise(2, "Ex2"),
            order_index: 1,
            target_rep_range_min: 5,
            target_rep_range_max: 10,
          },
        ],
        children: [
          {
            uuid: "b2",
            block_type: "straight_set",
            block_type_id: 1,
            sets: 3,
            rest_after_round_seconds: 60,
            order_index: 0,
            exercises: [
              {
                uuid: "e3",
                exercise: makeExercise(3, "Ex3"),
                order_index: 0,
                target_rep_range_min: 5,
                target_rep_range_max: 10,
              },
            ],
            children: [],
          },
        ],
      },
    ];
    const result = collectBlockUuids(blocks);
    expect(result.has("b1")).toBe(true);
    expect(result.has("b2")).toBe(true);
    expect(result.has("e1")).toBe(true);
    expect(result.has("e2")).toBe(true);
    expect(result.has("e3")).toBe(true);
    expect(result.size).toBe(5);
  });
});

// ── Factory helpers ─────────────────────────────────────────────────────

describe("blockTree — factory helpers", () => {
  it("makeEmptyBlock initialises with the provided block_type_id and defaults", () => {
    const b = makeEmptyBlock(7);
    expect(b.kind).toBe("block");
    expect(b.block_type_id).toBe(7);
    expect(b.uuid).toBeNull();
    expect(b.items).toEqual([]);
    expect(b.sets).toBeGreaterThan(0);
    expect(b.rest_after_round_seconds).toBeGreaterThanOrEqual(0);
  });

  it("makeEmptyExercise initialises with the provided exercise reference", () => {
    const ex = makeExercise(42, "Leg Press");
    const item = makeEmptyExercise(ex);
    expect(item.kind).toBe("exercise");
    expect(item.uuid).toBeNull();
    expect(item.exercise).toBe(ex);
    expect(item.target_rep_range_min).toBeLessThanOrEqual(
      item.target_rep_range_max
    );
  });
});
