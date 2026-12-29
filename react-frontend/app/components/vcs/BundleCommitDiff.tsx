"use client";

import { Minus, Plus } from "lucide-react";
import type { BundleExerciseSnapshot } from "@/lib/types";
import { isDeletedExerciseStub } from "@/lib/types";

/**
 * Two-column diff view for bundle commits. The left column shows the
 * source commit (parent), the right column shows the target (editor
 * state). Items are matched by UUID and coloured per the architecture
 * doc → Commit Diff View:
 *
 *   - green background (target side) / empty (source side) → added in target
 *   - red background   (source side) / empty (target side) → removed in source
 *   - neutral bg (both sides) → unchanged (same uuid, same payload)
 *
 * This component is presentational — it takes pre-computed added /
 * removed / unchanged arrays and renders them. The caller can compute
 * the diff locally (Phase 10 new-commit page, against the parent commit's
 * cached snapshot) or fetch it from `GET /{type}/{id}/commits/{src}/diff/{tgt}`
 * (Phase 11 Graph tab → Compare mode).
 *
 * For Phase 10 we only need to diff a prospective new commit against its
 * parent, so the added/removed sets are computed client-side in the
 * editor — no extra API call. Phase 11 will reuse the same component with
 * the API response mapped into the same shape.
 */

export interface BundleDiffSections {
  added: BundleExerciseSnapshot[];
  removed: BundleExerciseSnapshot[];
  unchanged: BundleExerciseSnapshot[];
}

export function BundleCommitDiff({
  sections,
  sourceLabel = "Before",
  targetLabel = "After",
}: {
  sections: BundleDiffSections;
  sourceLabel?: string;
  targetLabel?: string;
}) {
  const { added, removed, unchanged } = sections;
  const noChanges = added.length === 0 && removed.length === 0;

  return (
    <div className="bundle-diff" aria-label="Bundle diff">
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

      {/* Removed rows — left column only */}
      {removed.map((item) => {
        const label = isDeletedExerciseStub(item.exercise)
          ? "deleted exercise"
          : item.exercise.name;
        return (
          <div
            key={`removed-${item.uuid}`}
            className="bundle-diff-row"
            data-kind="removed"
          >
            <DiffCell
              snapshot={item}
              marker="removed"
              aria-label={`Removed: ${label}`}
            />
            <div className="bundle-diff-empty-cell" aria-hidden="true" />
          </div>
        );
      })}

      {/* Added rows — right column only */}
      {added.map((item) => {
        const label = isDeletedExerciseStub(item.exercise)
          ? "deleted exercise"
          : item.exercise.name;
        return (
          <div
            key={`added-${item.uuid ?? item.exercise.id}`}
            className="bundle-diff-row"
            data-kind="added"
          >
            <div className="bundle-diff-empty-cell" aria-hidden="true" />
            <DiffCell
              snapshot={item}
              marker="added"
              aria-label={`Added: ${label}`}
            />
          </div>
        );
      })}

      {/* Unchanged rows — both columns identical */}
      {unchanged.map((item) => (
        <div
          key={`unchanged-${item.uuid}`}
          className="bundle-diff-row"
          data-kind="unchanged"
        >
          <DiffCell snapshot={item} marker="unchanged" />
          <DiffCell snapshot={item} marker="unchanged" />
        </div>
      ))}
    </div>
  );
}

function DiffCell({
  snapshot,
  marker,
  "aria-label": ariaLabel,
}: {
  snapshot: BundleExerciseSnapshot;
  marker: "added" | "removed" | "unchanged";
  "aria-label"?: string;
}) {
  // Soft-deleted exercises may appear in committed snapshots as a stub
  // object with null id/name (Audit 13 #20 / Audit 22). Render the
  // placeholder so the diff still shows that the slot exists without
  // leaking `null` into the DOM.
  const deleted = isDeletedExerciseStub(snapshot.exercise);
  return (
    <div
      className="bundle-diff-cell"
      data-marker={marker}
      data-deleted={deleted ? "true" : undefined}
      aria-label={ariaLabel}
    >
      <span className="bundle-diff-marker" aria-hidden="true">
        {marker === "added" ? <Plus size={12} /> : null}
        {marker === "removed" ? <Minus size={12} /> : null}
      </span>
      <span className="bundle-diff-cell-body">
        <span className="bundle-diff-name">
          {deleted ? "[exercise deleted]" : snapshot.exercise.name}
        </span>
        {!deleted && snapshot.exercise.description ? (
          <span className="bundle-diff-desc">
            {snapshot.exercise.description}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * Compute a diff between a parent commit's snapshot list and a draft
 * snapshot list. Matching is by `uuid`:
 *   - An item in `next` with a UUID that exists in `prev` → unchanged.
 *   - An item in `next` with a null UUID or a UUID that doesn't exist
 *     in `prev` → added.
 *   - An item in `prev` whose UUID doesn't appear in `next` → removed.
 *
 * For Phase 10 we don't surface `modified` as a distinct category — the
 * backend's CommitDiff type has it but bundle snapshots only carry an
 * exercise reference, so any change IS an add-remove pair on the UUID.
 * Phase 13 (workouts) will need modified tracking for block field edits.
 */
export function computeBundleDiff(
  prev: BundleExerciseSnapshot[],
  next: {
    uuid: string | null;
    exercise: BundleExerciseSnapshot["exercise"];
  }[]
): BundleDiffSections {
  const prevByUuid = new Map(prev.map((p) => [p.uuid, p] as const));
  const nextUuids = new Set(
    next.map((n) => n.uuid).filter((u): u is string => u !== null)
  );
  const added: BundleExerciseSnapshot[] = [];
  const unchanged: BundleExerciseSnapshot[] = [];
  for (const item of next) {
    if (item.uuid === null || !prevByUuid.has(item.uuid)) {
      added.push({
        // Synthesise a uuid-less snapshot for the diff view — the
        // BundleCommitDiff component only reads `uuid` for the row key
        // so a temporary id is fine.
        uuid: item.uuid ?? `new-${item.exercise.id}`,
        exercise: item.exercise,
      });
    } else {
      unchanged.push(prevByUuid.get(item.uuid)!);
    }
  }
  const removed: BundleExerciseSnapshot[] = [];
  for (const item of prev) {
    if (!nextUuids.has(item.uuid)) {
      removed.push(item);
    }
  }
  return { added, removed, unchanged };
}
