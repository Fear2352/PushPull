/**
 * Shared types + helpers for the workout block tree editor.
 *
 * Rewritten 2026-04-08 per `documentation/frontend/workout_block_rework.md`.
 *
 * Core idea: each block holds a single `items: BlockChildItem[]` array
 * that interleaves exercises and nested child blocks in the order they
 * appear to the user. The array position is the shared `order_index`
 * for both kinds — the backend's "child blocks and exercises share the
 * same order_index sequence" invariant
 * (`WorkoutCommitService::resolveBlockTreeRecursive` lines 336–364)
 * is satisfied by construction.
 *
 * The contract for any block-tree editor in this codebase is:
 *   - `value: BlockPickerItem[]`
 *   - `onChange: (next: BlockPickerItem[]) => void`
 *   - `parentUuids?: Set<string>`
 *   - `disabled?: boolean`
 *
 * Root-level lists are always `BlockPickerItem[]` — the wire format has
 * no concept of "bare exercise at the workout root", so the root can
 * only contain blocks. Inside a block, `items` mixes both kinds freely.
 *
 * Helpers exported here:
 *   - Path helpers: `getNodeAtPath`, `getBlockAtPath`, `replaceNodeAtPath`,
 *     `removeAt`, `insertAt`, `moveNode`
 *   - Depth helpers: `getSubtreeDepth`, `getTreeMaxDepth`, `canAddChildAt`,
 *     `canDropNodeAt`
 *   - `blockPickerToInput`    — picker → wire payload (splits into
 *                                exercises[] + children[] with a single
 *                                shared `order_index` counter)
 *   - `workoutBlocksToPicker` — wire → picker (merges the two backend
 *                                arrays into one items list sorted by
 *                                the original `order_index`)
 *   - `validateBlocks`         — client-side validation mirroring the
 *                                backend rules
 *   - `collectBlockUuids`      — recursive UUID set extractor for the
 *                                parentUuids prop
 *   - `humanizeBlockType`      — format the lookup `name` for display
 *   - Factories: `makeEmptyBlock`, `makeEmptyExercise`
 *
 * Constants:
 *   - `MAX_BLOCK_DEPTH = 10`   — mirrors the backend
 *                                `WorkoutCommitService::MAX_BLOCK_DEPTH`
 */

import type {
  Exercise,
  WorkoutBlock,
  WorkoutBlockInput,
  WorkoutBlockExerciseInput,
} from "@/lib/types";

// ── Constants ───────────────────────────────────────────────────────────

/**
 * Maximum nesting depth for the workout block tree. Mirrors the backend
 * `WorkoutCommitService::MAX_BLOCK_DEPTH`. Depth is 1-indexed: top-level
 * blocks are at depth 1, their children at depth 2, etc. The deepest
 * allowed block is at depth `MAX_BLOCK_DEPTH`.
 */
export const MAX_BLOCK_DEPTH = 10;

export const DEFAULT_REPS_MIN = 8;
export const DEFAULT_REPS_MAX = 12;
export const DEFAULT_SETS = 3;
export const DEFAULT_REST_SECONDS = 60;

// ── Picker shapes (discriminated union) ─────────────────────────────────

export interface BlockExerciseItem {
  kind: "exercise";
  uuid: string | null;
  exercise: Exercise;
  target_rep_range_min: number;
  target_rep_range_max: number;
}

export interface BlockPickerItem {
  kind: "block";
  uuid: string | null;
  block_type_id: number;
  sets: number;
  rest_after_round_seconds: number;
  /**
   * A single unified list that interleaves exercises and nested child
   * blocks in the order they appear to the user. The array position
   * becomes the shared `order_index` when serialised to the wire.
   */
  items: BlockChildItem[];
}

export type BlockChildItem = BlockExerciseItem | BlockPickerItem;

// ── Path-based tree helpers ─────────────────────────────────────────────

/**
 * A path walks the tree by indexing into successive `items` arrays.
 *
 *   []        → references the root blocks list itself (not a node)
 *   [0]       → the first top-level block (always a BlockPickerItem)
 *   [0, 2]    → the third item in that block's items list
 *                (could be exercise or block depending on lookup)
 *   [0, 2, 1] → valid only if [0,2] resolves to a block; then items[1]
 *                of that block
 */
export type ItemPath = readonly number[];

/**
 * A drop target describes where an item is being dropped. Either the
 * root blocks list (index within) or a specific block's items list
 * (which block + index within).
 */
export type DropTarget =
  | { kind: "root"; index: number }
  | { kind: "block-items"; blockPath: ItemPath; index: number };

/**
 * Walk a path through the tree and return the matching node (exercise
 * or block), or null if any segment of the path is out of bounds.
 */
export function getNodeAtPath(
  blocks: BlockPickerItem[],
  path: ItemPath
): BlockChildItem | null {
  if (path.length === 0) return null;
  const first: BlockChildItem | undefined = blocks[path[0]];
  if (!first) return null;
  let current: BlockChildItem = first;
  for (let i = 1; i < path.length; i++) {
    if (current.kind !== "block") return null;
    const nextItem: BlockChildItem | undefined = current.items[path[i]];
    if (!nextItem) return null;
    current = nextItem;
  }
  return current;
}

/**
 * Walk a path and return the matching node only if it's a block, else
 * null. Useful when a helper requires the target to be a block (e.g.
 * adding a child inside it).
 */
export function getBlockAtPath(
  blocks: BlockPickerItem[],
  path: ItemPath
): BlockPickerItem | null {
  const node = getNodeAtPath(blocks, path);
  return node && node.kind === "block" ? node : null;
}

/**
 * Return the depth (1-indexed) of a node at a given path.
 * Top-level = 1, first nested level = 2, etc.
 */
export function getDepthFromPath(path: ItemPath): number {
  return path.length;
}

/**
 * Apply an immutable update to the node at `path` and return the new
 * root array. If the path is invalid, returns the original array.
 *
 * The updater must preserve the kind of the node — swapping an
 * exercise for a block (or vice versa) through this helper is not
 * supported.
 */
export function replaceNodeAtPath(
  blocks: BlockPickerItem[],
  path: ItemPath,
  updater: (node: BlockChildItem) => BlockChildItem
): BlockPickerItem[] {
  if (path.length === 0) return blocks;
  if (path.length === 1) {
    const idx = path[0];
    if (idx < 0 || idx >= blocks.length) return blocks;
    return blocks.map((b, i) => {
      if (i !== idx) return b;
      const updated = updater(b);
      // Root-level items must remain blocks.
      return updated.kind === "block" ? updated : b;
    });
  }
  const headIdx = path[0];
  if (headIdx < 0 || headIdx >= blocks.length) return blocks;
  return blocks.map((b, i) => {
    if (i !== headIdx) return b;
    return { ...b, items: walkItems(b.items, path, 1, updater) };
  });
}

function walkItems(
  list: BlockChildItem[],
  path: ItemPath,
  depth: number,
  updater: (node: BlockChildItem) => BlockChildItem
): BlockChildItem[] {
  const idx = path[depth];
  if (idx < 0 || idx >= list.length) return list;
  return list.map((item, i) => {
    if (i !== idx) return item;
    if (depth === path.length - 1) {
      return updater(item);
    }
    if (item.kind !== "block") return item;
    return { ...item, items: walkItems(item.items, path, depth + 1, updater) };
  });
}

/**
 * Remove the node at `path` and return both the new tree and the
 * removed node. Returns `removed: null` if the path was invalid.
 */
export function removeAt(
  blocks: BlockPickerItem[],
  path: ItemPath
): { next: BlockPickerItem[]; removed: BlockChildItem | null } {
  if (path.length === 0) return { next: blocks, removed: null };
  if (path.length === 1) {
    const idx = path[0];
    if (idx < 0 || idx >= blocks.length) return { next: blocks, removed: null };
    return {
      next: blocks.filter((_, i) => i !== idx),
      removed: blocks[idx],
    };
  }
  const parentPath = path.slice(0, -1);
  const removeIdx = path[path.length - 1];
  let removed: BlockChildItem | null = null;
  const next = replaceNodeAtPath(blocks, parentPath, (parent) => {
    if (parent.kind !== "block") return parent;
    if (removeIdx < 0 || removeIdx >= parent.items.length) return parent;
    removed = parent.items[removeIdx];
    return {
      ...parent,
      items: parent.items.filter((_, i) => i !== removeIdx),
    };
  });
  return { next, removed };
}

/**
 * Insert `item` at the given drop target. For `kind: "root"` the item
 * must be a block (root accepts blocks only). For `kind: "block-items"`
 * the item can be either kind.
 *
 * If the target path/index is invalid, returns the original array.
 */
export function insertAt(
  blocks: BlockPickerItem[],
  target: DropTarget,
  item: BlockChildItem
): BlockPickerItem[] {
  if (target.kind === "root") {
    if (item.kind !== "block") return blocks;
    const idx = clampIndex(target.index, blocks.length);
    const next = blocks.slice();
    next.splice(idx, 0, item);
    return next;
  }
  return replaceNodeAtPath(blocks, target.blockPath, (parent) => {
    if (parent.kind !== "block") return parent;
    const idx = clampIndex(target.index, parent.items.length);
    const nextItems = parent.items.slice();
    nextItems.splice(idx, 0, item);
    return { ...parent, items: nextItems };
  });
}

function clampIndex(i: number, length: number): number {
  if (!Number.isFinite(i) || i < 0) return 0;
  if (i > length) return length;
  return i;
}

/**
 * Adjust `target` to account for the structural shift caused by
 * removing the node at `sourcePath`. Only `target.blockPath` segments
 * need adjusting: at each depth where the target descends through the
 * same container the source was removed from AND the target's segment
 * at that depth sat above the removed source, the segment shifts down
 * by 1.
 *
 * `target.index` does NOT get adjusted for same-container moves — the
 * helper uses @dnd-kit's arrayMove semantics where the index refers to
 * the ORIGINAL container position, and `splice(from,1); splice(to,0,x)`
 * already lands at the right place once the source is gone.
 *
 * Exported for unit testing.
 */
export function adjustDropTargetAfterRemoval(
  sourcePath: ItemPath,
  target: DropTarget
): DropTarget {
  if (sourcePath.length === 0) return target;
  const srcParent = sourcePath.slice(0, -1);
  const srcIdx = sourcePath[sourcePath.length - 1];

  // For a root target, only a root-level removal can shift the target
  // index. arrayMove semantics handle the same-parent case, so NO
  // adjustment is needed — the splice-then-splice round-trip works
  // once the source is gone.
  if (target.kind === "root") return target;

  // Walk target.blockPath. At depth `p`, the container holding that
  // segment is target.blockPath.slice(0, p). If that matches srcParent,
  // the source's removal shifts indices in that container.
  let shifted = false;
  const newBlockPath: number[] = target.blockPath.slice();
  for (let p = 0; p < newBlockPath.length; p++) {
    if (srcParent.length !== p) continue;
    let prefixMatches = true;
    for (let k = 0; k < p; k++) {
      if (srcParent[k] !== newBlockPath[k]) {
        prefixMatches = false;
        break;
      }
    }
    if (!prefixMatches) continue;
    if (srcIdx < newBlockPath[p]) {
      newBlockPath[p] = newBlockPath[p] - 1;
      shifted = true;
    }
  }
  if (!shifted) return target;
  return { kind: "block-items", blockPath: newBlockPath, index: target.index };
}

/**
 * Whether `target` lands the source back at its EXACT current slot — a
 * true no-op move the caller should short-circuit (no onChange, no
 * tree mutation). One case only:
 *
 *   - Same container, `target.index === srcIdx` → splice-then-splice
 *     returns the original tree.
 *
 * **Phase B (Workout DnD v2):** the previous `srcIdx + 1` arm was a
 * Phase 18 over-fitted heuristic. The author argued
 * `arrayMove([...], i, i+1)` was a no-op, but that's wrong for the
 * canonical case where the user actively drags A onto its adjacent
 * sibling B: `[A, B, C]` → drop A onto B (target.index=1) →
 * `removeAt(0); insertAt(1, A)` → `[B, A, C]` is a swap, not a noop.
 * The +1 arm broke "swap with adjacent sibling via drag" everywhere
 * the user expected a swap to happen.
 *
 * The legitimate "released without intent" case the +1 arm also
 * accidentally caught — `@dnd-kit` reporting `over = nextSibling` when
 * the user releases on the boundary below the dragged item without
 * moving — is now caught by the delta-gate in `BlockBuilder`'s
 * `handleDragEnd`: if `event.delta` is below the PointerSensor's
 * activation distance, the handler short-circuits to noop before
 * calling `computeDragEndResult`. Active intentional drags always
 * have meaningful delta; mere release-at-origin always has zero delta.
 */
export function isDropOnSourcePosition(
  sourcePath: ItemPath,
  target: DropTarget
): boolean {
  if (sourcePath.length === 0) return false;
  const srcParent = sourcePath.slice(0, -1);
  const srcIdx = sourcePath[sourcePath.length - 1];
  if (target.kind === "root") {
    if (srcParent.length !== 0) return false;
    return target.index === srcIdx;
  }
  if (srcParent.length !== target.blockPath.length) return false;
  for (let k = 0; k < srcParent.length; k++) {
    if (srcParent[k] !== target.blockPath[k]) return false;
  }
  return target.index === srcIdx;
}

/**
 * Move a node from `sourcePath` to the given drop target. Pure:
 * computes the new tree and returns it. If the move would leave the
 * tree invalid (source doesn't exist, etc.) returns the original tree.
 *
 * Semantics follow `arrayMove(items, from, to)`: the dragged item ends
 * up at `target.index` in the destination container, which is
 * equivalent to `splice(source, 1); splice(to, 0, removed)`. No
 * separate index adjustment is needed inside a single container
 * because the remove shrinks it before the insert.
 *
 * Cross-container moves need the target's `blockPath` to be adjusted
 * for the shift caused by the source's removal — without that, a move
 * from e.g. root[0] into root[1]'s items lands at a now-invalid path
 * and the item is silently dropped on the floor. See
 * `adjustDropTargetAfterRemoval` for the shift logic.
 */
export function moveNode(
  blocks: BlockPickerItem[],
  sourcePath: ItemPath,
  target: DropTarget
): BlockPickerItem[] {
  if (sourcePath.length === 0) return blocks;
  const source = getNodeAtPath(blocks, sourcePath);
  if (!source) return blocks;
  // Root restriction: can only drop blocks into the root.
  if (target.kind === "root" && source.kind !== "block") return blocks;

  // Defensive: if target lives inside the source's own subtree, the
  // remove would invalidate the target path. canDropNodeAt's cycle
  // check catches this; we guard here too so a bad call site doesn't
  // silently lose the item.
  if (source.kind === "block" && target.kind === "block-items") {
    if (isPathAncestorOrEqual(sourcePath, target.blockPath)) return blocks;
  }

  const { next: afterRemove, removed } = removeAt(blocks, sourcePath);
  if (!removed) return blocks;

  const adjustedTarget = adjustDropTargetAfterRemoval(sourcePath, target);
  return insertAt(afterRemove, adjustedTarget, removed);
}

// ── Depth measurement ───────────────────────────────────────────────────

/**
 * Compute the maximum depth of the subtree rooted at `node` (1-indexed).
 * A leaf exercise returns 1. A block with no nested child blocks returns
 * 1. A block with one level of nested blocks returns 2. Exercise items
 * inside a block don't count toward depth — only nested blocks do.
 */
export function getSubtreeDepth(node: BlockChildItem): number {
  if (node.kind === "exercise") return 1;
  let max = 1;
  for (const item of node.items) {
    if (item.kind === "block") {
      const d = getSubtreeDepth(item) + 1;
      if (d > max) max = d;
    }
  }
  return max;
}

/**
 * Compute the maximum depth across an entire tree. Returns 0 for an
 * empty root list.
 */
export function getTreeMaxDepth(blocks: BlockPickerItem[]): number {
  if (blocks.length === 0) return 0;
  let max = 0;
  for (const b of blocks) {
    const d = getSubtreeDepth(b);
    if (d > max) max = d;
  }
  return max;
}

/**
 * Whether a new nested child block can be appended inside the block at
 * `parentPath` without exceeding `MAX_BLOCK_DEPTH`. Depth-only check —
 * existing descendants are NOT checked here because an editor would
 * typically offer this button before computing the actual add.
 */
export function canAddChildAt(
  _blocks: BlockPickerItem[],
  parentPath: ItemPath
): boolean {
  const newChildDepth = parentPath.length + 1; // 1-indexed
  return newChildDepth <= MAX_BLOCK_DEPTH;
}

/**
 * Validate whether the node at `sourcePath` can be dropped at `target`.
 * Checks:
 *   - Source exists.
 *   - Target kind accepts source kind (root rejects exercises).
 *   - No cycle (a block cannot be dropped into itself or any descendant
 *     of itself).
 *   - Depth cascade: destinationDepth + sourceSubtreeDepth - 1 <=
 *     MAX_BLOCK_DEPTH.
 *
 * Returns `{ ok: true }` on success, or `{ ok: false, reason }` with a
 * user-facing error message on rejection.
 */
export function canDropNodeAt(
  blocks: BlockPickerItem[],
  sourcePath: ItemPath,
  target: DropTarget
): { ok: true } | { ok: false; reason: string } {
  if (sourcePath.length === 0) {
    return { ok: false, reason: "Invalid source." };
  }
  const source = getNodeAtPath(blocks, sourcePath);
  if (!source) return { ok: false, reason: "Item not found." };

  // Root kind restriction.
  if (target.kind === "root" && source.kind !== "block") {
    return {
      ok: false,
      reason: "Exercises cannot live at the workout root. Drop it into a block.",
    };
  }

  // Cycle: if the source is a block, its target's parent path must not
  // start with the source path. Includes "block dropped into itself".
  if (source.kind === "block") {
    const targetParentPath: ItemPath =
      target.kind === "root" ? [] : target.blockPath;
    if (isPathAncestorOrEqual(sourcePath, targetParentPath)) {
      return {
        ok: false,
        reason: "A block cannot be dropped into itself or one of its descendants.",
      };
    }
  }

  // Depth cascade (only matters when the source is a block).
  if (source.kind === "block") {
    const destinationDepth =
      target.kind === "root" ? 1 : target.blockPath.length + 1;
    const sourceSubtreeDepth = getSubtreeDepth(source);
    // destinationDepth is the depth the source's ROOT would land at.
    // Its deepest descendant would then sit at
    //   destinationDepth + sourceSubtreeDepth - 1.
    const deepestDescendantDepth = destinationDepth + sourceSubtreeDepth - 1;
    if (deepestDescendantDepth > MAX_BLOCK_DEPTH) {
      return {
        ok: false,
        reason: `Dropping here would exceed the maximum nesting depth of ${MAX_BLOCK_DEPTH}.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Whether `ancestor` is a prefix of (or equal to) `candidate`. Used by
 * the cycle check — if the source path prefixes the target's parent
 * path, the target is inside the source's subtree.
 */
function isPathAncestorOrEqual(ancestor: ItemPath, candidate: ItemPath): boolean {
  if (ancestor.length > candidate.length) return false;
  for (let i = 0; i < ancestor.length; i++) {
    if (ancestor[i] !== candidate[i]) return false;
  }
  return true;
}

// ── Payload conversion: picker → wire ───────────────────────────────────

/**
 * Convert the picker's `BlockPickerItem[]` to the wire payload that
 * `createWorkout` / `createWorkoutCommit` / `mergeWorkoutResolve`
 * accept.
 *
 * **Critical invariant**: each block's items list is walked once with
 * a single shared counter `i`. That counter becomes `order_index` for
 * every item in that block — regardless of whether the item ends up in
 * the wire's `exercises[]` array or the `children[]` array. This is
 * the rework's core fix for the "shared order_index sequence" rule
 * enforced at `WorkoutCommitService::resolveBlockTreeRecursive` lines
 * 336–364.
 */
export function blockPickerToInput(
  blocks: BlockPickerItem[]
): WorkoutBlockInput[] {
  return blocks.map((b, topIndex) => {
    const exercises: WorkoutBlockExerciseInput[] = [];
    const children: WorkoutBlockInput[] = [];

    b.items.forEach((item, i) => {
      if (item.kind === "exercise") {
        exercises.push({
          uuid: item.uuid ?? null,
          exercise_id: item.exercise.id,
          order_index: i,
          target_rep_range_min: item.target_rep_range_min,
          target_rep_range_max: item.target_rep_range_max,
        });
      } else {
        // Recurse into the child block. The recursion produces the
        // child's own exercises[] and children[] with their own shared
        // sequence; we overwrite the outer order_index so the child
        // carries its position inside the PARENT's shared sequence.
        const [childInput] = blockPickerToInput([item]);
        children.push({ ...childInput, order_index: i });
      }
    });

    const out: WorkoutBlockInput = {
      uuid: b.uuid ?? null,
      block_type_id: b.block_type_id,
      order_index: topIndex,
      sets: b.sets,
      rest_after_round_seconds: b.rest_after_round_seconds,
    };
    if (exercises.length > 0) out.exercises = exercises;
    if (children.length > 0) out.children = children;
    return out;
  });
}

// ── Hydration: wire → picker ────────────────────────────────────────────

/**
 * Convert the backend's `WorkoutBlock[]` response shape into the
 * picker's `BlockPickerItem[]`. Merges each block's `exercises[]` and
 * `children[]` arrays into one unified items list sorted by the
 * original `order_index` — preserving the exact interleaved sequence
 * the backend stored.
 *
 * Round-trip correctness:
 *   `blockPickerToInput(workoutBlocksToPicker(apiBlocks))`
 * reproduces the logical tree the backend would serialise (modulo
 * UUID normalisation for new items).
 */
export function workoutBlocksToPicker(
  apiBlocks: WorkoutBlock[]
): BlockPickerItem[] {
  return [...apiBlocks]
    .sort((a, b) => a.order_index - b.order_index)
    .map((b) => {
      type Tagged = { order_index: number; item: BlockChildItem };
      const merged: Tagged[] = [];

      for (const ex of b.exercises ?? []) {
        merged.push({
          order_index: ex.order_index,
          item: {
            kind: "exercise",
            uuid: ex.uuid,
            exercise: ex.exercise,
            target_rep_range_min: ex.target_rep_range_min ?? 0,
            target_rep_range_max: ex.target_rep_range_max ?? 0,
          },
        });
      }
      for (const child of b.children ?? []) {
        const [childPicker] = workoutBlocksToPicker([child]);
        merged.push({ order_index: child.order_index, item: childPicker });
      }
      // Stable sort by order_index. Ties fall through in insertion
      // order (exercises first, then children) — tolerant of malformed
      // legacy data.
      merged.sort((a, b2) => a.order_index - b2.order_index);

      return {
        kind: "block",
        uuid: b.uuid,
        block_type_id: b.block_type_id,
        sets: b.sets,
        rest_after_round_seconds: b.rest_after_round_seconds ?? 0,
        items: merged.map((m) => m.item),
      };
    });
}

// ── Validation ──────────────────────────────────────────────────────────

/**
 * Validate the block tree against the backend rules. Returns the first
 * error message found, or null if the tree is valid.
 *
 *   - At least one top-level block
 *   - Every block has at least one item (exercise or nested block)
 *   - Every exercise has min ≤ max reps, both non-negative
 *   - Every block has sets ≥ 1, rest ≥ 0
 *   - Tree depth ≤ MAX_BLOCK_DEPTH
 *
 * Called at save time, not during drag — per product decision, empty
 * blocks are allowed during editing (the user may be rearranging).
 * Cross-reference `workout_block_rework.md` → Edge Cases.
 */
export function validateBlocks(
  blocks: BlockPickerItem[]
): string | null {
  if (blocks.length === 0) {
    return "Add at least one block to the workout.";
  }
  if (getTreeMaxDepth(blocks) > MAX_BLOCK_DEPTH) {
    return `Workout block tree exceeds the maximum nesting depth of ${MAX_BLOCK_DEPTH}.`;
  }

  function walk(
    list: BlockPickerItem[],
    pathLabel: string
  ): string | null {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const here = pathLabel
        ? `${pathLabel} > Block ${i + 1}`
        : `Block ${i + 1}`;

      if (b.items.length === 0) {
        return `${here} is empty. Add at least one exercise or nested block.`;
      }
      if (b.sets < 1) {
        return `${here}: sets must be at least 1.`;
      }
      if (b.rest_after_round_seconds < 0) {
        return `${here}: rest seconds must be non-negative.`;
      }

      const nestedBlocks: BlockPickerItem[] = [];
      for (let j = 0; j < b.items.length; j++) {
        const item = b.items[j];
        if (item.kind === "exercise") {
          if (item.target_rep_range_min > item.target_rep_range_max) {
            return `${here}, item ${j + 1}: min reps must be ≤ max reps.`;
          }
          if (
            item.target_rep_range_min < 0 ||
            item.target_rep_range_max < 0
          ) {
            return `${here}, item ${j + 1}: rep range must be non-negative.`;
          }
        } else {
          nestedBlocks.push(item);
        }
      }
      if (nestedBlocks.length > 0) {
        const childError = walk(nestedBlocks, here);
        if (childError) return childError;
      }
    }
    return null;
  }
  return walk(blocks, "");
}

// ── UUID collection (parentUuids seeding) ───────────────────────────────

/**
 * Walk a backend `WorkoutBlock[]` tree (the API response shape) and
 * collect every block and exercise UUID into a Set. Used by the
 * new-commit page to seed `parentUuids` so the picker badges existing
 * items as "existing" rather than "new".
 */
export function collectBlockUuids(blocks: WorkoutBlock[]): Set<string> {
  const out = new Set<string>();
  function walk(list: WorkoutBlock[]) {
    for (const b of list) {
      out.add(b.uuid);
      for (const ex of b.exercises ?? []) {
        out.add(ex.uuid);
      }
      if (b.children && b.children.length > 0) {
        walk(b.children);
      }
    }
  }
  walk(blocks);
  return out;
}

// ── Misc ────────────────────────────────────────────────────────────────

export function humanizeBlockType(name: string): string {
  return name
    .split("_")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

/**
 * Build a fresh empty block from the lookup defaults. Used by the
 * "Add block" / "Add nested block" affordances.
 */
export function makeEmptyBlock(blockTypeId: number): BlockPickerItem {
  return {
    kind: "block",
    uuid: null,
    block_type_id: blockTypeId,
    sets: DEFAULT_SETS,
    rest_after_round_seconds: DEFAULT_REST_SECONDS,
    items: [],
  };
}

export function makeEmptyExercise(exercise: Exercise): BlockExerciseItem {
  return {
    kind: "exercise",
    uuid: null,
    exercise,
    target_rep_range_min: DEFAULT_REPS_MIN,
    target_rep_range_max: DEFAULT_REPS_MAX,
  };
}
