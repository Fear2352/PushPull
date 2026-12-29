"use client";

import { Minus, Pencil, Plus } from "lucide-react";
import type {
  WorkoutBlockDiffEntry,
  WorkoutBlockExerciseDiffEntry,
  WorkoutCommitDiffResponse,
  WorkoutDiffModifiedEntry,
} from "@/lib/types";

/**
 * Two-column diff view for workout commits. The left column shows the
 * source commit, the right column shows the target. Items are matched
 * by UUID and coloured per the architecture doc → Commit Diff View:
 *
 *   - green background (target) / empty (source) → added in target
 *   - red   background (source) / empty (target) → removed in source
 *   - amber background (both)                    → modified
 *   - neutral bg (both)                          → unchanged
 *
 * **Phase 14 rework note (Audit 20)**: the backend's diff endpoint
 * returns a nested response with separate `blocks` and `exercises`
 * sub-objects, each containing `{added, removed, modified, unchanged}`.
 * Modified entries carry `{uuid, from, to}` pairs. The frontend used
 * to type it as a flat `CommitDiff<WorkoutBlock>` and the panel
 * silently rendered nothing for any non-empty diff. Fixed here.
 *
 * This renderer shows two visual sub-sections: "Block changes" and
 * "Exercise changes". Each sub-section is the standard two-column
 * diff layout.
 */

export interface WorkoutDiffSections {
  blocks: {
    added: WorkoutBlockDiffEntry[];
    removed: WorkoutBlockDiffEntry[];
    modified: WorkoutDiffModifiedEntry<WorkoutBlockDiffEntry>[];
    unchanged: WorkoutBlockDiffEntry[];
  };
  exercises: {
    added: WorkoutBlockExerciseDiffEntry[];
    removed: WorkoutBlockExerciseDiffEntry[];
    modified: WorkoutDiffModifiedEntry<WorkoutBlockExerciseDiffEntry>[];
    unchanged: WorkoutBlockExerciseDiffEntry[];
  };
}

export function WorkoutCommitDiff({
  sections,
  sourceLabel = "Before",
  targetLabel = "After",
}: {
  sections: WorkoutDiffSections;
  sourceLabel?: string;
  targetLabel?: string;
}) {
  const { blocks, exercises } = sections;
  const blocksHaveChanges =
    blocks.added.length > 0 ||
    blocks.removed.length > 0 ||
    blocks.modified.length > 0;
  const exercisesHaveChanges =
    exercises.added.length > 0 ||
    exercises.removed.length > 0 ||
    exercises.modified.length > 0;
  const noChanges = !blocksHaveChanges && !exercisesHaveChanges;

  return (
    <div className="workout-diff" aria-label="Workout diff">
      <div className="bundle-diff-header">
        <span className="bundle-diff-col-label" data-side="source">
          {sourceLabel}
        </span>
        <span className="bundle-diff-col-label" data-side="target">
          {targetLabel}
        </span>
      </div>

      {noChanges ? (
        <p className="bundle-diff-empty">No changes vs. the parent commit.</p>
      ) : null}

      {blocksHaveChanges ? (
        <>
          <h4 className="workout-diff-subsection">Block changes</h4>
          <BlockDiffRows
            added={blocks.added}
            removed={blocks.removed}
            modified={blocks.modified}
          />
        </>
      ) : null}

      {exercisesHaveChanges ? (
        <>
          <h4 className="workout-diff-subsection">Exercise changes</h4>
          <ExerciseDiffRows
            added={exercises.added}
            removed={exercises.removed}
            modified={exercises.modified}
          />
        </>
      ) : null}
    </div>
  );
}

// ── Block rows ─────────────────────────────────────────────────────────

function BlockDiffRows({
  added,
  removed,
  modified,
}: {
  added: WorkoutBlockDiffEntry[];
  removed: WorkoutBlockDiffEntry[];
  modified: WorkoutDiffModifiedEntry<WorkoutBlockDiffEntry>[];
}) {
  return (
    <>
      {removed.map((block) => (
        <div
          key={`block-removed-${block.uuid}`}
          className="bundle-diff-row"
          data-kind="removed"
        >
          <BlockDiffCell block={block} marker="removed" />
          <div className="bundle-diff-empty-cell" aria-hidden="true" />
        </div>
      ))}
      {added.map((block) => (
        <div
          key={`block-added-${block.uuid}`}
          className="bundle-diff-row"
          data-kind="added"
        >
          <div className="bundle-diff-empty-cell" aria-hidden="true" />
          <BlockDiffCell block={block} marker="added" />
        </div>
      ))}
      {modified.map((entry) => (
        <div
          key={`block-modified-${entry.uuid}`}
          className="bundle-diff-row"
          data-kind="modified"
        >
          <BlockDiffCell
            block={{ uuid: entry.uuid, ...entry.from }}
            marker="modified"
            side="source"
          />
          <BlockDiffCell
            block={{ uuid: entry.uuid, ...entry.to }}
            marker="modified"
            side="target"
          />
        </div>
      ))}
    </>
  );
}

function BlockDiffCell({
  block,
  marker,
  side,
}: {
  block: WorkoutBlockDiffEntry;
  marker: "added" | "removed" | "modified";
  side?: "source" | "target";
}) {
  return (
    <div
      className="bundle-diff-cell"
      data-marker={marker}
      aria-label={`${marker}: block ${block.uuid.slice(0, 6)}${
        side ? ` (${side})` : ""
      }`}
    >
      <span className="bundle-diff-marker" aria-hidden="true">
        {marker === "added" ? <Plus size={12} /> : null}
        {marker === "removed" ? <Minus size={12} /> : null}
        {marker === "modified" ? <Pencil size={12} /> : null}
      </span>
      <span className="bundle-diff-cell-body">
        <span className="bundle-diff-name">
          Block
          <code className="workout-diff-uuid">{block.uuid.slice(0, 6)}</code>
        </span>
        <span className="bundle-diff-desc">
          {block.sets} × set{block.sets === 1 ? "" : "s"} ·{" "}
          {block.rest_after_round_seconds ?? 0}s rest · order {block.order_index}
          {block.parent_block_uuid
            ? ` · parent ${block.parent_block_uuid.slice(0, 6)}`
            : ""}
        </span>
      </span>
    </div>
  );
}

// ── Exercise rows ──────────────────────────────────────────────────────

function ExerciseDiffRows({
  added,
  removed,
  modified,
}: {
  added: WorkoutBlockExerciseDiffEntry[];
  removed: WorkoutBlockExerciseDiffEntry[];
  modified: WorkoutDiffModifiedEntry<WorkoutBlockExerciseDiffEntry>[];
}) {
  return (
    <>
      {removed.map((ex) => (
        <div
          key={`ex-removed-${ex.uuid}`}
          className="bundle-diff-row"
          data-kind="removed"
        >
          <ExerciseDiffCell exercise={ex} marker="removed" />
          <div className="bundle-diff-empty-cell" aria-hidden="true" />
        </div>
      ))}
      {added.map((ex) => (
        <div
          key={`ex-added-${ex.uuid}`}
          className="bundle-diff-row"
          data-kind="added"
        >
          <div className="bundle-diff-empty-cell" aria-hidden="true" />
          <ExerciseDiffCell exercise={ex} marker="added" />
        </div>
      ))}
      {modified.map((entry) => (
        <div
          key={`ex-modified-${entry.uuid}`}
          className="bundle-diff-row"
          data-kind="modified"
        >
          <ExerciseDiffCell
            exercise={{ uuid: entry.uuid, ...entry.from }}
            marker="modified"
            side="source"
          />
          <ExerciseDiffCell
            exercise={{ uuid: entry.uuid, ...entry.to }}
            marker="modified"
            side="target"
          />
        </div>
      ))}
    </>
  );
}

function ExerciseDiffCell({
  exercise,
  marker,
  side,
}: {
  exercise: WorkoutBlockExerciseDiffEntry;
  marker: "added" | "removed" | "modified";
  side?: "source" | "target";
}) {
  return (
    <div
      className="bundle-diff-cell"
      data-marker={marker}
      aria-label={`${marker}: exercise ${exercise.uuid.slice(0, 6)}${
        side ? ` (${side})` : ""
      }`}
    >
      <span className="bundle-diff-marker" aria-hidden="true">
        {marker === "added" ? <Plus size={12} /> : null}
        {marker === "removed" ? <Minus size={12} /> : null}
        {marker === "modified" ? <Pencil size={12} /> : null}
      </span>
      <span className="bundle-diff-cell-body">
        <span className="bundle-diff-name">
          Exercise #{exercise.exercise_id}
          <code className="workout-diff-uuid">
            {exercise.uuid.slice(0, 6)}
          </code>
        </span>
        <span className="bundle-diff-desc">
          {exercise.target_rep_range_min != null &&
          exercise.target_rep_range_max != null
            ? `reps ${exercise.target_rep_range_min}–${exercise.target_rep_range_max}`
            : "no rep range"}{" "}
          · order {exercise.order_index} · parent{" "}
          {exercise.parent_block_uuid.slice(0, 6)}
        </span>
      </span>
    </div>
  );
}

// ── Mapper ─────────────────────────────────────────────────────────────

/**
 * Map the backend's nested `WorkoutCommitDiffResponse` into the
 * `WorkoutDiffSections` shape the presentational component expects.
 * The mapping is essentially an identity — the nested shape already
 * matches what the visualizer wants — but we normalise missing
 * `modified` arrays to `[]` defensively in case the backend ever omits
 * empty categories.
 */
export function mapWorkoutCommitDiff(
  diff: WorkoutCommitDiffResponse
): WorkoutDiffSections {
  return {
    blocks: {
      added: [...(diff.blocks.added ?? [])],
      removed: [...(diff.blocks.removed ?? [])],
      modified: [...(diff.blocks.modified ?? [])],
      unchanged: [...(diff.blocks.unchanged ?? [])],
    },
    exercises: {
      added: [...(diff.exercises.added ?? [])],
      removed: [...(diff.exercises.removed ?? [])],
      modified: [...(diff.exercises.modified ?? [])],
      unchanged: [...(diff.exercises.unchanged ?? [])],
    },
  };
}
