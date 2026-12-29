"use client";

import {
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  GripVertical,
  Hash,
  Moon,
  Plus,
  Settings2,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Select } from "@/components/ui/select";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { useWorkoutPickerFilters } from "@/lib/hooks/useLibraryPickerFilters";
import { getWorkoutCommits } from "@/lib/api/workouts";
import { STALE_TIMES } from "@/lib/queryClient";
import { ModifierEditor } from "@/components/programs/ModifierEditor";
import {
  countItemModifiers,
  insertDayAt,
  makeDayItemFromCommit,
  makeEmptyDay,
  makeRestDay,
  moveDay,
  removeDayAt,
  updateDayAt,
  type ProgramDayPickerItem,
} from "@/components/programs/dayTree";
import type {
  Workout,
  WorkoutCommitListItem,
  WorkoutModifierPayload,
} from "@/lib/types";

/**
 * Program day builder — the headless content editor used by both the
 * program create page AND the program new-commit page. Follows the
 * standard `{ value, onChange, parentUuids?, disabled? }` contract per
 * architecture doc → Shared content editor components.
 *
 * Day-level drag-and-drop (reorder) is supported via `@dnd-kit`. Items
 * within a day are ordered by array position — no per-item drag — so
 * adding / removing items just appends/filters. This mirrors the
 * backend contract (`ProgramCommitService::createSnapshotDays` inserts
 * items in request order; there is NO `order_index` column on
 * `program_day_items`).
 *
 * View toggle: "Index" (Day 1, Day 2, ...) or "Weekday" (Mon, Tue, ...)
 * with a weekday-offset selector. The toggle is purely visual — the
 * backend only sees the day_index integers.
 *
 * The "Add workout" affordance toggles an inline picker that expands
 * below the day's items (Phase 59.1 / MT-174 — host context unified
 * with bundle + workout `/new` so every "create-an-asset" flow uses
 * the same inline pattern). The picker lists the user's workouts
 * (debounced search) and lets them pick a specific commit. The picked
 * commit's `id + hash + name + workout.name` is snapshotted into the
 * picker item so the card renders without re-fetching on every edit.
 * On submit, only `workout_commit_id` goes on the wire.
 */
export interface ProgramDayBuilderProps {
  value: ProgramDayPickerItem[];
  onChange: (next: ProgramDayPickerItem[]) => void;
  /**
   * Set of UUIDs inherited from the parent commit. Used for display
   * badges only — UUID threading happens transparently via the picker
   * model's `uuid` field.
   */
  parentUuids?: Set<string>;
  disabled?: boolean;
}

type ViewMode = "index" | "weekday";

const WEEKDAY_NAMES = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;

function dayIdFor(index: number, uuid: string | null): string {
  return `day::${uuid ?? "new"}::${index}`;
}

export function ProgramDayBuilder({
  value,
  onChange,
  parentUuids,
  disabled = false,
}: ProgramDayBuilderProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("index");
  const [weekdayOffset, setWeekdayOffset] = useState(0);

  const [pickerOpenForDay, setPickerOpenForDay] = useState<number | null>(null);
  const [modifierEditorFor, setModifierEditorFor] = useState<{
    dayIndex: number;
    itemIndex: number;
  } | null>(null);
  const [confirmRemoveDay, setConfirmRemoveDay] = useState<number | null>(null);

  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  // ── Immutable mutators ────────────────────────────────────────────
  const addDay = useCallback(
    (rest = false) => {
      onChange([...value, rest ? makeRestDay() : makeEmptyDay()]);
    },
    [onChange, value]
  );

  const insertDayAfter = useCallback(
    (index: number) => {
      onChange(insertDayAt(value, index + 1, makeEmptyDay()));
    },
    [onChange, value]
  );

  const toggleRestDay = useCallback(
    (index: number) => {
      onChange(
        updateDayAt(value, index, (day) => ({
          ...day,
          isRestDay: !day.isRestDay,
          // Switching to a rest day does NOT drop items — keep them in
          // case the user toggles back. The backend will accept a "rest
          // day with items" but it's unusual; the read-time renderer
          // treats rest_day as the source of truth.
        }))
      );
    },
    [onChange, value]
  );

  const removeDay = useCallback(
    (index: number) => {
      onChange(removeDayAt(value, index));
      setConfirmRemoveDay(null);
    },
    [onChange, value]
  );

  const moveDayUp = useCallback(
    (index: number) => {
      if (index <= 0) return;
      onChange(moveDay(value, index, index - 1));
    },
    [onChange, value]
  );

  const moveDayDown = useCallback(
    (index: number) => {
      if (index >= value.length - 1) return;
      onChange(moveDay(value, index, index + 1));
    },
    [onChange, value]
  );

  const addItemToDay = useCallback(
    (dayIndex: number, commit: WorkoutCommitListItem, workout: Workout) => {
      const item = makeDayItemFromCommit(commit, workout);
      onChange(
        updateDayAt(value, dayIndex, (day) => ({
          ...day,
          items: [...day.items, item],
        }))
      );
    },
    [onChange, value]
  );

  const removeItemFromDay = useCallback(
    (dayIndex: number, itemIndex: number) => {
      onChange(
        updateDayAt(value, dayIndex, (day) => ({
          ...day,
          items: day.items.filter((_, i) => i !== itemIndex),
        }))
      );
    },
    [onChange, value]
  );

  const updateItemModifiers = useCallback(
    (dayIndex: number, itemIndex: number, modifiers: WorkoutModifierPayload | null) => {
      onChange(
        updateDayAt(value, dayIndex, (day) => ({
          ...day,
          items: day.items.map((item, i) =>
            i === itemIndex ? { ...item, modifiers } : item
          ),
        }))
      );
    },
    [onChange, value]
  );

  // ── Drag-and-drop plumbing ────────────────────────────────────────
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const sortableIds = useMemo(
    () => value.map((d, i) => dayIdFor(i, d.uuid)),
    [value]
  );

  const handleDragStart = (event: DragStartEvent) => {
    if (disabled) return;
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null);
    if (disabled) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const fromIndex = sortableIds.indexOf(String(active.id));
    const toIndex = sortableIds.indexOf(String(over.id));
    if (fromIndex === -1 || toIndex === -1) return;
    onChange(arrayMove([...value], fromIndex, toIndex));
  };

  const activeDraggedDay = useMemo(() => {
    if (!activeDragId) return null;
    const index = sortableIds.indexOf(activeDragId);
    return index >= 0 ? { index, day: value[index] } : null;
  }, [activeDragId, sortableIds, value]);

  // ── Render ───────────────────────────────────────────────────────
  return (
    <div className="day-builder" data-disabled={disabled || undefined}>
      {/* Toolbar: view toggle + add-day button */}
      <div className="day-builder-toolbar">
        <div
          className="day-builder-view-toggle"
          role="tablist"
          aria-label="Day view mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "index"}
            className="day-builder-view-button"
            data-active={viewMode === "index"}
            onClick={() => setViewMode("index")}
            disabled={disabled}
          >
            <Hash size={14} aria-hidden="true" /> Index
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "weekday"}
            className="day-builder-view-button"
            data-active={viewMode === "weekday"}
            onClick={() => setViewMode("weekday")}
            disabled={disabled}
          >
            <Calendar size={14} aria-hidden="true" /> Weekday
          </button>
        </div>

        {viewMode === "weekday" ? (
          <label className="day-builder-weekday-offset">
            <span>Starts on</span>
            <Select
              valueType="number"
              options={WEEKDAY_NAMES.map((wd, i) => ({
                value: String(i),
                label: wd,
              }))}
              value={weekdayOffset}
              onValueChange={setWeekdayOffset}
              disabled={disabled}
              aria-label="Week starts on"
            />
          </label>
        ) : null}
      </div>

      {/* Day list */}
      {value.length === 0 ? (
        <div className="day-builder-empty">
          <p className="day-builder-empty-message">
            No days yet. Add at least one day to create a program.
          </p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={sortableIds}
            strategy={verticalListSortingStrategy}
          >
            <ol className="day-builder-list">
              {value.map((day, index) => (
                <SortableDayCard
                  key={dayIdFor(index, day.uuid)}
                  id={dayIdFor(index, day.uuid)}
                  day={day}
                  dayIndex={index}
                  isFirst={index === 0}
                  isLast={index === value.length - 1}
                  viewMode={viewMode}
                  weekdayOffset={weekdayOffset}
                  parentUuids={parentUuids}
                  disabled={disabled}
                  isPickerOpen={pickerOpenForDay === index}
                  onMoveUp={() => moveDayUp(index)}
                  onMoveDown={() => moveDayDown(index)}
                  onToggleRest={() => toggleRestDay(index)}
                  onRequestRemove={() => setConfirmRemoveDay(index)}
                  onTogglePicker={() =>
                    setPickerOpenForDay((current) =>
                      current === index ? null : index
                    )
                  }
                  onPickCommit={(commit, workout) => {
                    addItemToDay(index, commit, workout);
                    setPickerOpenForDay(null);
                  }}
                  onInsertAfter={() => insertDayAfter(index)}
                  onRemoveItem={(itemIndex) =>
                    removeItemFromDay(index, itemIndex)
                  }
                  onEditModifiers={(itemIndex) =>
                    setModifierEditorFor({ dayIndex: index, itemIndex })
                  }
                />
              ))}
            </ol>
          </SortableContext>

          <DragOverlay>
            {activeDraggedDay ? (
              <DayCardChrome
                day={activeDraggedDay.day}
                dayIndex={activeDraggedDay.index}
                viewMode={viewMode}
                weekdayOffset={weekdayOffset}
                disabled
                isDragOverlay
              />
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* Add day */}
      <div className="day-builder-add-affordances">
        <button
          type="button"
          className="btn-ghost"
          onClick={() => addDay(false)}
          disabled={disabled}
        >
          <Plus size={14} aria-hidden="true" /> Add Day
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => addDay(true)}
          disabled={disabled}
        >
          <Moon size={14} aria-hidden="true" /> Add Rest Day
        </button>
      </div>

      {/* Modifier editor modal */}
      {modifierEditorFor !== null ? (() => {
        const { dayIndex, itemIndex } = modifierEditorFor;
        const day = value[dayIndex];
        if (!day) return null;
        const item = day.items[itemIndex];
        if (!item) return null;
        return (
          <ModifierEditor
            item={item}
            onChange={(modifiers) =>
              updateItemModifiers(dayIndex, itemIndex, modifiers)
            }
            onClose={() => setModifierEditorFor(null)}
          />
        );
      })() : null}

      {/* Remove-day confirm */}
      {confirmRemoveDay !== null ? (
        <ConfirmDialog
          title="Remove this day?"
          message="All items on this day will be removed. This only affects the draft — nothing is committed until you submit."
          confirmLabel="Remove"
          variant="danger"
          onConfirm={() => removeDay(confirmRemoveDay)}
          onCancel={() => setConfirmRemoveDay(null)}
        />
      ) : null}
    </div>
  );
}

// ─── Sortable day card ──────────────────────────────────────────────

interface SortableDayCardProps {
  id: string;
  day: ProgramDayPickerItem;
  dayIndex: number;
  isFirst: boolean;
  isLast: boolean;
  viewMode: ViewMode;
  weekdayOffset: number;
  parentUuids?: Set<string>;
  disabled: boolean;
  isPickerOpen: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleRest: () => void;
  onRequestRemove: () => void;
  onTogglePicker: () => void;
  onPickCommit: (commit: WorkoutCommitListItem, workout: Workout) => void;
  onInsertAfter: () => void;
  onRemoveItem: (itemIndex: number) => void;
  onEditModifiers: (itemIndex: number) => void;
}

function SortableDayCard(props: SortableDayCardProps) {
  const {
    id,
    day,
    dayIndex,
    isFirst,
    isLast,
    viewMode,
    weekdayOffset,
    parentUuids,
    disabled,
    isPickerOpen,
    onMoveUp,
    onMoveDown,
    onToggleRest,
    onRequestRemove,
    onTogglePicker,
    onPickCommit,
    onInsertAfter,
    onRemoveItem,
    onEditModifiers,
  } = props;

  const sortable = useSortable({
    id,
    disabled,
  });
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = sortable;

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : undefined,
  };

  const isExistingDay = day.uuid != null && parentUuids?.has(day.uuid);

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="day-builder-card"
      data-rest={day.isRestDay || undefined}
      data-dragging={isDragging || undefined}
    >
      <div className="day-builder-card-header">
        <button
          type="button"
          ref={setActivatorNodeRef}
          className="day-builder-drag-handle"
          aria-label={`Drag day ${dayIndex + 1}`}
          disabled={disabled}
          {...listeners}
          {...attributes}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>

        <div className="day-builder-label-row">
          <span className="day-builder-label">
            {formatDayLabel(dayIndex, viewMode, weekdayOffset)}
          </span>
          {isExistingDay ? (
            <span className="day-builder-existing-badge" title="From parent commit">
              existing
            </span>
          ) : null}
          {day.isRestDay ? (
            <span className="day-builder-rest-badge">
              <Moon size={12} aria-hidden="true" /> Rest
            </span>
          ) : null}
        </div>

        <div className="day-builder-actions">
          <button
            type="button"
            className="day-builder-icon-button"
            aria-label="Move day up"
            onClick={onMoveUp}
            disabled={disabled || isFirst}
          >
            <ArrowUp size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="day-builder-icon-button"
            aria-label="Move day down"
            onClick={onMoveDown}
            disabled={disabled || isLast}
          >
            <ArrowDown size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="day-builder-icon-button"
            aria-label={day.isRestDay ? "Mark as training day" : "Mark as rest day"}
            onClick={onToggleRest}
            disabled={disabled}
            title={day.isRestDay ? "Mark as training day" : "Mark as rest day"}
          >
            {day.isRestDay ? (
              <Sun size={14} aria-hidden="true" />
            ) : (
              <Moon size={14} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="day-builder-icon-button day-builder-icon-danger"
            aria-label="Remove day"
            onClick={onRequestRemove}
            disabled={disabled}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Item list */}
      {day.isRestDay ? (
        <p className="day-builder-rest-message">
          Rest day. No workouts scheduled.
        </p>
      ) : (
        <>
          <ul className="day-builder-items">
            {day.items.length === 0 ? (
              <li className="day-builder-items-empty">
                No workouts yet. Click &ldquo;Add workout&rdquo; below.
              </li>
            ) : (
              day.items.map((item, itemIndex) => {
                const isExistingItem =
                  item.uuid != null && parentUuids?.has(item.uuid);
                return (
                  <li
                    key={
                      item.uuid != null
                        ? `item::${item.uuid}`
                        : `item::new::${itemIndex}::${item.workoutCommitId}`
                    }
                    className="day-builder-item"
                  >
                    <div className="day-builder-item-body">
                      <p className="day-builder-item-title">
                        {item.workoutCommitSnapshot.workoutName}
                      </p>
                      <p className="day-builder-item-meta">
                        {item.workoutCommitSnapshot.commitName}
                        {item.workoutCommitSnapshot.commitHash
                          ? ` · ${item.workoutCommitSnapshot.commitHash.slice(0, 7)}`
                          : null}
                      </p>
                      {countItemModifiers(item) > 0 ? (
                        <p className="day-builder-item-modifiers">
                          <Settings2 size={12} aria-hidden="true" />{" "}
                          {countItemModifiers(item)} modifier
                          {countItemModifiers(item) === 1 ? "" : "s"}
                        </p>
                      ) : null}
                      {isExistingItem ? (
                        <span
                          className="day-builder-existing-badge"
                          title="From parent commit"
                        >
                          existing
                        </span>
                      ) : null}
                    </div>
                    <div className="day-builder-item-actions">
                      <button
                        type="button"
                        className="day-builder-icon-button"
                        aria-label="Edit modifiers"
                        onClick={() => onEditModifiers(itemIndex)}
                        disabled={disabled}
                        title="Edit modifiers"
                      >
                        <Settings2 size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="day-builder-icon-button day-builder-icon-danger"
                        aria-label="Remove workout from day"
                        onClick={() => onRemoveItem(itemIndex)}
                        disabled={disabled}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
          <div className="day-builder-item-affordances">
            <button
              type="button"
              className="btn-ghost"
              onClick={onTogglePicker}
              disabled={disabled}
              aria-expanded={isPickerOpen}
              aria-controls={`day-builder-picker-${dayIndex}`}
            >
              {isPickerOpen ? (
                <>
                  <X size={14} aria-hidden="true" /> Cancel
                </>
              ) : (
                <>
                  <Plus size={14} aria-hidden="true" /> Add workout
                </>
              )}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={onInsertAfter}
              disabled={disabled}
              title="Insert a new empty day after this one"
            >
              <Plus size={14} aria-hidden="true" /> Day after
            </button>
          </div>
          {isPickerOpen ? (
            <InlineWorkoutPicker
              id={`day-builder-picker-${dayIndex}`}
              onPick={onPickCommit}
            />
          ) : null}
        </>
      )}
    </li>
  );
}

function DayCardChrome(props: {
  day: ProgramDayPickerItem;
  dayIndex: number;
  viewMode: ViewMode;
  weekdayOffset: number;
  disabled?: boolean;
  isDragOverlay?: boolean;
}) {
  const { day, dayIndex, viewMode, weekdayOffset, isDragOverlay } = props;
  return (
    <div
      className="day-builder-card"
      data-rest={day.isRestDay || undefined}
      data-drag-overlay={isDragOverlay || undefined}
    >
      <div className="day-builder-card-header">
        <span className="day-builder-drag-handle" aria-hidden="true">
          <GripVertical size={14} />
        </span>
        <div className="day-builder-label-row">
          <span className="day-builder-label">
            {formatDayLabel(dayIndex, viewMode, weekdayOffset)}
          </span>
          {day.isRestDay ? (
            <span className="day-builder-rest-badge">
              <Moon size={12} aria-hidden="true" /> Rest
            </span>
          ) : null}
        </div>
      </div>
      <p className="day-builder-item-meta">
        {day.isRestDay
          ? "Rest day"
          : `${day.items.length} workout${day.items.length === 1 ? "" : "s"}`}
      </p>
    </div>
  );
}

// ─── Inline workout picker (renders below a day card) ──────────────
// Phase 59.1 (MT-174): replaces the prior `<WorkoutPickerDialog>` modal.
// The picker is now a sibling of the day's items list — no portal, no
// dialog chrome — so the host context matches bundle + workout `/new`.
// Two steps: pick a workout, then pick one of its commits. Picking a
// commit closes the inline section via the parent's `onPick` callback.

function InlineWorkoutPicker({
  id,
  onPick,
}: {
  id: string;
  onPick: (commit: WorkoutCommitListItem, workout: Workout) => void;
}) {
  const [selectedWorkout, setSelectedWorkout] = useState<Workout | null>(null);

  // Library-mirror picker — same hook that drives the log dialog and
  // the H.6 exercise pickers. Gate the query off once the user has
  // picked a workout so we don't refetch while step 2 (commit picker)
  // is on-screen.
  const {
    panelProps: pickerPanelProps,
    query: workoutsQuery,
    source: pickerSource,
    debouncedSearch: pickerDebouncedSearch,
  } = useWorkoutPickerFilters({
    ariaLabel: "Program day workout picker filters",
    enabled: selectedWorkout === null,
  });

  const commitsQuery = useQuery({
    queryKey: [
      "workout",
      selectedWorkout?.creator.username ?? "",
      selectedWorkout?.slug ?? "",
      "commits",
      { page: 1, per_page: 20 },
    ],
    queryFn: () =>
      getWorkoutCommits(
        selectedWorkout!.creator.username,
        selectedWorkout!.slug,
        { page: 1, per_page: 20 },
      ).then((res) => res.data.data),
    enabled: selectedWorkout !== null,
    staleTime: STALE_TIMES.commits,
  });

  return (
    <section
      id={id}
      className="day-builder-inline-picker program-picker-body"
      aria-label="Add workout to day"
    >
      {!selectedWorkout ? (
        <div className="unified-filter-picker-shell program-picker-shell">
          <UnifiedFilterPanel {...pickerPanelProps} />
          <div
            className="unified-filter-picker-results"
            data-source={pickerSource}
          >
            <div className="program-picker-results">
              {workoutsQuery.isLoading ? (
                <p className="library-loading">Loading...</p>
              ) : workoutsQuery.isError ? (
                <p className="library-error">
                  Couldn&apos;t load workouts.
                </p>
              ) : (workoutsQuery.data?.length ?? 0) === 0 ? (
                <p className="library-loading">
                  {programPickerEmptyStatePrompt(
                    pickerSource,
                    pickerDebouncedSearch,
                  )}
                </p>
              ) : (
                <ul className="program-picker-list">
                  {workoutsQuery.data!.map((w) => (
                    <li key={w.id}>
                      <button
                        type="button"
                        className="program-picker-row"
                        onClick={() => setSelectedWorkout(w)}
                      >
                        <span className="program-picker-row-name">
                          {w.name}
                        </span>
                        <span className="program-picker-row-meta">
                          by @{w.creator.username}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <p className="program-picker-selected">
            <strong>Workout:</strong> {selectedWorkout.name}
            <button
              type="button"
              className="btn-ghost program-picker-change"
              onClick={() => setSelectedWorkout(null)}
            >
              Change
            </button>
          </p>
          <div className="program-picker-results">
            {commitsQuery.isLoading ? (
              <p className="library-loading">Loading commits...</p>
            ) : commitsQuery.isError ? (
              <p className="library-error">
                Couldn&apos;t load commits.
              </p>
            ) : (commitsQuery.data?.length ?? 0) === 0 ? (
              <p className="library-loading">
                This workout has no commits yet.
              </p>
            ) : (
              <ul className="program-picker-list">
                {commitsQuery.data?.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="program-picker-row"
                      onClick={() => onPick(c, selectedWorkout)}
                    >
                      <span className="program-picker-row-name">
                        {c.hash.slice(0, 7)} — {c.name}
                      </span>
                      {c.message ? (
                        <span className="program-picker-row-meta">
                          {c.message.slice(0, 80)}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function programPickerEmptyStatePrompt(
  source: "library" | "hidden" | "public",
  debouncedSearch: string,
): string {
  if (debouncedSearch.length > 0) {
    return `No workouts match "${debouncedSearch}".`;
  }
  if (source === "public") return "No public workouts yet.";
  if (source === "hidden") return "No hidden workouts.";
  return "No workouts in your library yet.";
}

// ─── Helpers ───────────────────────────────────────────────────────

function formatDayLabel(
  index: number,
  viewMode: ViewMode,
  weekdayOffset: number
): string {
  if (viewMode === "index") {
    return `Day ${index + 1}`;
  }
  const wd = WEEKDAY_NAMES[(index + weekdayOffset) % 7];
  const weekNum = Math.floor((index + weekdayOffset) / 7) + 1;
  return `${wd} · week ${weekNum}`;
}
