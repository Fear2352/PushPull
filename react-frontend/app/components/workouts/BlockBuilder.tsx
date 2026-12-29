"use client";

import { useCallback, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { useBlockTypes } from "@/lib/hooks/useLookups";
import { useExercisePickerFilters } from "@/lib/hooks/useExercisePickerFilters";
import type { BlockType, Exercise } from "@/lib/types";
import { BlockTypePicker } from "./BlockTypePicker";
import {
  MAX_BLOCK_DEPTH,
  canAddChildAt,
  canDropNodeAt,
  getNodeAtPath,
  humanizeBlockType,
  isDropOnSourcePosition,
  makeEmptyBlock,
  makeEmptyExercise,
  moveNode,
  removeAt,
  replaceNodeAtPath,
  type BlockChildItem,
  type BlockExerciseItem,
  type BlockPickerItem,
  type DropTarget,
  type ItemPath,
} from "./blockTree";

/**
 * Phase 14 (rework) recursive workout block builder.
 *
 * Implements the data model specified in
 * `documentation/frontend/workout_block_rework.md`:
 *
 *   - One unified `items: BlockChildItem[]` per block that interleaves
 *     exercises and nested child blocks. Array position IS the shared
 *     `order_index` — satisfying the backend's
 *     `WorkoutCommitService::resolveBlockTreeRecursive` invariant by
 *     construction.
 *   - One `DndContext` at the root; one `SortableContext` per container
 *     (root list + each block's items list).
 *   - Cross-parent drag supported. Cycle, depth-cascade, and
 *     root-kind-restriction checks run in `canDropNodeAt` before every
 *     move; rejections surface as toasts without modifying the tree.
 *   - Empty blocks are allowed DURING editing and rejected at save time
 *     by `validateBlocks`. Drag never auto-deletes.
 *
 * Contract (matches the architecture doc → Shared content editor):
 *   - `value: BlockPickerItem[]`
 *   - `onChange: (next: BlockPickerItem[]) => void`
 *   - `parentUuids?: Set<string>`
 *   - `disabled?: boolean`
 */

// ── Path encoding ───────────────────────────────────────────────────────

/**
 * Sortable item IDs are `item::{path}` where path is a slash-joined
 * index sequence (e.g. `item::0`, `item::0/1/2`).
 */
function itemSortableId(path: ItemPath): string {
  return `item::${path.join("/")}`;
}

/**
 * Container IDs: `container::root` for the top-level blocks list, and
 * `container::{path}` for each block's items list.
 */
function containerSortableId(parentPath: ItemPath | null): string {
  if (parentPath === null || parentPath.length === 0) {
    return "container::root";
  }
  return `container::${parentPath.join("/")}`;
}

export function decodeItemPath(id: string): ItemPath | null {
  if (!id.startsWith("item::")) return null;
  const rest = id.slice("item::".length);
  if (rest.length === 0) return null;
  const parts = rest.split("/").map((s) => Number(s));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return parts;
}

/**
 * Parse a container ID and return the parent path:
 *   `container::root`   → `[]`  (the root list)
 *   `container::0/1`    → `[0, 1]`  (block at path [0,1]'s items list)
 */
function decodeContainerPath(id: string): ItemPath | null {
  if (id === "container::root") return [];
  if (!id.startsWith("container::")) return null;
  const rest = id.slice("container::".length);
  if (rest.length === 0) return null;
  const parts = rest.split("/").map((s) => Number(s));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return parts;
}

/**
 * Pure helper: given the current block tree and the active/over IDs
 * from a @dnd-kit drag-end event, compute the result — either a new
 * tree or a rejection reason. Extracted for direct unit testing; the
 * component's handler wraps this with the toast + onChange plumbing.
 */
export function computeDragEndResult(
  blocks: BlockPickerItem[],
  activeId: string,
  overId: string | null
):
  | { kind: "noop" }
  | { kind: "reject"; reason: string }
  | { kind: "move"; next: BlockPickerItem[] } {
  if (!overId || activeId === overId) return { kind: "noop" };
  const sourcePath = decodeItemPath(activeId);
  if (!sourcePath) return { kind: "noop" };
  const target = decodeDropTarget(overId, blocks);
  if (!target) return { kind: "noop" };
  // Short-circuit drop-to-origin: @dnd-kit fires `over` as an adjacent
  // sibling (or the source's own slot) when the release happens near
  // the starting position. Treating that as a move can lose the item
  // if the helper hits a stale target path; a plain noop is safer and
  // matches the user's mental model ("I released where I started").
  if (isDropOnSourcePosition(sourcePath, target)) return { kind: "noop" };
  const result = canDropNodeAt(blocks, sourcePath, target);
  if (!result.ok) return { kind: "reject", reason: result.reason };
  const next = moveNode(blocks, sourcePath, target);
  if (next === blocks) return { kind: "noop" };
  return { kind: "move", next };
}

/**
 * Resolve the `over` drop-id into a structured drop target. The id can
 * be either an item id (`item::...`) or a container id
 * (`container::...`).
 *
 * - Item: target is the container the item lives in, at the item's
 *   current index. Dropping "on" an item means "put the dragged item
 *   at this item's position" per @dnd-kit / arrayMove semantics.
 * - Container: target is that container, at the end (index = length).
 */
export function decodeDropTarget(
  overId: string,
  blocks: BlockPickerItem[]
): DropTarget | null {
  // Container drop (end of list).
  const containerPath = decodeContainerPath(overId);
  if (containerPath !== null) {
    if (containerPath.length === 0) {
      return { kind: "root", index: blocks.length };
    }
    const block = getNodeAtPath(blocks, containerPath);
    if (!block || block.kind !== "block") return null;
    return {
      kind: "block-items",
      blockPath: containerPath,
      index: block.items.length,
    };
  }
  // Item drop (adjacent to the target item in its container).
  const itemPath = decodeItemPath(overId);
  if (itemPath === null || itemPath.length === 0) return null;
  const parentPath = itemPath.slice(0, -1);
  const index = itemPath[itemPath.length - 1];
  if (parentPath.length === 0) {
    return { kind: "root", index };
  }
  return { kind: "block-items", blockPath: parentPath, index };
}

/**
 * Composed collision-detection strategy for the nested block tree.
 *
 * `closestCenter` (the @dnd-kit default) struggles with nested droppable
 * containers: a parent block and its child item containers register at
 * the same point during a cross-parent drag, and the strategy can pick
 * the parent (the wider rectangle) instead of the child the pointer is
 * actually over. `pointerWithin` cleanly picks the deepest container the
 * pointer is inside; we fall back to `rectIntersection` for keyboard +
 * touch drags where there's no fine-grained pointer position.
 */
export const blockBuilderCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) return pointerCollisions;
  return rectIntersection(args);
};

// ── Top-level component ─────────────────────────────────────────────────

export function BlockBuilder({
  value,
  onChange,
  parentUuids,
  disabled = false,
}: {
  value: BlockPickerItem[];
  onChange: (next: BlockPickerItem[]) => void;
  parentUuids?: Set<string>;
  disabled?: boolean;
}) {
  const blockTypes = useBlockTypes();

  const defaultBlockTypeId = useMemo(() => {
    if (!blockTypes.data || blockTypes.data.length === 0) return null;
    // Prefer the server-marked default, then the generic "Block" by name, then
    // the first row. Users must always be able to add a block — never return
    // null once the lookup has resolved.
    const serverDefault = blockTypes.data.find((bt) => bt.is_default);
    if (serverDefault) return serverDefault.id;
    const namedBlock = blockTypes.data.find((bt) => bt.name === "Block");
    if (namedBlock) return namedBlock.id;
    if (typeof console !== "undefined") {
      console.warn(
        "[BlockBuilder] No is_default and no 'Block' entry in block-types lookup; falling back to first entry."
      );
    }
    return blockTypes.data[0].id;
  }, [blockTypes.data]);

  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    if (disabled) return;
    setActiveDragId(String(event.active.id));
  };

  const handleDragCancel = () => setActiveDragId(null);

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null);
    if (disabled) return;
    const { active, over, delta } = event;
    // Drop-to-origin guard. If the user released without moving the
    // pointer meaningfully, treat as noop regardless of `over`. Covers
    // the "@dnd-kit reports over = nextSibling on the boundary below
    // the dragged item" case the Phase 18 +1 short-circuit was trying
    // to fix without breaking real adjacent-sibling swaps. Threshold
    // sits just below the PointerSensor's activationConstraint (6px) —
    // any drag that crossed activation has delta ≥ 6 in some axis.
    if (Math.abs(delta.x) < 4 && Math.abs(delta.y) < 4) return;
    const result = computeDragEndResult(
      value,
      String(active.id),
      over ? String(over.id) : null
    );
    if (result.kind === "reject") {
      toast.error(result.reason);
      return;
    }
    if (result.kind === "move") {
      onChange(result.next);
    }
  };

  // ── Mutation handlers ──────────────────────────────────────────────

  const handleAddTopLevelBlock = useCallback(() => {
    if (disabled || defaultBlockTypeId === null) return;
    onChange([...value, makeEmptyBlock(defaultBlockTypeId)]);
  }, [disabled, defaultBlockTypeId, onChange, value]);

  const handleAddChildBlock = useCallback(
    (parentPath: ItemPath) => {
      if (disabled || defaultBlockTypeId === null) return;
      if (!canAddChildAt(value, parentPath)) return;
      const newBlock = makeEmptyBlock(defaultBlockTypeId);
      onChange(
        replaceNodeAtPath(value, parentPath, (node) => {
          if (node.kind !== "block") return node;
          return { ...node, items: [...node.items, newBlock] };
        })
      );
    },
    [disabled, defaultBlockTypeId, onChange, value]
  );

  const handleRemoveItem = useCallback(
    (path: ItemPath) => {
      if (disabled) return;
      const { next } = removeAt(value, path);
      onChange(next);
    },
    [disabled, onChange, value]
  );

  const handleUpdateBlock = useCallback(
    (
      path: ItemPath,
      patch: Partial<
        Pick<BlockPickerItem, "block_type_id" | "sets" | "rest_after_round_seconds">
      >
    ) => {
      if (disabled) return;
      onChange(
        replaceNodeAtPath(value, path, (node) => {
          if (node.kind !== "block") return node;
          return { ...node, ...patch };
        })
      );
    },
    [disabled, onChange, value]
  );

  const handleUpdateExercise = useCallback(
    (
      path: ItemPath,
      patch: Partial<
        Pick<BlockExerciseItem, "target_rep_range_min" | "target_rep_range_max">
      >
    ) => {
      if (disabled) return;
      onChange(
        replaceNodeAtPath(value, path, (node) => {
          if (node.kind !== "exercise") return node;
          return { ...node, ...patch };
        })
      );
    },
    [disabled, onChange, value]
  );

  const handleMoveItem = useCallback(
    (path: ItemPath, direction: -1 | 1) => {
      if (disabled) return;
      if (path.length === 0) return;
      const parentPath = path.slice(0, -1);
      const fromIdx = path[path.length - 1];
      const toIdx = fromIdx + direction;
      const target: DropTarget =
        parentPath.length === 0
          ? { kind: "root", index: toIdx }
          : { kind: "block-items", blockPath: parentPath, index: toIdx };
      // Depth / cycle / root-kind checks are irrelevant for same-parent
      // reorder, but we still go through the same pipeline for
      // consistency.
      const result = canDropNodeAt(value, path, target);
      if (!result.ok) return;
      const next = moveNode(value, path, target);
      if (next !== value) onChange(next);
    },
    [disabled, onChange, value]
  );

  const handleAddExercise = useCallback(
    (parentPath: ItemPath, exercise: Exercise) => {
      if (disabled) return;
      onChange(
        replaceNodeAtPath(value, parentPath, (node) => {
          if (node.kind !== "block") return node;
          if (
            node.items.some(
              (it) =>
                it.kind === "exercise" && it.exercise.id === exercise.id
            )
          ) {
            return node;
          }
          return {
            ...node,
            items: [...node.items, makeEmptyExercise(exercise)],
          };
        })
      );
    },
    [disabled, onChange, value]
  );

  // ── DragOverlay resolve ────────────────────────────────────────────

  const activeOverlay = useMemo(() => {
    if (!activeDragId) return null;
    const path = decodeItemPath(activeDragId);
    if (!path) return null;
    const node = getNodeAtPath(value, path);
    if (!node) return null;
    if (node.kind === "exercise") {
      return (
        <div className="block-builder-drag-overlay">
          <span className="block-builder-drag-handle-icon">
            <GripVertical size={14} aria-hidden="true" />
          </span>
          <span>{node.exercise.name}</span>
        </div>
      );
    }
    const blockTypeName =
      blockTypes.data?.find((bt) => bt.id === node.block_type_id)?.name ?? null;
    const exerciseCount = node.items.filter(
      (it) => it.kind === "exercise"
    ).length;
    const childBlockCount = node.items.filter(
      (it) => it.kind === "block"
    ).length;
    return (
      <div className="block-builder-drag-overlay">
        <span className="block-builder-drag-handle-icon">
          <GripVertical size={14} aria-hidden="true" />
        </span>
        <span>
          {blockTypeName ? humanizeBlockType(blockTypeName) : "Block"}
          {exerciseCount > 0
            ? ` · ${exerciseCount} exercise${exerciseCount === 1 ? "" : "s"}`
            : ""}
          {childBlockCount > 0
            ? ` · ${childBlockCount} nested`
            : ""}
        </span>
      </div>
    );
  }, [activeDragId, value, blockTypes.data]);

  // ── Render ────────────────────────────────────────────────────────

  const rootItemIds = useMemo(
    () => value.map((_, i) => itemSortableId([i])),
    [value]
  );

  return (
    <div
      className="block-builder"
      data-disabled={disabled ? "true" : "false"}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={blockBuilderCollisionDetection}
        onDragStart={handleDragStart}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}
      >
        {value.length === 0 ? (
          <p className="block-builder-empty">
            No blocks yet. Add a block below to start building your workout.
          </p>
        ) : (
          <SortableContext
            id={containerSortableId(null)}
            items={rootItemIds}
            strategy={verticalListSortingStrategy}
          >
            <ol className="block-builder-list" data-depth="1">
              {value.map((block, index) => (
                <BlockNode
                  key={itemSortableId([index])}
                  block={block}
                  path={[index]}
                  siblingCount={value.length}
                  blockTypes={blockTypes.data ?? []}
                  blockTypesLoading={blockTypes.isLoading}
                  parentUuids={parentUuids}
                  disabled={disabled}
                  onAddChildBlock={handleAddChildBlock}
                  onRemoveItem={handleRemoveItem}
                  onUpdateBlock={handleUpdateBlock}
                  onUpdateExercise={handleUpdateExercise}
                  onMoveItem={handleMoveItem}
                  onAddExercise={handleAddExercise}
                />
              ))}
            </ol>
          </SortableContext>
        )}

        {/*
         * `dropAnimation={null}` disables the default snap-back. During
         * cross-parent drops the visual snap target is the source's
         * original position, but the actual drop target is a different
         * container — the snap-back flickers the overlay across the
         * boundary and confuses the user. Per Workout DnD v2 Phase A.2.
         */}
        <DragOverlay dropAnimation={null}>{activeOverlay}</DragOverlay>
      </DndContext>

      <button
        type="button"
        className="btn-ghost block-builder-add-block"
        onClick={handleAddTopLevelBlock}
        disabled={
          disabled || blockTypes.isLoading || defaultBlockTypeId === null
        }
      >
        <Plus size={14} aria-hidden="true" />
        Add block
      </button>
    </div>
  );
}

// ── Recursive BlockNode ────────────────────────────────────────────────

interface BlockNodeProps {
  block: BlockPickerItem;
  path: ItemPath;
  siblingCount: number;
  blockTypes: BlockType[];
  blockTypesLoading: boolean;
  parentUuids?: Set<string>;
  disabled: boolean;
  onAddChildBlock: (parentPath: ItemPath) => void;
  onRemoveItem: (path: ItemPath) => void;
  onUpdateBlock: (
    path: ItemPath,
    patch: Partial<
      Pick<BlockPickerItem, "block_type_id" | "sets" | "rest_after_round_seconds">
    >
  ) => void;
  onUpdateExercise: (
    path: ItemPath,
    patch: Partial<
      Pick<BlockExerciseItem, "target_rep_range_min" | "target_rep_range_max">
    >
  ) => void;
  onMoveItem: (path: ItemPath, direction: -1 | 1) => void;
  onAddExercise: (parentPath: ItemPath, exercise: Exercise) => void;
}

function BlockNode(props: BlockNodeProps) {
  const {
    block,
    path,
    siblingCount,
    blockTypes,
    blockTypesLoading,
    parentUuids,
    disabled,
    onAddChildBlock,
    onRemoveItem,
    onUpdateBlock,
    onUpdateExercise,
    onMoveItem,
    onAddExercise,
  } = props;

  const id = itemSortableId(path);
  const depth = path.length; // 1-indexed
  const canAddChild = canAddChildAt([], path);
  const myIndexInParent = path[path.length - 1];
  const isFirst = myIndexInParent === 0;
  const isLast = myIndexInParent === siblingCount - 1;
  const blockLabel = depth === 1
    ? `Block ${myIndexInParent + 1}`
    : `Sub-block ${myIndexInParent + 1}`;

  // React 19 / react-hooks/refs: destructure useSortable immediately.
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    attributes,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id, disabled });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const isFromParent =
    block.uuid !== null && parentUuids?.has(block.uuid) === true;

  const itemIds = useMemo(
    () => block.items.map((_, i) => itemSortableId([...path, i])),
    [block.items, path]
  );

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="block-builder-block"
      data-depth={depth}
      data-kind="block"
      data-dragging={isDragging ? "true" : "false"}
      data-dropping={isOver && !isDragging ? "true" : "false"}
      aria-label={blockLabel}
    >
      <header className="block-builder-block-header">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...listeners}
          {...attributes}
          className="block-builder-drag-handle"
          aria-label={`Drag ${blockLabel}`}
          disabled={disabled}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>

        <span className="block-builder-block-index">{blockLabel}</span>

        {isFromParent ? (
          <span
            className="bundle-picker-badge"
            title="Carried over from the parent commit"
          >
            existing
          </span>
        ) : block.uuid === null ? (
          <span
            className="bundle-picker-badge"
            data-kind="new"
            title="Will be assigned a new UUID by the server"
          >
            new
          </span>
        ) : null}

        <div className="block-builder-field block-builder-field-type">
          <span className="block-builder-field-label">Type</span>
          <BlockTypePicker
            value={block.block_type_id}
            blockTypes={blockTypes}
            disabled={disabled || blockTypesLoading}
            ariaLabel={`${blockLabel} type`}
            onChange={(id) => onUpdateBlock(path, { block_type_id: id })}
          />
        </div>

        <label className="block-builder-field">
          <span className="block-builder-field-label">Sets</span>
          <input
            type="number"
            className="form-input block-builder-num"
            min={1}
            max={999}
            value={block.sets}
            onChange={(e) => {
              const n = Number(e.target.value);
              onUpdateBlock(path, {
                sets: Number.isFinite(n) && n > 0 ? n : 1,
              });
            }}
            disabled={disabled}
            aria-label={`${blockLabel} sets`}
          />
        </label>

        <label className="block-builder-field">
          <span className="block-builder-field-label">Rest (s)</span>
          <input
            type="number"
            className="form-input block-builder-num"
            min={0}
            max={9999}
            value={block.rest_after_round_seconds}
            onChange={(e) => {
              const n = Number(e.target.value);
              onUpdateBlock(path, {
                rest_after_round_seconds:
                  Number.isFinite(n) && n >= 0 ? n : 0,
              });
            }}
            disabled={disabled}
            aria-label={`${blockLabel} rest seconds`}
          />
        </label>

        <div className="block-builder-block-actions">
          <button
            type="button"
            className="bundle-picker-move"
            onClick={() => onMoveItem(path, -1)}
            disabled={disabled || isFirst}
            aria-label={`Move ${blockLabel} up`}
          >
            <ChevronUp size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="bundle-picker-move"
            onClick={() => onMoveItem(path, 1)}
            disabled={disabled || isLast}
            aria-label={`Move ${blockLabel} down`}
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="bundle-picker-remove"
            onClick={() => onRemoveItem(path)}
            disabled={disabled}
            aria-label={`Remove ${blockLabel}`}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Unified items list — exercises and nested blocks interleaved */}
      <SortableContext
        id={containerSortableId(path)}
        items={itemIds}
        strategy={verticalListSortingStrategy}
      >
        <BlockItemsList
          blockPath={path}
          blockLabel={blockLabel}
          items={block.items}
          blockTypes={blockTypes}
          blockTypesLoading={blockTypesLoading}
          parentUuids={parentUuids}
          disabled={disabled}
          onAddChildBlock={onAddChildBlock}
          onRemoveItem={onRemoveItem}
          onUpdateBlock={onUpdateBlock}
          onUpdateExercise={onUpdateExercise}
          onMoveItem={onMoveItem}
          onAddExercise={onAddExercise}
        />
      </SortableContext>

      {/* Affordances at the end of the block */}
      <BlockAddAffordances
        blockPath={path}
        pickedExerciseIds={
          new Set(
            block.items
              .filter((it): it is BlockExerciseItem => it.kind === "exercise")
              .map((it) => it.exercise.id)
          )
        }
        canAddChild={canAddChild}
        blockTypesLoading={blockTypesLoading}
        disabled={disabled}
        onAddExercise={onAddExercise}
        onAddChildBlock={onAddChildBlock}
      />
    </li>
  );
}

// ── Items list (renders each item as either an exercise row or a
// recursive sub-block) ──────────────────────────────────────────────────

function BlockItemsList(props: {
  blockPath: ItemPath;
  blockLabel: string;
  items: BlockChildItem[];
  blockTypes: BlockType[];
  blockTypesLoading: boolean;
  parentUuids?: Set<string>;
  disabled: boolean;
  onAddChildBlock: (parentPath: ItemPath) => void;
  onRemoveItem: (path: ItemPath) => void;
  onUpdateBlock: (
    path: ItemPath,
    patch: Partial<
      Pick<BlockPickerItem, "block_type_id" | "sets" | "rest_after_round_seconds">
    >
  ) => void;
  onUpdateExercise: (
    path: ItemPath,
    patch: Partial<
      Pick<BlockExerciseItem, "target_rep_range_min" | "target_rep_range_max">
    >
  ) => void;
  onMoveItem: (path: ItemPath, direction: -1 | 1) => void;
  onAddExercise: (parentPath: ItemPath, exercise: Exercise) => void;
}) {
  const {
    blockPath,
    blockLabel,
    items,
    blockTypes,
    blockTypesLoading,
    parentUuids,
    disabled,
    onAddChildBlock,
    onRemoveItem,
    onUpdateBlock,
    onUpdateExercise,
    onMoveItem,
    onAddExercise,
  } = props;

  if (items.length === 0) {
    return (
      <p className="block-builder-items-empty">
        This block is empty. Add an exercise or a nested block below.
      </p>
    );
  }

  return (
    <ol className="block-builder-items">
      {items.map((item, index) => {
        const childPath: ItemPath = [...blockPath, index];
        const isFirst = index === 0;
        const isLast = index === items.length - 1;
        if (item.kind === "exercise") {
          return (
            <SortableExerciseRow
              key={itemSortableId(childPath)}
              path={childPath}
              blockLabel={blockLabel}
              exercise={item}
              parentUuids={parentUuids}
              disabled={disabled}
              isFirst={isFirst}
              isLast={isLast}
              onUpdateExercise={onUpdateExercise}
              onRemoveItem={onRemoveItem}
              onMoveItem={onMoveItem}
            />
          );
        }
        // Nested block — recurse through BlockNode.
        return (
          <BlockNode
            key={itemSortableId(childPath)}
            block={item}
            path={childPath}
            siblingCount={items.length}
            blockTypes={blockTypes}
            blockTypesLoading={blockTypesLoading}
            parentUuids={parentUuids}
            disabled={disabled}
            onAddChildBlock={onAddChildBlock}
            onRemoveItem={onRemoveItem}
            onUpdateBlock={onUpdateBlock}
            onUpdateExercise={onUpdateExercise}
            onMoveItem={onMoveItem}
            onAddExercise={onAddExercise}
          />
        );
      })}
    </ol>
  );
}

// ── "Add exercise" / "Add nested block" affordances at the end of a
//    block's items list ─────────────────────────────────────────────────

function BlockAddAffordances({
  blockPath,
  pickedExerciseIds,
  canAddChild,
  blockTypesLoading,
  disabled,
  onAddExercise,
  onAddChildBlock,
}: {
  blockPath: ItemPath;
  pickedExerciseIds: Set<number>;
  canAddChild: boolean;
  blockTypesLoading: boolean;
  disabled: boolean;
  onAddExercise: (parentPath: ItemPath, exercise: Exercise) => void;
  onAddChildBlock: (parentPath: ItemPath) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <div className="block-builder-add-affordances">
      {pickerOpen ? (
        <ExercisePicker
          pickedIds={pickedExerciseIds}
          disabled={disabled}
          onPick={(exercise) => {
            onAddExercise(blockPath, exercise);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      ) : (
        <div className="block-builder-add-row">
          <button
            type="button"
            className="btn-ghost block-builder-add-exercise"
            onClick={() => setPickerOpen(true)}
            disabled={disabled}
          >
            <Plus size={14} aria-hidden="true" />
            Add exercise
          </button>
          {canAddChild ? (
            <button
              type="button"
              className="btn-ghost block-builder-add-nested"
              onClick={() => onAddChildBlock(blockPath)}
              disabled={disabled || blockTypesLoading}
            >
              <Plus size={14} aria-hidden="true" />
              Add nested block
            </button>
          ) : (
            <p className="block-builder-depth-warn" role="status">
              Maximum nesting depth ({MAX_BLOCK_DEPTH}) reached. Cannot add more
              nested blocks here.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Sortable exercise row ──────────────────────────────────────────────

function SortableExerciseRow({
  path,
  blockLabel,
  exercise,
  parentUuids,
  disabled,
  isFirst,
  isLast,
  onUpdateExercise,
  onRemoveItem,
  onMoveItem,
}: {
  path: ItemPath;
  blockLabel: string;
  exercise: BlockExerciseItem;
  parentUuids?: Set<string>;
  disabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  onUpdateExercise: (
    path: ItemPath,
    patch: Partial<
      Pick<BlockExerciseItem, "target_rep_range_min" | "target_rep_range_max">
    >
  ) => void;
  onRemoveItem: (path: ItemPath) => void;
  onMoveItem: (path: ItemPath, direction: -1 | 1) => void;
}) {
  const id = itemSortableId(path);

  // React 19 / react-hooks/refs: destructure useSortable immediately.
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    attributes,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id, disabled });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const isFromParent =
    exercise.uuid !== null && parentUuids?.has(exercise.uuid) === true;
  const repError =
    exercise.target_rep_range_min > exercise.target_rep_range_max
      ? "Min reps must be ≤ max reps."
      : null;

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="block-builder-exercise"
      data-kind="exercise"
      data-dragging={isDragging ? "true" : "false"}
      data-dropping={isOver && !isDragging ? "true" : "false"}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...listeners}
        {...attributes}
        className="block-builder-drag-handle"
        aria-label={`Drag ${exercise.exercise.name}`}
        disabled={disabled}
      >
        <GripVertical size={14} aria-hidden="true" />
      </button>
      <div className="block-builder-exercise-body">
        <p className="bundle-picker-item-name">
          {exercise.exercise.name}
          {isFromParent ? (
            <span
              className="bundle-picker-badge"
              title="Carried over from the parent commit"
            >
              existing
            </span>
          ) : exercise.uuid === null ? (
            <span
              className="bundle-picker-badge"
              data-kind="new"
              title="Will be assigned a new UUID by the server"
            >
              new
            </span>
          ) : null}
        </p>
        <div className="block-builder-rep-range">
          <label>
            <span>Reps min</span>
            <input
              type="number"
              className="form-input block-builder-num"
              min={0}
              max={999}
              value={exercise.target_rep_range_min}
              onChange={(e) => {
                const n = Number(e.target.value);
                onUpdateExercise(path, {
                  target_rep_range_min:
                    Number.isFinite(n) && n >= 0 ? n : 0,
                });
              }}
              disabled={disabled}
              aria-label={`${blockLabel} exercise ${exercise.exercise.name} min reps`}
            />
          </label>
          <label>
            <span>Reps max</span>
            <input
              type="number"
              className="form-input block-builder-num"
              min={0}
              max={999}
              value={exercise.target_rep_range_max}
              onChange={(e) => {
                const n = Number(e.target.value);
                onUpdateExercise(path, {
                  target_rep_range_max:
                    Number.isFinite(n) && n >= 0 ? n : 0,
                });
              }}
              disabled={disabled}
              aria-label={`${blockLabel} exercise ${exercise.exercise.name} max reps`}
            />
          </label>
        </div>
        {repError ? (
          <p className="field-error" role="alert">
            {repError}
          </p>
        ) : null}
      </div>
      <div className="block-builder-exercise-actions">
        <button
          type="button"
          className="bundle-picker-move"
          onClick={() => onMoveItem(path, -1)}
          disabled={disabled || isFirst}
          aria-label={`Move ${exercise.exercise.name} up`}
        >
          <ChevronUp size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bundle-picker-move"
          onClick={() => onMoveItem(path, 1)}
          disabled={disabled || isLast}
          aria-label={`Move ${exercise.exercise.name} down`}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bundle-picker-remove"
          onClick={() => onRemoveItem(path)}
          disabled={disabled}
          aria-label={`Remove ${exercise.exercise.name}`}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

// ── Inline exercise picker (library-mirror filter panel + results) ─────

function ExercisePicker({
  pickedIds,
  disabled,
  onPick,
  onClose,
}: {
  pickedIds: Set<number>;
  disabled: boolean;
  onPick: (exercise: Exercise) => void;
  onClose: () => void;
}) {
  const { panelProps, query, source, debouncedSearch } =
    useExercisePickerFilters({ ariaLabel: "Exercise picker filters" });
  const results = query.data ?? [];

  return (
    <div
      className="block-builder-picker unified-filter-picker-shell"
      role="dialog"
      aria-label="Pick an exercise"
    >
      <UnifiedFilterPanel {...panelProps} />
      <div className="unified-filter-picker-results bundle-picker-results-column">
        <div className="block-builder-picker-header">
          <h4 className="block-builder-picker-title">Pick an exercise</h4>
          <button
            type="button"
            className="btn-ghost block-builder-picker-close"
            onClick={onClose}
            disabled={disabled}
            aria-label="Close picker"
          >
            <X size={14} aria-hidden="true" />
            Cancel
          </button>
        </div>
        <div className="bundle-picker-results" data-source={source}>
          {query.isError ? (
            <p className="bundle-picker-error" role="alert">
              Couldn&apos;t load exercises.
            </p>
          ) : query.isLoading ? (
            <p className="bundle-picker-loading" role="status">
              Loading exercises...
            </p>
          ) : results.length === 0 ? (
            <p className="bundle-picker-empty">
              {emptyStatePrompt(source, debouncedSearch)}
            </p>
          ) : (
            <ul className="bundle-picker-result-list">
              {results.map((ex) => {
                const alreadyPicked = pickedIds.has(ex.id);
                return (
                  <li key={ex.id} className="bundle-picker-result">
                    <div className="bundle-picker-result-body">
                      <p className="bundle-picker-result-name">{ex.name}</p>
                      {ex.description ? (
                        <p className="bundle-picker-result-desc">
                          {ex.description}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => onPick(ex)}
                      disabled={disabled || alreadyPicked}
                    >
                      {alreadyPicked ? "Added" : "Add"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function emptyStatePrompt(
  source: "library" | "hidden" | "public",
  debouncedSearch: string,
): string {
  if (debouncedSearch.length > 0) {
    return `No exercises match "${debouncedSearch}".`;
  }
  if (source === "public") return "No public exercises yet.";
  if (source === "hidden") return "No hidden exercises.";
  return "You don't have any exercises in your library yet.";
}

// ── Re-exports for convenience (keep imports stable across the cutover) ─

export {
  blockPickerToInput,
  collectBlockUuids,
  MAX_BLOCK_DEPTH,
  validateBlocks,
  workoutBlocksToPicker,
  type BlockChildItem,
  type BlockExerciseItem,
  type BlockPickerItem,
  type DropTarget,
  type ItemPath,
} from "./blockTree";
