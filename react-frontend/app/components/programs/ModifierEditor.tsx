"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, X } from "lucide-react";
import { getWorkoutCommit } from "@/lib/api/workouts";
import { STALE_TIMES } from "@/lib/queryClient";
import {
  getItemModifier,
  setItemModifier,
  type ProgramDayItemPickerItem,
} from "@/components/programs/dayTree";
import type {
  WorkoutBlock,
  WorkoutBlockExercise,
  WorkoutCommit,
  WorkoutModifierPayload,
} from "@/lib/types";

/**
 * Per-item modifier editor. Opens in a dialog from the day builder.
 * Fetches the pinned workout commit (by id from the item snapshot) and
 * walks its block tree to render inline +/- controls for every
 * modifiable field:
 *
 *   - block.sets
 *   - block.rest_after_round_seconds
 *   - exercise.target_rep_range_min
 *   - exercise.target_rep_range_max
 *
 * The user never edits the underlying workout — the editor stores deltas
 * in `workout_modifier_json.modifiers[]`, keyed by `target_uuid` +
 * `target_type` + `field`. At read time the backend's
 * `WorkoutModifierService` applies these deltas to the pinned commit's
 * snapshot. The commit itself is never mutated.
 *
 * The editor is a pure-presentation dialog: it reads the current
 * modifiers from the picker item and emits a fresh
 * `WorkoutModifierPayload | null` via `onChange` every time the user
 * nudges a delta.
 */
export interface ModifierEditorProps {
  item: ProgramDayItemPickerItem;
  onChange: (modifiers: WorkoutModifierPayload | null) => void;
  onClose: () => void;
}

export function ModifierEditor({
  item,
  onChange,
  onClose,
}: ModifierEditorProps) {
  const { workoutCommitSnapshot } = item;

  const commitQuery = useQuery({
    queryKey: [
      "workout",
      workoutCommitSnapshot.ownerUsername,
      workoutCommitSnapshot.workoutSlug,
      "commit",
      workoutCommitSnapshot.commitId,
    ],
    queryFn: () =>
      getWorkoutCommit(
        workoutCommitSnapshot.ownerUsername,
        workoutCommitSnapshot.workoutSlug,
        workoutCommitSnapshot.commitId
      ).then((res) => res.data.data),
    staleTime: STALE_TIMES.commits,
    enabled:
      workoutCommitSnapshot.ownerUsername !== "" &&
      workoutCommitSnapshot.workoutSlug !== "",
  });

  // Body-scroll lock while the dialog is open
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, []);

  // Escape-to-close
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const applyDelta = (
    targetUuid: string,
    targetType: "block" | "exercise",
    field: "sets" | "rest_after_round_seconds" | "target_rep_range_min" | "target_rep_range_max",
    nextDelta: number
  ) => {
    const nextItem = setItemModifier(item, targetUuid, targetType, field, nextDelta);
    onChange(nextItem.modifiers);
  };

  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        className="dialog-panel modifier-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modifier-editor-title"
      >
        <header className="dialog-header">
          <div>
            <h2 id="modifier-editor-title" className="dialog-title">
              Modifiers — {workoutCommitSnapshot.workoutName}
            </h2>
            <p className="dialog-subtitle">
              {workoutCommitSnapshot.commitName}
              {workoutCommitSnapshot.commitHash
                ? ` · ${workoutCommitSnapshot.commitHash.slice(0, 7)}`
                : null}
            </p>
          </div>
          <button
            type="button"
            className="dialog-close"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="dialog-body modifier-editor-body">
          {commitQuery.isLoading ? (
            <p className="library-loading">Loading workout commit...</p>
          ) : commitQuery.isError || !commitQuery.data ? (
            <p className="library-error">
              Couldn&apos;t load the pinned workout commit. Modifiers can&apos;t
              be edited without the source tree.
            </p>
          ) : (
            <ModifierTree
              commit={commitQuery.data}
              item={item}
              applyDelta={applyDelta}
            />
          )}
        </div>

        <footer className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

// ─── Inner tree renderer ─────────────────────────────────────────

function ModifierTree({
  commit,
  item,
  applyDelta,
}: {
  commit: WorkoutCommit;
  item: ProgramDayItemPickerItem;
  applyDelta: (
    targetUuid: string,
    targetType: "block" | "exercise",
    field: "sets" | "rest_after_round_seconds" | "target_rep_range_min" | "target_rep_range_max",
    nextDelta: number
  ) => void;
}) {
  const blocks = useMemo(
    () => [...(commit.blocks ?? [])].sort((a, b) => a.order_index - b.order_index),
    [commit.blocks]
  );

  if (blocks.length === 0) {
    return (
      <p className="library-loading">
        This workout commit has no blocks — nothing to modify.
      </p>
    );
  }

  return (
    <ol className="modifier-editor-blocks">
      {blocks.map((block, index) => (
        <BlockNode
          key={block.uuid}
          block={block}
          index={index}
          depth={0}
          item={item}
          applyDelta={applyDelta}
        />
      ))}
    </ol>
  );
}

function BlockNode({
  block,
  index,
  depth,
  item,
  applyDelta,
}: {
  block: WorkoutBlock;
  index: number;
  depth: number;
  item: ProgramDayItemPickerItem;
  applyDelta: (
    targetUuid: string,
    targetType: "block" | "exercise",
    field: "sets" | "rest_after_round_seconds" | "target_rep_range_min" | "target_rep_range_max",
    nextDelta: number
  ) => void;
}) {
  const setsDelta = getItemModifier(item, block.uuid, "block", "sets");
  const restDelta = getItemModifier(
    item,
    block.uuid,
    "block",
    "rest_after_round_seconds"
  );

  const exercises = [...(block.exercises ?? [])].sort(
    (a, b) => a.order_index - b.order_index
  );
  const children = [...(block.children ?? [])].sort(
    (a, b) => a.order_index - b.order_index
  );

  return (
    <li
      className="modifier-editor-block"
      data-depth={depth}
      style={{ marginLeft: depth > 0 ? `${depth * 16}px` : undefined }}
    >
      <header className="modifier-editor-block-header">
        <span className="modifier-editor-block-label">
          {depth === 0 ? `Block ${index + 1}` : `Sub-block ${index + 1}`}
        </span>
        <span className="modifier-editor-block-type">
          {block.block_type}
        </span>
      </header>

      <div className="modifier-editor-field-row">
        <span className="modifier-editor-field-label">Sets</span>
        <span className="modifier-editor-base">base {block.sets}</span>
        <DeltaControl
          value={setsDelta}
          onChange={(next) => applyDelta(block.uuid, "block", "sets", next)}
          ariaLabel={`Sets delta for block ${index + 1}`}
        />
        <span className="modifier-editor-effective">
          = {Math.max(1, block.sets + setsDelta)}
        </span>
      </div>

      <div className="modifier-editor-field-row">
        <span className="modifier-editor-field-label">Rest (s)</span>
        <span className="modifier-editor-base">
          base {block.rest_after_round_seconds ?? 0}
        </span>
        <DeltaControl
          value={restDelta}
          onChange={(next) =>
            applyDelta(block.uuid, "block", "rest_after_round_seconds", next)
          }
          ariaLabel={`Rest delta for block ${index + 1}`}
        />
        <span className="modifier-editor-effective">
          = {Math.max(0, (block.rest_after_round_seconds ?? 0) + restDelta)}
        </span>
      </div>

      {exercises.length > 0 ? (
        <ul className="modifier-editor-exercises">
          {exercises.map((ex) => (
            <ExerciseNode
              key={ex.uuid}
              exercise={ex}
              item={item}
              applyDelta={applyDelta}
            />
          ))}
        </ul>
      ) : null}

      {children.length > 0 ? (
        <ol className="modifier-editor-children">
          {children.map((child, childIndex) => (
            <BlockNode
              key={child.uuid}
              block={child}
              index={childIndex}
              depth={depth + 1}
              item={item}
              applyDelta={applyDelta}
            />
          ))}
        </ol>
      ) : null}
    </li>
  );
}

function ExerciseNode({
  exercise,
  item,
  applyDelta,
}: {
  exercise: WorkoutBlockExercise;
  item: ProgramDayItemPickerItem;
  applyDelta: (
    targetUuid: string,
    targetType: "block" | "exercise",
    field: "sets" | "rest_after_round_seconds" | "target_rep_range_min" | "target_rep_range_max",
    nextDelta: number
  ) => void;
}) {
  const repMinDelta = getItemModifier(
    item,
    exercise.uuid,
    "exercise",
    "target_rep_range_min"
  );
  const repMaxDelta = getItemModifier(
    item,
    exercise.uuid,
    "exercise",
    "target_rep_range_max"
  );
  const baseMin = exercise.target_rep_range_min ?? 0;
  const baseMax = exercise.target_rep_range_max ?? 0;

  return (
    <li className="modifier-editor-exercise">
      <p className="modifier-editor-exercise-name">{exercise.exercise.name}</p>
      <div className="modifier-editor-field-row">
        <span className="modifier-editor-field-label">Min reps</span>
        <span className="modifier-editor-base">base {baseMin}</span>
        <DeltaControl
          value={repMinDelta}
          onChange={(next) =>
            applyDelta(exercise.uuid, "exercise", "target_rep_range_min", next)
          }
          ariaLabel={`Min reps delta for ${exercise.exercise.name}`}
        />
        <span className="modifier-editor-effective">
          = {Math.max(0, baseMin + repMinDelta)}
        </span>
      </div>
      <div className="modifier-editor-field-row">
        <span className="modifier-editor-field-label">Max reps</span>
        <span className="modifier-editor-base">base {baseMax}</span>
        <DeltaControl
          value={repMaxDelta}
          onChange={(next) =>
            applyDelta(exercise.uuid, "exercise", "target_rep_range_max", next)
          }
          ariaLabel={`Max reps delta for ${exercise.exercise.name}`}
        />
        <span className="modifier-editor-effective">
          = {Math.max(0, baseMax + repMaxDelta)}
        </span>
      </div>
    </li>
  );
}

function DeltaControl({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (next: number) => void;
  ariaLabel: string;
}) {
  // Keep the controlled input in sync with the external value
  const [local, setLocal] = useState(String(value));
  const [lastSeen, setLastSeen] = useState(value);
  if (value !== lastSeen) {
    setLastSeen(value);
    setLocal(String(value));
  }
  return (
    <div className="modifier-editor-delta">
      <button
        type="button"
        className="modifier-editor-delta-button"
        aria-label={`Decrease ${ariaLabel}`}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={12} aria-hidden="true" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        className="modifier-editor-delta-input"
        value={local}
        aria-label={ariaLabel}
        onChange={(e) => {
          const raw = e.target.value;
          setLocal(raw);
          if (raw === "" || raw === "-") return;
          const parsed = Number(raw);
          if (Number.isInteger(parsed)) onChange(parsed);
        }}
        onBlur={() => setLocal(String(value))}
      />
      <button
        type="button"
        className="modifier-editor-delta-button"
        aria-label={`Increase ${ariaLabel}`}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
