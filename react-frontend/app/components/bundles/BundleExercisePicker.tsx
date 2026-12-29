"use client";

import { useMemo } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Trash2 } from "lucide-react";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { useExercisePickerFilters } from "@/lib/hooks/useExercisePickerFilters";
import type { BundleExerciseInput, Exercise } from "@/lib/types";

/**
 * Shared content editor for exercise bundles. Used on BOTH the
 * create-bundle page and the new-commit page for an existing bundle:
 *
 *  - On create: `parentUuids` is undefined → every item gets a fresh UUID
 *    on the server. New items are added with `uuid: null` and the backend
 *    generates one inside the same transaction.
 *  - On new-commit: `parentUuids` is populated from the parent commit.
 *    Items with a UUID in the set preserve their identity across commits;
 *    new items added via the picker have `uuid: null` and get a fresh one.
 *
 * Shape matches the architecture doc's standardized `{ value, onChange,
 * parentUuids?, disabled? }` contract so the same component can be reused
 * unchanged by the Phase 10 commit editor.
 *
 * This component is purely presentational + a search query. It knows
 * nothing about HTTP, commit messages, or the parent form state. The
 * parent page decides how to initialize `value` and what to do with the
 * final list on submit.
 */

/**
 * Picker row as the UI sees it. We track the exercise snapshot locally so
 * we can render name/description without refetching on every re-order.
 * The parent submits `BundleExerciseInput` which only carries the id +
 * optional uuid — `exerciseSnapshot` is a render-only field that never
 * leaves the component.
 */
export interface PickerValue {
  items: PickerItem[];
}

export interface PickerItem {
  /** UUID from the parent commit, or null for newly-added items. */
  uuid: string | null;
  exercise: Exercise;
}

export function BundleExercisePicker({
  value,
  onChange,
  parentUuids,
  disabled = false,
}: {
  value: PickerItem[];
  onChange: (next: PickerItem[]) => void;
  /** Set of UUIDs from the parent commit. Undefined on create. */
  parentUuids?: Set<string>;
  disabled?: boolean;
}) {
  // Full library-mirror filter panel + cross-source query. Swaps
  // endpoint between the authed `/library` (scoped by the source pill's
  // `is_library` value) and the public `/discover` feed; cross-owner
  // picks auto-fork at commit write time (Library + Filter Rework
  // Phase H backend slice).
  const { panelProps, query, source, debouncedSearch } =
    useExercisePickerFilters({ ariaLabel: "Bundle exercise picker filters" });

  // Set of already-picked exercise ids for O(1) "add" lookup. Same
  // exercise_id can appear only once per bundle commit per the backend
  // contract (unique (exercise_bundle_commit_id, exercise_id)).
  const pickedIds = useMemo(() => {
    const s = new Set<number>();
    for (const item of value) s.add(item.exercise.id);
    return s;
  }, [value]);

  const addExercise = (exercise: Exercise) => {
    if (disabled) return;
    if (pickedIds.has(exercise.id)) return;
    onChange([...value, { uuid: null, exercise }]);
  };

  const removeAt = (index: number) => {
    if (disabled) return;
    onChange(value.filter((_, i) => i !== index));
  };

  // Stable drag ids. The backend enforces uniqueness of `exercise_id`
  // per bundle commit, and the picker's `addExercise` mirrors that
  // invariant — so `exercise.id` is unique + stable across reorders.
  const sortableIds = useMemo(
    () => value.map((item) => String(item.exercise.id)),
    [value]
  );

  const sensors = useSensors(
    // Mobile long-press-to-drag: 150ms delay + 5px tolerance avoids
    // accidental drags while scrolling. Desktop pointer users trip this
    // too but the UX cost is negligible and the code path stays single.
    useSensor(PointerSensor, {
      activationConstraint: { delay: 150, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (disabled) return;
    const { active, over } = event;
    const next = computeBundlePickerReorder(
      value,
      String(active.id),
      over ? String(over.id) : null
    );
    if (next !== value) onChange(next);
  };

  const results = query.data ?? [];

  return (
    <div className="bundle-picker" data-disabled={disabled ? "true" : "false"}>
      {/* ── Selected items ───────────────────────────────────────────── */}
      <div
        className="bundle-picker-selected"
        aria-label="Selected exercises"
        data-testid="bundle-picker-selected"
      >
        {value.length === 0 ? (
          <p className="bundle-picker-empty">
            No exercises yet. Add at least one from the list below.
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={sortableIds}
              strategy={verticalListSortingStrategy}
            >
              <ol className="bundle-picker-list">
                {value.map((item, index) => (
                  <SortableBundlePickerRow
                    key={String(item.exercise.id)}
                    item={item}
                    index={index}
                    parentUuids={parentUuids}
                    disabled={disabled}
                    onRemove={() => removeAt(index)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {/* ── Filter panel + result list (library-mirror) ─────────────── */}
      <div className="unified-filter-picker-shell">
        <UnifiedFilterPanel {...panelProps} />
        <div
          className="unified-filter-picker-results bundle-picker-results-column"
          data-source={source}
        >
          <div
            className="bundle-picker-results"
            aria-label="Available exercises"
            data-testid="bundle-picker-results"
          >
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
                {results.map((exercise) => {
                  const alreadyPicked = pickedIds.has(exercise.id);
                  return (
                    <li key={exercise.id} className="bundle-picker-result">
                      <div className="bundle-picker-result-body">
                        <p className="bundle-picker-result-name">
                          {exercise.name}
                        </p>
                        {exercise.description ? (
                          <p className="bundle-picker-result-desc">
                            {exercise.description}
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => addExercise(exercise)}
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

/**
 * One sortable row for the selected-exercises list. `attributes +
 * listeners` are bound to an explicit GripVertical handle so clicks on
 * the row body (e.g. future edit affordances) do not trigger drags.
 */
function SortableBundlePickerRow({
  item,
  index,
  parentUuids,
  disabled,
  onRemove,
}: {
  item: PickerItem;
  index: number;
  parentUuids?: Set<string>;
  disabled: boolean;
  onRemove: () => void;
}) {
  const id = String(item.exercise.id);
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    attributes,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const isFromParent =
    item.uuid !== null && parentUuids?.has(item.uuid) === true;

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="bundle-picker-item"
      data-dragging={isDragging ? "true" : "false"}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...listeners}
        {...attributes}
        className="bundle-picker-drag-handle"
        aria-label={`Drag ${item.exercise.name}`}
        disabled={disabled}
      >
        <GripVertical size={14} aria-hidden="true" />
      </button>
      <span className="bundle-picker-order">{index + 1}</span>
      <div className="bundle-picker-item-body">
        <p className="bundle-picker-item-name">
          {item.exercise.name}
          {isFromParent ? (
            <span
              className="bundle-picker-badge"
              title="Carried over from the parent commit"
            >
              existing
            </span>
          ) : item.uuid === null ? (
            <span
              className="bundle-picker-badge"
              data-kind="new"
              title="Will be assigned a new UUID by the server"
            >
              new
            </span>
          ) : null}
        </p>
        {item.exercise.description ? (
          <p className="bundle-picker-item-desc">{item.exercise.description}</p>
        ) : null}
      </div>
      <div className="bundle-picker-item-actions">
        <button
          type="button"
          className="bundle-picker-remove"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove ${item.exercise.name}`}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

/**
 * Pure reorder helper. Returns the original array unchanged when the
 * drop is a no-op (missing over, same-slot, or unresolvable ids) so the
 * caller can short-circuit without a render. Extracted for direct unit
 * testing of the drag-end reducer without spinning up the DnD runtime.
 */
export function computeBundlePickerReorder(
  value: PickerItem[],
  activeId: string,
  overId: string | null
): PickerItem[] {
  if (!overId || activeId === overId) return value;
  const oldIndex = value.findIndex(
    (item) => String(item.exercise.id) === activeId
  );
  const newIndex = value.findIndex(
    (item) => String(item.exercise.id) === overId
  );
  if (oldIndex === -1 || newIndex === -1) return value;
  return arrayMove(value, oldIndex, newIndex);
}

/**
 * Convert the picker's value to the wire payload shape that
 * `createBundle` / `createBundleCommit` accept. Items with a UUID from the
 * parent commit carry it through; items without pass `uuid: null` so the
 * server generates one.
 */
export function pickerToInput(value: PickerItem[]): BundleExerciseInput[] {
  return value.map((item) => ({
    uuid: item.uuid ?? null,
    exercise_id: item.exercise.id,
  }));
}
