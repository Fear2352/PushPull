"use client";

import Link from "next/link";
import type {
  WorkoutCommit,
  WorkoutBlock,
  WorkoutBlockExercise,
} from "@/lib/types";
import { isDeletedExerciseStub } from "@/lib/types";
import { repoUrl } from "@/lib/urls/repoUrls";

/**
 * Read-only renderer for a workout commit's block tree. Shown on the
 * Content tab of the workout repo detail page.
 *
 * Renders the interleaved item sequence exactly as stored by the
 * backend: each block's `exercises[]` and `children[]` arrays are
 * merged into one list sorted by `order_index`, matching what a
 * logging session will iterate and what the user saw in the editor.
 *
 * This replaces the Phase 13 "exercises first, then children"
 * rendering which was a latent bug (see Audit 19 #3 /
 * `workout_block_rework.md`).
 */

type DisplayItem =
  | { kind: "exercise"; data: WorkoutBlockExercise }
  | { kind: "block"; data: WorkoutBlock };

/**
 * Merge a block's `exercises[]` and `children[]` arrays into a single
 * sorted list. Array position follows the shared `order_index`
 * sequence enforced by `WorkoutCommitService::resolveBlockTreeRecursive`.
 */
function interleaveBlockChildren(block: WorkoutBlock): DisplayItem[] {
  const out: DisplayItem[] = [];
  for (const ex of block.exercises ?? []) {
    out.push({ kind: "exercise", data: ex });
  }
  for (const ch of block.children ?? []) {
    out.push({ kind: "block", data: ch });
  }
  return out.sort((a, b) => a.data.order_index - b.data.order_index);
}

export function WorkoutCommitContent({ commit }: { commit: WorkoutCommit }) {
  if (!commit.blocks || commit.blocks.length === 0) {
    return (
      <p className="repo-detail-note">
        This commit has no blocks. (This shouldn&apos;t happen under Option 3 —
        please report it if you see this.)
      </p>
    );
  }
  return (
    <div className="repo-commit-content">
      <div className="repo-commit-meta">
        <span className="repo-commit-hash">{commit.hash.slice(0, 7)}</span>
        <span className="repo-commit-name">{commit.name}</span>
        {commit.message ? (
          <p className="repo-commit-message">{commit.message}</p>
        ) : null}
      </div>
      <ol className="workout-content-list">
        {sortedByOrder(commit.blocks).map((block, index) => (
          <BlockNode
            key={block.uuid}
            block={block}
            index={index}
            depth={0}
          />
        ))}
      </ol>
    </div>
  );
}

function BlockNode({
  block,
  index,
  depth,
}: {
  block: WorkoutBlock;
  index: number;
  depth: number;
}) {
  const displayItems = interleaveBlockChildren(block);

  return (
    <li
      className="workout-content-block"
      data-depth={depth}
      style={{ marginLeft: depth > 0 ? `${depth * 16}px` : undefined }}
    >
      <header className="workout-content-block-header">
        <span className="workout-content-block-index">
          {depth === 0 ? `Block ${index + 1}` : `Sub-block ${index + 1}`}
        </span>
        <span className="workout-content-block-type">
          {humanizeBlockType(block.block_type)}
        </span>
        <span className="workout-content-block-meta">
          {block.sets} × set{block.sets === 1 ? "" : "s"}
          {block.rest_after_round_seconds != null
            ? ` · rest ${block.rest_after_round_seconds}s`
            : null}
        </span>
      </header>

      {displayItems.length > 0 ? (
        <ol className="workout-content-items">
          {displayItems.map((item, itemIndex) => {
            if (item.kind === "exercise") {
              return (
                <ExerciseRow
                  key={`ex-${item.data.uuid}`}
                  exercise={item.data}
                  displayIndex={itemIndex}
                />
              );
            }
            return (
              <BlockNode
                key={`block-${item.data.uuid}`}
                block={item.data}
                index={itemIndex}
                depth={depth + 1}
              />
            );
          })}
        </ol>
      ) : null}
    </li>
  );
}

function ExerciseRow({
  exercise,
  displayIndex,
}: {
  exercise: WorkoutBlockExercise;
  displayIndex: number;
}) {
  // Soft-deleted exercises still appear inside committed workout snapshots
  // but arrive as a stub object with null id/name from the backend. Render
  // them muted with no navigation link. See Audit 13 #20 / Audit 22.
  const deleted = isDeletedExerciseStub(exercise.exercise);
  return (
    <li
      className="workout-content-exercise"
      data-deleted={deleted ? "true" : undefined}
    >
      <span className="bundle-picker-order">{displayIndex + 1}</span>
      <div className="workout-content-exercise-body">
        <p className="bundle-picker-item-name">
          {deleted ? (
            <span
              className="bundle-picker-deleted-label"
              title="This exercise has been deleted."
            >
              [exercise deleted]
            </span>
          ) : (
            <Link href={repoUrl("exercises", exercise.exercise.creator.username, exercise.exercise.slug)}>
              {exercise.exercise.name}
            </Link>
          )}
        </p>
        {!deleted && exercise.exercise.description ? (
          <p className="bundle-picker-item-desc">
            {exercise.exercise.description}
          </p>
        ) : null}
        {exercise.target_rep_range_min != null &&
        exercise.target_rep_range_max != null ? (
          <p className="workout-content-rep-range">
            {exercise.target_rep_range_min === exercise.target_rep_range_max
              ? `${exercise.target_rep_range_min} reps`
              : `${exercise.target_rep_range_min}–${exercise.target_rep_range_max} reps`}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function sortedByOrder<T extends { order_index: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.order_index - b.order_index);
}

function humanizeBlockType(name: string): string {
  return name
    .split("_")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}
