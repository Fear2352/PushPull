"use client";

import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { ArrowLeftRight, X } from "lucide-react";
import {
  BundleCommitDiff,
  type BundleDiffSections,
} from "./BundleCommitDiff";
import {
  WorkoutCommitDiff,
  mapWorkoutCommitDiff,
} from "./WorkoutCommitDiff";
import {
  ProgramCommitDiff,
  mapProgramCommitDiff,
} from "./ProgramCommitDiff";
import { diffBundleCommits } from "@/lib/api/bundles";
import { diffWorkoutCommits } from "@/lib/api/workouts";
import { diffProgramCommits } from "@/lib/api/programs";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  BundleExerciseSnapshot,
  ExerciseBundleCommit,
  ProgramCommit,
  WorkoutCommit,
  CommitDiff as CommitDiffData,
} from "@/lib/types";

/**
 * Compare-mode diff panel rendered below the commit graph when the user
 * has selected two commits.
 *
 * Phase 11 wires this for bundles only (the only repo type that exists
 * today). Phases 13/15 will add `WorkoutCommitDiffPanel` and
 * `ProgramCommitDiffPanel` shells that follow the same pattern but
 * render the diff via repo-type-specific visualizers (workouts: nested
 * block tree, programs: day grid).
 *
 * The panel handles:
 *   - Fetching the diff via `GET /exercise-bundles/{id}/commits/{src}/diff/{tgt}`
 *   - Loading / error states
 *   - Mapping the backend `CommitDiff<T>` response (which has
 *     `{ added, removed, modified, unchanged }`) into the
 *     `BundleDiffSections` shape (`{ added, removed, unchanged }`).
 *     For bundles, `modified` is folded into add+remove pairs because a
 *     bundle slot only carries an exercise reference — any change is
 *     functionally an add-remove. Workouts (Phase 13) will need true
 *     `modified` tracking for block field edits.
 *   - A clear button that bubbles up to the parent so the parent can
 *     reset its selection state.
 */
export interface CommitDiffPanelProps {
  ownerUsername: string;
  bundleSlug: string;
  /** First commit clicked — rendered in the LEFT column ("source"). */
  sourceCommit: Pick<ExerciseBundleCommit, "id" | "hash" | "name">;
  /** Second commit clicked — rendered in the RIGHT column ("target"). */
  targetCommit: Pick<ExerciseBundleCommit, "id" | "hash" | "name">;
  onClear: () => void;
}

export function BundleCommitDiffPanel({
  ownerUsername,
  bundleSlug,
  sourceCommit,
  targetCommit,
  onClear,
}: CommitDiffPanelProps) {
  const sameCommit = sourceCommit.id === targetCommit.id;

  const diffQuery = useQuery({
    queryKey: [
      "bundle",
      ownerUsername,
      bundleSlug,
      "diff",
      sourceCommit.id,
      targetCommit.id,
    ] as const,
    queryFn: () =>
      diffBundleCommits(
        ownerUsername,
        bundleSlug,
        sourceCommit.id,
        targetCommit.id
      ).then((res) => res.data.data),
    enabled: !sameCommit,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const sections = diffQuery.data
    ? mapBundleCommitDiff(diffQuery.data)
    : null;

  return (
    <section
      className="commit-diff-panel"
      aria-label={`Diff between ${sourceCommit.hash.slice(0, 7)} and ${targetCommit.hash.slice(0, 7)}`}
    >
      <header className="commit-diff-panel-header">
        <h3 className="commit-diff-panel-title">
          <ArrowLeftRight size={16} aria-hidden="true" />
          Compare commits
        </h3>
        <div className="commit-diff-panel-pair">
          <span className="commit-diff-panel-side" data-side="source">
            <span className="commit-diff-panel-hash">
              {sourceCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{sourceCommit.name}</span>
          </span>
          <span aria-hidden="true">→</span>
          <span className="commit-diff-panel-side" data-side="target">
            <span className="commit-diff-panel-hash">
              {targetCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{targetCommit.name}</span>
          </span>
        </div>
        <button
          type="button"
          className="commit-diff-panel-clear"
          onClick={onClear}
          aria-label="Clear comparison"
        >
          <X size={14} aria-hidden="true" />
          Clear
        </button>
      </header>

      {sameCommit ? (
        <p className="commit-diff-panel-note">
          Pick a different commit to compare against.
        </p>
      ) : diffQuery.isLoading ? (
        <p className="commit-diff-panel-note" role="status" aria-busy="true">
          Loading diff…
        </p>
      ) : diffQuery.isError ? (
        <p className="commit-diff-panel-note" role="alert">
          Couldn&apos;t load this diff. Try again.
        </p>
      ) : sections ? (
        <BundleCommitDiff
          sections={sections}
          sourceLabel={`${sourceCommit.hash.slice(0, 7)} (source)`}
          targetLabel={`${targetCommit.hash.slice(0, 7)} (target)`}
        />
      ) : null}
    </section>
  );
}

/**
 * Convert the backend `CommitDiff<BundleExerciseSnapshot>` shape into
 * `BundleDiffSections` for the presentational component. Folds
 * `modified` entries into add+remove pairs because bundle snapshots
 * only carry an exercise id — there's no field-level change to render.
 *
 * If the backend ever starts emitting `modified` for bundles (e.g.,
 * future order_index fields) this mapping will continue to be safe but
 * may grow noisier — at that point we'd want a dedicated "modified"
 * row in BundleCommitDiff.
 */
export function mapBundleCommitDiff(
  diff: CommitDiffData<BundleExerciseSnapshot>
): BundleDiffSections {
  const added: BundleExerciseSnapshot[] = [...diff.added];
  const removed: BundleExerciseSnapshot[] = [...diff.removed];
  if (diff.modified && diff.modified.length > 0) {
    for (const item of diff.modified) {
      // Render as a remove + add so the user sees both sides.
      removed.push(item);
      added.push(item);
    }
  }
  return {
    added,
    removed,
    unchanged: [...diff.unchanged],
  };
}

// ── Workout variant ─────────────────────────────────────────────────────

export interface WorkoutCommitDiffPanelProps {
  ownerUsername: string;
  workoutSlug: string;
  /** First commit clicked — rendered in the LEFT column ("source"). */
  sourceCommit: Pick<WorkoutCommit, "id" | "hash" | "name">;
  /** Second commit clicked — rendered in the RIGHT column ("target"). */
  targetCommit: Pick<WorkoutCommit, "id" | "hash" | "name">;
  onClear: () => void;
}

/**
 * Compare-mode diff shell for workout commits. Same shape as the bundle
 * variant but fetches `diffWorkoutCommits` and renders `WorkoutCommitDiff`.
 * Workouts have a meaningful `modified` array (block field edits) so the
 * mapper preserves it as a separate category instead of folding it.
 */
export function WorkoutCommitDiffPanel({
  ownerUsername,
  workoutSlug,
  sourceCommit,
  targetCommit,
  onClear,
}: WorkoutCommitDiffPanelProps) {
  const sameCommit = sourceCommit.id === targetCommit.id;

  const diffQuery = useQuery({
    queryKey: [
      "workout",
      ownerUsername,
      workoutSlug,
      "diff",
      sourceCommit.id,
      targetCommit.id,
    ] as const,
    queryFn: () =>
      diffWorkoutCommits(
        ownerUsername,
        workoutSlug,
        sourceCommit.id,
        targetCommit.id
      ).then((res) => res.data.data),
    enabled: !sameCommit,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const sections = diffQuery.data ? mapWorkoutCommitDiff(diffQuery.data) : null;

  return (
    <section
      className="commit-diff-panel"
      aria-label={`Diff between ${sourceCommit.hash.slice(0, 7)} and ${targetCommit.hash.slice(0, 7)}`}
    >
      <header className="commit-diff-panel-header">
        <h3 className="commit-diff-panel-title">
          <ArrowLeftRight size={16} aria-hidden="true" />
          Compare commits
        </h3>
        <div className="commit-diff-panel-pair">
          <span className="commit-diff-panel-side" data-side="source">
            <span className="commit-diff-panel-hash">
              {sourceCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{sourceCommit.name}</span>
          </span>
          <span aria-hidden="true">→</span>
          <span className="commit-diff-panel-side" data-side="target">
            <span className="commit-diff-panel-hash">
              {targetCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{targetCommit.name}</span>
          </span>
        </div>
        <button
          type="button"
          className="commit-diff-panel-clear"
          onClick={onClear}
          aria-label="Clear comparison"
        >
          <X size={14} aria-hidden="true" />
          Clear
        </button>
      </header>

      {sameCommit ? (
        <p className="commit-diff-panel-note">
          Pick a different commit to compare against.
        </p>
      ) : diffQuery.isLoading ? (
        <p className="commit-diff-panel-note" role="status" aria-busy="true">
          Loading diff…
        </p>
      ) : diffQuery.isError ? (
        <p className="commit-diff-panel-note" role="alert">
          Couldn&apos;t load this diff. Try again.
        </p>
      ) : sections ? (
        <WorkoutCommitDiff
          sections={sections}
          sourceLabel={`${sourceCommit.hash.slice(0, 7)} (source)`}
          targetLabel={`${targetCommit.hash.slice(0, 7)} (target)`}
        />
      ) : null}
    </section>
  );
}

// ── Program variant ─────────────────────────────────────────────────────

export interface ProgramCommitDiffPanelProps {
  ownerUsername: string;
  programSlug: string;
  /** First commit clicked — rendered in the LEFT column ("source"). */
  sourceCommit: Pick<ProgramCommit, "id" | "hash" | "name">;
  /** Second commit clicked — rendered in the RIGHT column ("target"). */
  targetCommit: Pick<ProgramCommit, "id" | "hash" | "name">;
  onClear: () => void;
}

/**
 * Compare-mode diff shell for program commits. Same shape as the
 * bundle/workout variants — fetches `diffProgramCommits` and renders
 * `ProgramCommitDiff`. The response body is wrapped in a `data:`
 * envelope (matches the bundle + workout variants).
 */
export function ProgramCommitDiffPanel({
  ownerUsername,
  programSlug,
  sourceCommit,
  targetCommit,
  onClear,
}: ProgramCommitDiffPanelProps) {
  const sameCommit = sourceCommit.id === targetCommit.id;

  const diffQuery = useQuery({
    queryKey: [
      "program",
      ownerUsername,
      programSlug,
      "diff",
      sourceCommit.id,
      targetCommit.id,
    ] as const,
    queryFn: () =>
      diffProgramCommits(
        ownerUsername,
        programSlug,
        sourceCommit.id,
        targetCommit.id
      ).then((res) => res.data.data),
    enabled: !sameCommit,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const sections = diffQuery.data ? mapProgramCommitDiff(diffQuery.data) : null;

  return (
    <section
      className="commit-diff-panel"
      aria-label={`Diff between ${sourceCommit.hash.slice(0, 7)} and ${targetCommit.hash.slice(0, 7)}`}
    >
      <header className="commit-diff-panel-header">
        <h3 className="commit-diff-panel-title">
          <ArrowLeftRight size={16} aria-hidden="true" />
          Compare commits
        </h3>
        <div className="commit-diff-panel-pair">
          <span className="commit-diff-panel-side" data-side="source">
            <span className="commit-diff-panel-hash">
              {sourceCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{sourceCommit.name}</span>
          </span>
          <span aria-hidden="true">→</span>
          <span className="commit-diff-panel-side" data-side="target">
            <span className="commit-diff-panel-hash">
              {targetCommit.hash.slice(0, 7)}
            </span>
            <span className="commit-diff-panel-name">{targetCommit.name}</span>
          </span>
        </div>
        <button
          type="button"
          className="commit-diff-panel-clear"
          onClick={onClear}
          aria-label="Clear comparison"
        >
          <X size={14} aria-hidden="true" />
          Clear
        </button>
      </header>

      {sameCommit ? (
        <p className="commit-diff-panel-note">
          Pick a different commit to compare against.
        </p>
      ) : diffQuery.isLoading ? (
        <p className="commit-diff-panel-note" role="status" aria-busy="true">
          Loading diff…
        </p>
      ) : diffQuery.isError ? (
        <p className="commit-diff-panel-note" role="alert">
          Couldn&apos;t load this diff. Try again.
        </p>
      ) : sections ? (
        <ProgramCommitDiff sections={sections} />
      ) : null}
    </section>
  );
}
