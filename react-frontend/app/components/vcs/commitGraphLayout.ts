/**
 * Pure layout helper for the commit DAG graph.
 *
 * Takes a flat list of commits + parent ids and produces ReactFlow node
 * + edge arrays with positions assigned by dagre. Kept separate from the
 * React component so it can be unit-tested without mounting ReactFlow.
 *
 * Layout rules (architecture doc → Commit DAG Visualization):
 *  - `rankdir: "BT"` — root commit at the BOTTOM, tip commits at the TOP.
 *  - `ranksep` and `nodesep` give breathing room between rows / columns.
 *  - Merge commits have TWO incoming edges (one per parent) so dagre
 *    naturally widens the graph to accommodate them.
 *  - Tip commits (no children) get a `data.isTip = true` flag for the
 *    custom node renderer to apply the accent glow.
 *  - Squashed commits never appear in the API response so the layout
 *    has no special case for them — dagre re-layouts cleanly when the
 *    list changes.
 */

import dagre from "@dagrejs/dagre";
import type { Edge, Node } from "@xyflow/react";

/**
 * The minimal commit shape the layout helper needs. Avoids importing
 * the full `ExerciseBundleCommit` type so the same helper works for
 * workouts and programs in Phases 13/15 without changes.
 */
export interface CommitGraphInput {
  id: number;
  hash: string;
  name: string;
  message: string;
  parent_commit_id: number | null;
  merge_parent_commit_id: number | null;
  creator: { id: number; username: string };
  created_at: string;
}

/**
 * Selection state baked into node data so the parent can colour the
 * card based on the active graph mode (Compare / Merge / Squash). The
 * card reads `selectionState` rather than ReactFlow's built-in
 * `selected` flag because we need three colour slots (first / second /
 * dimmed), not just selected/unselected.
 */
export type CommitNodeSelectionState =
  | "none"
  | "first"
  | "second"
  | "picked"
  | "dimmed";

/**
 * The data payload attached to each ReactFlow node. The custom
 * `CommitCardNode` component reads these fields when rendering. Keeping
 * the shape JSON-serialisable means ReactFlow's diffing works correctly.
 *
 * The `[key: string]: unknown` index signature is required by ReactFlow
 * v12's stricter generic node types — `Node<TData>` constrains TData to
 * `Record<string, unknown>`.
 */
export interface CommitNodeData extends Record<string, unknown> {
  commitId: number;
  hash: string;
  name: string;
  message: string;
  authorUsername: string;
  createdAt: string;
  isTip: boolean;
  isMerge: boolean;
  parentHash: string | null;
  mergeParentHash: string | null;
  selectionState: CommitNodeSelectionState;
}

export type CommitGraphNode = Node<CommitNodeData, "commitCard">;
export type CommitGraphEdge = Edge;

/**
 * Default node dimensions. Dagre treats nodes as opaque boxes — it only
 * needs width/height to compute positions. The actual rendered card
 * (`CommitCardNode`) is sized via CSS but matches these values closely
 * so the visual edges connect to the right anchor points.
 */
export const COMMIT_NODE_WIDTH = 220;
export const COMMIT_NODE_HEIGHT = 96;

/**
 * Build the ReactFlow node + edge arrays from a commit list.
 *
 * Returns an empty layout when `commits` is empty so the graph can
 * render a placeholder instead of crashing.
 */
export function buildCommitGraph(
  commits: readonly CommitGraphInput[]
): { nodes: CommitGraphNode[]; edges: CommitGraphEdge[] } {
  if (commits.length === 0) {
    return { nodes: [], edges: [] };
  }

  // Build a quick lookup so we can render parent hash text on the cards
  // and detect tips (commits with no children in the loaded set).
  const byId = new Map<number, CommitGraphInput>();
  for (const c of commits) byId.set(c.id, c);

  const childCount = new Map<number, number>();
  for (const c of commits) {
    if (c.parent_commit_id != null) {
      childCount.set(
        c.parent_commit_id,
        (childCount.get(c.parent_commit_id) ?? 0) + 1
      );
    }
    if (c.merge_parent_commit_id != null) {
      childCount.set(
        c.merge_parent_commit_id,
        (childCount.get(c.merge_parent_commit_id) ?? 0) + 1
      );
    }
  }

  // ── Dagre layout ─────────────────────────────────────────────────
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: "BT",
    ranksep: 60,
    nodesep: 40,
    marginx: 24,
    marginy: 24,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const c of commits) {
    g.setNode(String(c.id), {
      width: COMMIT_NODE_WIDTH,
      height: COMMIT_NODE_HEIGHT,
    });
  }

  // Edges go parent → child. The `rankdir: BT` setting puts the source
  // (parent) below the target (child), which matches the architecture
  // doc's "root at bottom, tips at top" diagram.
  const edges: CommitGraphEdge[] = [];
  for (const c of commits) {
    if (c.parent_commit_id != null && byId.has(c.parent_commit_id)) {
      g.setEdge(String(c.parent_commit_id), String(c.id));
      edges.push({
        id: `e-${c.parent_commit_id}-${c.id}`,
        source: String(c.parent_commit_id),
        target: String(c.id),
        type: "smoothstep",
        animated: false,
      });
    }
    if (
      c.merge_parent_commit_id != null &&
      byId.has(c.merge_parent_commit_id)
    ) {
      g.setEdge(String(c.merge_parent_commit_id), String(c.id));
      edges.push({
        id: `e-${c.merge_parent_commit_id}-${c.id}-merge`,
        source: String(c.merge_parent_commit_id),
        target: String(c.id),
        type: "smoothstep",
        animated: false,
        // Visually distinguish the merge parent edge — the architecture
        // doc calls out merge commits having two incoming edges; we
        // tag the secondary one for the renderer.
        data: { kind: "merge-parent" },
      });
    }
  }

  dagre.layout(g);

  // ── Convert to ReactFlow node objects ─────────────────────────────
  const nodes: CommitGraphNode[] = commits.map((c) => {
    const pos = g.node(String(c.id));
    const isTip = (childCount.get(c.id) ?? 0) === 0;
    const isMerge = c.merge_parent_commit_id != null;
    const parent = c.parent_commit_id != null ? byId.get(c.parent_commit_id) : null;
    const mergeParent =
      c.merge_parent_commit_id != null
        ? byId.get(c.merge_parent_commit_id)
        : null;

    return {
      id: String(c.id),
      type: "commitCard",
      // Dagre returns the CENTER of the node; ReactFlow expects the
      // top-left corner. Subtract half the node dimensions.
      position: {
        x: pos.x - COMMIT_NODE_WIDTH / 2,
        y: pos.y - COMMIT_NODE_HEIGHT / 2,
      },
      data: {
        commitId: c.id,
        hash: c.hash,
        name: c.name,
        message: c.message,
        authorUsername: c.creator.username,
        createdAt: c.created_at,
        isTip,
        isMerge,
        parentHash: parent?.hash ?? null,
        mergeParentHash: mergeParent?.hash ?? null,
        selectionState: "none",
      },
      // Read-only — the user cannot drag or connect.
      draggable: false,
      connectable: false,
      // Custom card renders its own focus ring.
      focusable: true,
    };
  });

  return { nodes, edges };
}

// ── Squash range validation ────────────────────────────────────────

/**
 * Validate a squash range against the loaded commit list.
 *
 * Squashing collapses a linear chain `[from, ..., to]` into a single
 * commit. Backend rule: every commit in the range must have exactly one
 * child (no branch points). The frontend pre-validates so the user gets
 * an immediate toast instead of a 409 round-trip.
 *
 * The "from" commit is the OLDEST and the "to" commit is the NEWEST in
 * the range. We walk parent_commit_id from `to` toward `from` collecting
 * the chain. If we hit a commit whose parent isn't loaded yet (older
 * page), we return null instead of validating — the user can pan further
 * to load it. If we hit a branch point (more than one child) we return
 * an error.
 *
 * Returns either `{ ok: true; commitsInRange: number[] }` or
 * `{ ok: false; reason: string }`.
 */
export function validateSquashRange(
  commits: readonly CommitGraphInput[],
  fromCommitId: number,
  toCommitId: number
):
  | { ok: true; commitsInRange: number[] }
  | { ok: false; reason: string } {
  if (fromCommitId === toCommitId) {
    return {
      ok: false,
      reason: "Select two different commits to squash.",
    };
  }
  const byId = new Map<number, CommitGraphInput>();
  for (const c of commits) byId.set(c.id, c);

  const fromCommit = byId.get(fromCommitId);
  const toCommit = byId.get(toCommitId);
  if (!fromCommit || !toCommit) {
    return {
      ok: false,
      reason: "Selected commits aren't fully loaded yet.",
    };
  }

  // Count children per commit on the loaded set so we can detect branch
  // points within the range. A commit with two children is a branch
  // point — squashing through it would orphan a sibling chain.
  const childCount = new Map<number, number>();
  for (const c of commits) {
    if (c.parent_commit_id != null) {
      childCount.set(
        c.parent_commit_id,
        (childCount.get(c.parent_commit_id) ?? 0) + 1
      );
    }
    if (c.merge_parent_commit_id != null) {
      childCount.set(
        c.merge_parent_commit_id,
        (childCount.get(c.merge_parent_commit_id) ?? 0) + 1
      );
    }
  }

  // Walk from `to` (newer) toward `from` (older) following parent links.
  const visited: number[] = [];
  let cursor: CommitGraphInput | undefined = toCommit;
  // Hard cap on iterations as a safety net against malformed data.
  for (let i = 0; i < commits.length + 1; i++) {
    if (!cursor) {
      return {
        ok: false,
        reason:
          "Couldn't trace the chain back to the start commit — they may be on different branches.",
      };
    }
    visited.push(cursor.id);
    if (cursor.id === fromCommitId) break;
    // Merge commits have two parents — they create joins, which would
    // make the squash result ambiguous. Reject them inside the range.
    if (cursor.merge_parent_commit_id != null) {
      return {
        ok: false,
        reason:
          "Cannot squash through a merge commit — the range contains a join point.",
      };
    }
    if (cursor.parent_commit_id == null) {
      // Reached the root without finding `from`.
      return {
        ok: false,
        reason:
          "Selected commits aren't on the same linear chain.",
      };
    }
    cursor = byId.get(cursor.parent_commit_id);
  }

  if (visited[visited.length - 1] !== fromCommitId) {
    return {
      ok: false,
      reason:
        "Selected commits aren't on the same linear chain.",
    };
  }

  // Branch-point check: every commit in the range EXCEPT the newest
  // (`to`, the squash target) must have exactly one child within the
  // loaded set. If a commit has more than one child, squashing would
  // orphan the sibling. The newest commit can have any number of
  // children — squashing rewrites it, not its descendants.
  for (const id of visited) {
    if (id === toCommitId) continue;
    const cc = childCount.get(id) ?? 0;
    if (cc > 1) {
      return {
        ok: false,
        reason:
          "Cannot squash: range contains a branch point.",
      };
    }
  }

  return { ok: true, commitsInRange: visited };
}
