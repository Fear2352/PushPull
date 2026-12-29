import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { CommitCardNode } from "@/components/vcs/CommitCardNode";
import type { CommitNodeData } from "@/components/vcs/commitGraphLayout";

function makeNodeData(overrides: Partial<CommitNodeData> = {}): CommitNodeData {
  return {
    commitId: 42,
    hash: "abc123def456",
    name: "Add bench press",
    message: "Initial bench press exercise",
    authorUsername: "alice",
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString(), // 2h ago
    isTip: false,
    isMerge: false,
    parentHash: null,
    mergeParentHash: null,
    selectionState: "none",
    ...overrides,
  };
}

// @xyflow/react ships a strict NodeProps type with several internal
// fields the renderer doesn't actually read. Build a fully populated
// props object for the test render.
function renderNode(data: CommitNodeData, selected = false) {
  const props = {
    id: "42",
    data,
    selected,
    type: "commitCard" as const,
    zIndex: 0,
    isConnectable: false,
    positionAbsoluteX: 0,
    positionAbsoluteY: 0,
    dragging: false,
    selectable: true,
    deletable: false,
    draggable: false,
  };
  return render(
    <ReactFlowProvider>
      <CommitCardNode {...props} />
    </ReactFlowProvider>
  );
}

describe("CommitCardNode", () => {
  afterEach(() => cleanup());

  it("renders the commit hash truncated to 7 chars", () => {
    renderNode(makeNodeData({ hash: "abcdef1234567890" }));
    expect(screen.getByText("abcdef1")).toBeInTheDocument();
  });

  it("renders the commit name and author username", () => {
    renderNode(makeNodeData({ name: "My Commit", authorUsername: "bob" }));
    expect(screen.getByText("My Commit")).toBeInTheDocument();
    expect(screen.getByText("@bob")).toBeInTheDocument();
  });

  it("shows the tip badge when isTip=true", () => {
    renderNode(makeNodeData({ isTip: true }));
    expect(screen.getByLabelText(/tip commit/i)).toBeInTheDocument();
  });

  it("does NOT show the tip badge when isTip=false", () => {
    renderNode(makeNodeData({ isTip: false }));
    expect(screen.queryByLabelText(/tip commit/i)).not.toBeInTheDocument();
  });

  it("shows the merge badge when isMerge=true", () => {
    renderNode(makeNodeData({ isMerge: true }));
    expect(screen.getByLabelText(/merge commit/i)).toBeInTheDocument();
  });

  it("renders a relative timestamp like '2h ago'", () => {
    renderNode(
      makeNodeData({
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString(),
      })
    );
    expect(screen.getByText(/2h ago/)).toBeInTheDocument();
  });

  it("renders 's ago' for a sub-minute timestamp", () => {
    renderNode(
      makeNodeData({
        createdAt: new Date(Date.now() - 5_000).toISOString(),
      })
    );
    expect(screen.getByText(/\ds ago/)).toBeInTheDocument();
  });

  it("reflects 'first' selection state via data-selection attribute", () => {
    const { container } = renderNode(
      makeNodeData({ selectionState: "first" })
    );
    const card = container.querySelector(".commit-graph-node");
    expect(card?.getAttribute("data-selection")).toBe("first");
  });

  it("reflects 'second' selection state via data-selection attribute", () => {
    const { container } = renderNode(
      makeNodeData({ selectionState: "second" })
    );
    const card = container.querySelector(".commit-graph-node");
    expect(card?.getAttribute("data-selection")).toBe("second");
  });

  it("reflects 'dimmed' selection state via data-selection attribute", () => {
    const { container } = renderNode(
      makeNodeData({ selectionState: "dimmed" })
    );
    const card = container.querySelector(".commit-graph-node");
    expect(card?.getAttribute("data-selection")).toBe("dimmed");
  });
});
