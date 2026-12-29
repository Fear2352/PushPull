"use client";

import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CommitGraph,
  type CommitGraphSelectionEntry,
} from "@/components/vcs/CommitGraph";
import {
  GraphModeSelector,
  type GraphMode,
} from "@/components/vcs/GraphModeSelector";
import { BundleCommitDiffPanel } from "@/components/vcs/CommitDiffPanel";
import { getBundleCommits } from "@/lib/api/bundles";
import { STALE_TIMES } from "@/lib/queryClient";
import type { CommitGraphInput } from "@/components/vcs/commitGraphLayout";
import type { ExerciseBundleCommitListItem } from "@/lib/types";

/**
 * Bundle-specific Graph tab. Holds the commit fetch query, the active
 * graph mode, and the selection state for Compare. The actual graph
 * rendering and node card styling is delegated to the generic
 * `CommitGraph` component.
 *
 * UI Polish Phase 63 (MT-182): Merge + Squash modes were hidden at the
 * UI layer. Backend routes / services stay intact; this file no longer
 * dispatches to them. View + Compare are the only modes the user sees.
 */
export interface BundleGraphTabProps {
  /**
   * Repo owner's username — the `{user:username}` URL segment for every
   * bundle-scoped API call this tab makes.
   */
  ownerUsername: string;
  /** Current slug of the bundle — the `{type:slug}` URL segment. */
  bundleSlug: string;
  /**
   * Called when the user clicks a commit in View mode. The callback
   * receives the id + hash so callers can write either to the URL.
   */
  onViewCommit: (commit: { id: number; hash: string }) => void;
}

const COMMITS_PER_PAGE = 50;

export function BundleGraphTab({
  ownerUsername,
  bundleSlug,
  onViewCommit,
}: BundleGraphTabProps) {
  // ── Mode + selection state ─────────────────────────────────────────
  const [mode, setMode] = useState<GraphMode>("view");
  const [firstSelectionId, setFirstSelectionId] = useState<number | null>(null);
  const [secondSelectionId, setSecondSelectionId] = useState<number | null>(null);
  const [page, setPage] = useState(1);

  // ── Commits (paginated) ────────────────────────────────────────────
  const commitsQuery = useQuery({
    queryKey: [
      "bundle",
      ownerUsername,
      bundleSlug,
      "commits",
      { page, per_page: COMMITS_PER_PAGE },
    ],
    queryFn: () =>
      getBundleCommits(ownerUsername, bundleSlug, {
        page,
        per_page: COMMITS_PER_PAGE,
      }).then((res) => res.data),
    staleTime: STALE_TIMES.commits,
  });

  // Maintain an accumulated list across pages so "Load more" appends.
  // Uses the React 19 "set state during render" sentinel pattern.
  const [accumulated, setAccumulated] = useState<ExerciseBundleCommitListItem[]>([]);
  const [accumulatedTotal, setAccumulatedTotal] = useState<number | null>(null);
  const [lastAppendedKey, setLastAppendedKey] = useState<string | null>(null);

  if (commitsQuery.data) {
    const key = `${page}-${commitsQuery.data.data.length}-${commitsQuery.data.data[0]?.id ?? "empty"}`;
    if (key !== lastAppendedKey) {
      setLastAppendedKey(key);
      if (page === 1) {
        setAccumulated(commitsQuery.data.data);
      } else {
        const seen = new Set(accumulated.map((c) => c.id));
        const merged = [
          ...accumulated,
          ...commitsQuery.data.data.filter((c) => !seen.has(c.id)),
        ];
        setAccumulated(merged);
      }
      setAccumulatedTotal(commitsQuery.data.total);
    }
  }

  const commitsForGraph = useMemo<CommitGraphInput[]>(
    () => accumulated.map((c) => ({
      id: c.id,
      hash: c.hash,
      name: c.name,
      message: c.message,
      parent_commit_id: c.parent_commit_id,
      merge_parent_commit_id: c.merge_parent_commit_id,
      creator: c.creator,
      created_at: c.created_at,
    })),
    [accumulated]
  );

  // ── Selection map ─────────────────────────────────────────────────
  const selection = useMemo(() => {
    const map = new Map<number, CommitGraphSelectionEntry>();
    if (firstSelectionId != null) {
      map.set(firstSelectionId, { state: "first" });
    }
    if (secondSelectionId != null) {
      map.set(secondSelectionId, { state: "second" });
    }
    return map;
  }, [firstSelectionId, secondSelectionId]);

  // ── Mode switching: clear selection when changing modes ───────────
  const handleModeChange = useCallback((next: GraphMode) => {
    setMode(next);
    setFirstSelectionId(null);
    setSecondSelectionId(null);
  }, []);

  // ── Click handler — branches by active mode ───────────────────────
  const handleNodeClick = useCallback(
    (commitId: number) => {
      if (mode === "view") {
        const clicked = accumulated.find((c) => c.id === commitId);
        if (clicked) {
          onViewCommit({ id: clicked.id, hash: clicked.hash });
        }
        return;
      }
      // Compare: two-pick selection.
      if (firstSelectionId == null) {
        setFirstSelectionId(commitId);
        setSecondSelectionId(null);
        return;
      }
      if (commitId === firstSelectionId) {
        setFirstSelectionId(null);
        return;
      }
      if (secondSelectionId == null) {
        setSecondSelectionId(commitId);
        return;
      }
      // Third click resets selection and starts over.
      setFirstSelectionId(commitId);
      setSecondSelectionId(null);
    },
    [mode, firstSelectionId, secondSelectionId, onViewCommit, accumulated]
  );

  const handleClearSelection = useCallback(() => {
    setFirstSelectionId(null);
    setSecondSelectionId(null);
  }, []);

  // ── Page navigation ───────────────────────────────────────────────
  const totalLoaded = accumulated.length;
  const total = accumulatedTotal ?? 0;
  const hasMore = total > totalLoaded;

  // ── Render ────────────────────────────────────────────────────────
  return (
    <div className="bundle-graph-tab">
      <div className="bundle-graph-toolbar">
        <GraphModeSelector mode={mode} onModeChange={handleModeChange} />
        <p className="bundle-graph-hint">
          {modeHint(mode, firstSelectionId, secondSelectionId)}
        </p>
      </div>

      <CommitGraph
        commits={commitsForGraph}
        selection={selection}
        onSelectCommit={handleNodeClick}
        isLoading={commitsQuery.isLoading && totalLoaded === 0}
        errorMessage={
          commitsQuery.isError ? "Couldn't load the commit graph." : null
        }
        hasMore={hasMore}
        isLoadingMore={commitsQuery.isFetching && totalLoaded > 0}
        onLoadMore={() => setPage((p) => p + 1)}
        totalCommits={total || undefined}
      />

      {/* ── Compare mode: diff panel ───────────────────────────── */}
      {mode === "compare" &&
      firstSelectionId != null &&
      secondSelectionId != null ? (
        <CompareDiffSection
          ownerUsername={ownerUsername}
          bundleSlug={bundleSlug}
          firstId={firstSelectionId}
          secondId={secondSelectionId}
          accumulated={accumulated}
          onClear={handleClearSelection}
        />
      ) : null}
    </div>
  );
}

// ── Helper components ─────────────────────────────────────────────────

function CompareDiffSection({
  ownerUsername,
  bundleSlug,
  firstId,
  secondId,
  accumulated,
  onClear,
}: {
  ownerUsername: string;
  bundleSlug: string;
  firstId: number;
  secondId: number;
  accumulated: ExerciseBundleCommitListItem[];
  onClear: () => void;
}) {
  const first = accumulated.find((c) => c.id === firstId);
  const second = accumulated.find((c) => c.id === secondId);
  if (!first || !second) return null;
  return (
    <BundleCommitDiffPanel
      ownerUsername={ownerUsername}
      bundleSlug={bundleSlug}
      sourceCommit={first}
      targetCommit={second}
      onClear={onClear}
    />
  );
}

function modeHint(
  mode: GraphMode,
  first: number | null,
  second: number | null
): string {
  if (mode === "view") return "Click any commit to view its content.";
  if (first == null) return "Pick a source commit.";
  if (second == null) return "Pick a target commit to diff against.";
  return "Two commits selected. Showing diff below.";
}
