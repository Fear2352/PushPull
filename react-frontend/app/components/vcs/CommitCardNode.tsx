"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { GitMerge } from "lucide-react";
import type {
  CommitGraphNode,
  CommitNodeSelectionState,
} from "./commitGraphLayout";

/**
 * Custom ReactFlow node renderer for a commit. Sized to match
 * COMMIT_NODE_WIDTH × COMMIT_NODE_HEIGHT in `commitGraphLayout.ts` so the
 * dagre layout positions edges to the right anchors.
 *
 * The card surfaces:
 *   - Truncated hash (first 7 chars, monospace)
 *   - Commit name (bold, single line)
 *   - Author username
 *   - Relative timestamp ("2h ago")
 *   - Merge indicator (icon + "merge" label)
 *   - Tip glow (accent border) when the commit has no children
 *
 * Selection is reflected via `data-selection` (none / first / second /
 * picked) so the parent can recolour the card based on the active
 * graph mode (Compare / Merge / Squash) without rebuilding nodes.
 *
 * The Handle elements are required by ReactFlow for edges to attach to
 * a node. They are visually hidden via CSS — users can't drag them
 * because the graph is read-only (`nodesConnectable={false}`).
 */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const now = Date.now();
  const diffSec = Math.max(0, Math.round((now - then) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.round(diffH / 24);
  if (diffD < 30) return `${diffD}d ago`;
  const diffMo = Math.round(diffD / 30);
  if (diffMo < 12) return `${diffMo}mo ago`;
  const diffY = Math.round(diffMo / 12);
  return `${diffY}y ago`;
}

// Re-export so consumers don't have to import from two files.
export type { CommitNodeSelectionState };

function CommitCardNodeImpl(props: NodeProps<CommitGraphNode>) {
  const { data } = props;
  return (
    <div
      className="commit-graph-node"
      data-tip={data.isTip ? "true" : "false"}
      data-merge={data.isMerge ? "true" : "false"}
      data-selection={data.selectionState}
      title={`${data.hash.slice(0, 7)} — ${data.name}`}
    >
      {/* Source handle (parent → child edges originate at the bottom of
          the parent node, which sits BELOW the child in BT layout). */}
      <Handle
        type="source"
        position={Position.Top}
        isConnectable={false}
        className="commit-graph-handle"
      />
      <Handle
        type="target"
        position={Position.Bottom}
        isConnectable={false}
        className="commit-graph-handle"
      />

      <div className="commit-graph-node-header">
        <span className="commit-graph-hash">{data.hash.slice(0, 7)}</span>
        {data.isMerge ? (
          <span
            className="commit-graph-merge-badge"
            aria-label="Merge commit"
          >
            <GitMerge size={11} aria-hidden="true" />
            merge
          </span>
        ) : null}
        {data.isTip ? (
          <span className="commit-graph-tip-badge" aria-label="Tip commit">
            tip
          </span>
        ) : null}
      </div>

      <p className="commit-graph-name">{data.name}</p>

      <div className="commit-graph-card-meta">
        <span className="commit-graph-author">@{data.authorUsername}</span>
        <span className="commit-graph-time">{relativeTime(data.createdAt)}</span>
      </div>
    </div>
  );
}

export const CommitCardNode = memo(CommitCardNodeImpl);
