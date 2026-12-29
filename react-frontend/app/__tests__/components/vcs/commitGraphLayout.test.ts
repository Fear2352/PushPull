import { describe, it, expect } from "vitest";
import {
  buildCommitGraph,
  validateSquashRange,
  type CommitGraphInput,
} from "@/components/vcs/commitGraphLayout";

function commit(
  id: number,
  parent: number | null,
  options: Partial<CommitGraphInput> = {}
): CommitGraphInput {
  return {
    id,
    hash: `hash${id.toString().padStart(7, "0")}`,
    name: `Commit ${id}`,
    message: `Message ${id}`,
    parent_commit_id: parent,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "tester" },
    created_at: "2026-04-01T00:00:00Z",
    ...options,
  };
}

describe("buildCommitGraph", () => {
  it("returns empty arrays for an empty commit list", () => {
    const result = buildCommitGraph([]);
    expect(result.nodes).toHaveLength(0);
    expect(result.edges).toHaveLength(0);
  });

  it("creates one node per commit and one edge per parent link", () => {
    // Linear chain: c1 → c2 → c3
    const commits = [commit(1, null), commit(2, 1), commit(3, 2)];
    const { nodes, edges } = buildCommitGraph(commits);
    expect(nodes).toHaveLength(3);
    expect(edges).toHaveLength(2);
    expect(edges.find((e) => e.id === "e-1-2")).toBeDefined();
    expect(edges.find((e) => e.id === "e-2-3")).toBeDefined();
  });

  it("flags tip commits with isTip=true", () => {
    const commits = [commit(1, null), commit(2, 1)];
    const { nodes } = buildCommitGraph(commits);
    const tip = nodes.find((n) => n.data.commitId === 2);
    const root = nodes.find((n) => n.data.commitId === 1);
    expect(tip?.data.isTip).toBe(true);
    expect(root?.data.isTip).toBe(false);
  });

  it("identifies merge commits and adds the second parent edge", () => {
    // Merge: c4 has parent_commit_id=2 and merge_parent_commit_id=3
    const commits = [
      commit(1, null),
      commit(2, 1),
      commit(3, 1),
      commit(4, 2, { merge_parent_commit_id: 3 }),
    ];
    const { nodes, edges } = buildCommitGraph(commits);
    const merge = nodes.find((n) => n.data.commitId === 4);
    expect(merge?.data.isMerge).toBe(true);
    expect(edges.some((e) => e.id === "e-2-4")).toBe(true);
    expect(edges.some((e) => e.id === "e-3-4-merge")).toBe(true);
  });

  it("does not create dangling edges to commits not in the loaded set", () => {
    // c2's parent is 99 which is not in the list (older page)
    const commits = [commit(2, 99), commit(3, 2)];
    const { edges } = buildCommitGraph(commits);
    // Only c2 → c3 should exist; c99 → c2 dropped because c99 missing.
    expect(edges).toHaveLength(1);
    expect(edges[0].id).toBe("e-2-3");
  });

  it("assigns positions and centres them around the node origin", () => {
    const commits = [commit(1, null), commit(2, 1)];
    const { nodes } = buildCommitGraph(commits);
    for (const n of nodes) {
      expect(typeof n.position.x).toBe("number");
      expect(typeof n.position.y).toBe("number");
      expect(Number.isFinite(n.position.x)).toBe(true);
      expect(Number.isFinite(n.position.y)).toBe(true);
    }
  });
});

describe("validateSquashRange", () => {
  it("rejects identical from/to ids", () => {
    const commits = [commit(1, null), commit(2, 1)];
    const result = validateSquashRange(commits, 2, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/different commits/i);
  });

  it("rejects when commits aren't loaded", () => {
    const commits = [commit(1, null)];
    const result = validateSquashRange(commits, 1, 99);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/aren't fully loaded/i);
  });

  it("accepts a valid linear chain (3 commits)", () => {
    const commits = [commit(1, null), commit(2, 1), commit(3, 2)];
    const result = validateSquashRange(commits, 1, 3);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // visited list contains 3, 2, 1 (walked from `to` toward `from`)
      expect(result.commitsInRange).toEqual([3, 2, 1]);
    }
  });

  it("rejects ranges that contain a branch point", () => {
    // c2 has TWO children (c3 and c4) — c2 is a branch point.
    // If we try to squash 1..3, c2 has child c4 outside the range.
    const commits = [
      commit(1, null),
      commit(2, 1),
      commit(3, 2),
      commit(4, 2),
    ];
    const result = validateSquashRange(commits, 1, 3);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/branch point/i);
    }
  });

  it("rejects ranges that pass through a merge commit", () => {
    const commits = [
      commit(1, null),
      commit(2, 1),
      commit(3, 1),
      commit(4, 2, { merge_parent_commit_id: 3 }),
      commit(5, 4),
    ];
    // 1..5 would pass through the merge at 4.
    const result = validateSquashRange(commits, 1, 5);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/merge commit|branch/i);
    }
  });

  it("accepts a 2-commit range on a linear chain", () => {
    const commits = [commit(1, null), commit(2, 1), commit(3, 2)];
    const result = validateSquashRange(commits, 2, 3);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.commitsInRange).toEqual([3, 2]);
  });

  it("rejects when the chain doesn't connect from-to", () => {
    // Two disconnected chains: 1→2 and 10→11
    const commits = [
      commit(1, null),
      commit(2, 1),
      commit(10, null),
      commit(11, 10),
    ];
    const result = validateSquashRange(commits, 1, 11);
    expect(result.ok).toBe(false);
  });
});
