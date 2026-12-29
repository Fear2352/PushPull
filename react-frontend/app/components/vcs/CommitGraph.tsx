"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Maximize2, X } from "lucide-react";
import {
  buildCommitGraph,
  type CommitGraphInput,
} from "./commitGraphLayout";
import { CommitCardNode } from "./CommitCardNode";

/**
 * `CommitGraph` is the read-only DAG visualizer used by every repo type
 * (bundles in Phase 11, workouts in Phase 13, programs in Phase 15). The
 * actual node positioning is done by `dagre` (`buildCommitGraph` helper);
 * this component is the React/ReactFlow shell around it.
 *
 * Architecture doc → Commit DAG Visualization for the full spec. Key
 * properties:
 *   - rankdir BT (root at bottom, tips at top)
 *   - nodes are NOT draggable (`nodesDraggable={false}`)
 *   - selection styling controlled by the active mode (View / Compare /
 *     Merge / Squash) — the parent passes a `selection` map keyed by
 *     commit id.
 *   - on mobile (≤768px) pan/zoom is disabled and an "Expand" button
 *     opens a fullscreen overlay with full interactivity.
 *
 * The component is memoised against `commits` and the selection map so
 * navigating the page (e.g., toggling commit selectors) doesn't blow
 * away the dagre layout.
 */
export interface CommitGraphSelectionEntry {
  /** "first" / "second" / "picked" / "dimmed" — drives the node accent */
  state: "first" | "second" | "picked" | "dimmed";
}

export interface CommitGraphProps {
  commits: readonly CommitGraphInput[];
  /** Map: commitId → selection state for that node. */
  selection?: ReadonlyMap<number, CommitGraphSelectionEntry>;
  /** Click handler — fired with the commit id of the clicked node. */
  onSelectCommit?: (commitId: number) => void;
  /** Loading state for the initial commit page fetch. */
  isLoading?: boolean;
  /** Error state. */
  errorMessage?: string | null;
  /** Whether more pages can be loaded (controls "Load more" button). */
  hasMore?: boolean;
  /** Loading state for the next page. */
  isLoadingMore?: boolean;
  /** Trigger next page load (offset pagination). */
  onLoadMore?: () => void;
  /** Total commit count for the badge / header (optional). */
  totalCommits?: number;
}

const NODE_TYPES = { commitCard: CommitCardNode } as const;

const MOBILE_BREAKPOINT_PX = 768;

function useIsMobile(): boolean {
  // Set state during render via a sentinel — avoids the
  // react-hooks/set-state-in-effect lint rule. We still subscribe to
  // resize events via useEffect because the listener is a side effect
  // (not a derivation).
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);

  return isMobile;
}

export function CommitGraph(props: CommitGraphProps) {
  // Wrap in ReactFlowProvider so the inner component can use `useReactFlow`
  // to call `fitView()` after layout updates.
  return (
    <ReactFlowProvider>
      <CommitGraphInner {...props} />
    </ReactFlowProvider>
  );
}

function CommitGraphInner({
  commits,
  selection,
  onSelectCommit,
  isLoading,
  errorMessage,
  hasMore,
  isLoadingMore,
  onLoadMore,
  totalCommits,
}: CommitGraphProps) {
  const isMobile = useIsMobile();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const reactFlow = useReactFlow();

  // ── Layout ─────────────────────────────────────────────────────────
  // Recompute layout positions only when the commit list itself
  // changes — re-running dagre on every selection click would be
  // wasteful and disruptive (the canvas would re-fit-view).
  const layout = useMemo(() => buildCommitGraph(commits), [commits]);

  // Fold the active selection state into each node's `data` so the
  // memoised CommitCardNodes re-render with the right border colour
  // when the user clicks. ReactFlow diffs nodes by reference, so we
  // create a fresh node object only when the selection changes.
  const styledNodes = useMemo<Node[]>(() => {
    if (!selection || selection.size === 0) return layout.nodes;
    return layout.nodes.map((node) => {
      const sel = selection.get(node.data.commitId);
      if (!sel) return node;
      return {
        ...node,
        data: { ...node.data, selectionState: sel.state },
      };
    });
  }, [layout.nodes, selection]);

  const styledEdges = useMemo<Edge[]>(() => layout.edges, [layout.edges]);

  // ── Fit view on data change ───────────────────────────────────────
  // After ReactFlow has rendered the new nodes, snap the viewport to
  // include all of them with a bias toward the top (tips first). This
  // is data-driven so it re-runs whenever the commit list grows.
  useEffect(() => {
    if (layout.nodes.length === 0) return;
    // Defer to next frame so ReactFlow has applied the new node array
    // to its internal state before fitView measures bounds.
    const id = window.requestAnimationFrame(() => {
      try {
        reactFlow.fitView({
          padding: 0.2,
          duration: 200,
          minZoom: 0.4,
          maxZoom: 1.2,
        });
      } catch {
        // ReactFlow can throw if the viewport is unmounted between
        // RAF schedule and execute (e.g., user navigates away). Safe
        // to ignore — the next mount fits view again.
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [layout.nodes, reactFlow]);

  // ── Click handler ─────────────────────────────────────────────────
  const handleNodeClick = useCallback<NodeMouseHandler>(
    (_event, node) => {
      const id = Number(node.id);
      if (Number.isFinite(id)) {
        onSelectCommit?.(id);
      }
    },
    [onSelectCommit]
  );

  // ── Mobile fullscreen overlay state ───────────────────────────────
  const overlayCloseRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!isFullscreen) return;
    // Lock body scroll while the fullscreen overlay is open.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    overlayCloseRef.current?.focus();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [isFullscreen]);

  // Clicking a commit inside the fullscreen overlay selects the node
  // but does NOT close the overlay — Compare / Merge / Squash modes
  // require picking two nodes in sequence (MT-51). The user closes via
  // the X button or Escape.
  const handleOverlayNodeClick = useCallback<NodeMouseHandler>(
    (event, node) => {
      handleNodeClick(event, node);
    },
    [handleNodeClick]
  );

  // ── Render ────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="commit-graph-status" role="status" aria-busy="true">
        Loading commit graph…
      </div>
    );
  }

  if (errorMessage) {
    return (
      <div className="commit-graph-status" role="alert">
        {errorMessage}
      </div>
    );
  }

  if (commits.length === 0) {
    return (
      <div className="commit-graph-status" role="status">
        This repo has no commits yet.
      </div>
    );
  }

  // Mobile static preview: pan/zoom disabled, "Expand" overlay button.
  if (isMobile && !isFullscreen) {
    return (
      <div className="commit-graph-wrap" data-mobile="true">
        <div className="commit-graph-canvas" aria-hidden="true">
          <ReactFlow
            nodes={styledNodes}
            edges={styledEdges}
            nodeTypes={NODE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1.2, minZoom: 0.4 }}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} />
          </ReactFlow>
        </div>
        <button
          type="button"
          className="btn-primary commit-graph-expand"
          onClick={() => setIsFullscreen(true)}
        >
          <Maximize2 size={14} aria-hidden="true" />
          Expand graph
        </button>
        {totalCommits != null ? (
          <p className="commit-graph-meta">
            {totalCommits} commit{totalCommits === 1 ? "" : "s"}
          </p>
        ) : null}
      </div>
    );
  }

  // Desktop OR mobile fullscreen overlay.
  const isOverlay = isFullscreen;
  return (
    <>
      <div
        className="commit-graph-wrap"
        data-mobile={isMobile ? "true" : "false"}
        data-overlay={isOverlay ? "true" : "false"}
      >
        {!isOverlay ? (
          <div className="commit-graph-canvas">
            <ReactFlow
              nodes={styledNodes}
              edges={styledEdges}
              nodeTypes={NODE_TYPES}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={true}
              panOnDrag={true}
              zoomOnScroll={true}
              zoomOnPinch={true}
              zoomOnDoubleClick={false}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1.2, minZoom: 0.4 }}
              minZoom={0.2}
              maxZoom={2}
              onNodeClick={handleNodeClick}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={24} size={1} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable />
            </ReactFlow>
          </div>
        ) : null}

        <div className="commit-graph-footer">
          {totalCommits != null ? (
            <span className="commit-graph-meta">
              {commits.length} of {totalCommits} commit
              {totalCommits === 1 ? "" : "s"} loaded
            </span>
          ) : null}
          {hasMore && onLoadMore ? (
            <button
              type="button"
              className="btn-ghost"
              onClick={onLoadMore}
              disabled={isLoadingMore}
            >
              {isLoadingMore ? "Loading…" : "Load older commits"}
            </button>
          ) : null}
        </div>
      </div>

      {isOverlay ? (
        <div
          className="commit-graph-overlay"
          role="dialog"
          aria-label="Commit graph"
          aria-modal="true"
        >
          <button
            ref={overlayCloseRef}
            type="button"
            className="commit-graph-overlay-close"
            onClick={() => setIsFullscreen(false)}
            aria-label="Close graph overlay"
          >
            <X size={16} aria-hidden="true" />
          </button>
          <div className="commit-graph-overlay-canvas">
            <ReactFlow
              nodes={styledNodes}
              edges={styledEdges}
              nodeTypes={NODE_TYPES}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={true}
              panOnDrag={true}
              zoomOnScroll={true}
              zoomOnPinch={true}
              zoomOnDoubleClick={false}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1.2, minZoom: 0.4 }}
              minZoom={0.2}
              maxZoom={2}
              onNodeClick={handleOverlayNodeClick}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={24} size={1} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable />
            </ReactFlow>
          </div>
        </div>
      ) : null}
    </>
  );
}
