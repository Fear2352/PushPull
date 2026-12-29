<?php

namespace App\Services\Merge;

use Illuminate\Database\Eloquent\Model;

class MergeBaseService
{
    /**
     * Find the merge base (lowest common ancestor) of two commits using BFS.
     *
     * Walks both parent_commit_id and merge_parent_commit_id edges.
     * Returns the first commit reachable from both, or null if none exists
     * (which would mean the commits are in disconnected DAGs).
     *
     * @param Model $commitA First commit (must have parent_commit_id and merge_parent_commit_id)
     * @param Model $commitB Second commit
     * @return Model|null The common ancestor commit, or null
     */
    public function find(Model $commitA, Model $commitB): ?Model
    {
        if ($commitA->id === $commitB->id) {
            return $commitA;
        }

        $modelClass = get_class($commitA);

        // Sets of visited commit IDs for each side.
        $visitedA = [$commitA->id => true];
        $visitedB = [$commitB->id => true];

        // BFS queues (commit IDs).
        $queueA = [$commitA->id];
        $queueB = [$commitB->id];

        while ($queueA || $queueB) {
            // Expand one level from side A.
            if ($queueA) {
                $nextA = [];
                foreach ($queueA as $commitId) {
                    $parentIds = $this->getParentIds($modelClass, $commitId);

                    foreach ($parentIds as $parentId) {
                        if (isset($visitedB[$parentId])) {
                            return $modelClass::find($parentId);
                        }

                        if (!isset($visitedA[$parentId])) {
                            $visitedA[$parentId] = true;
                            $nextA[] = $parentId;
                        }
                    }
                }
                $queueA = $nextA;
            }

            // Expand one level from side B.
            if ($queueB) {
                $nextB = [];
                foreach ($queueB as $commitId) {
                    $parentIds = $this->getParentIds($modelClass, $commitId);

                    foreach ($parentIds as $parentId) {
                        if (isset($visitedA[$parentId])) {
                            return $modelClass::find($parentId);
                        }

                        if (!isset($visitedB[$parentId])) {
                            $visitedB[$parentId] = true;
                            $nextB[] = $parentId;
                        }
                    }
                }
                $queueB = $nextB;
            }
        }

        return null;
    }

    /**
     * Check if commitA is an ancestor of commitB.
     * Used for fast-forward detection.
     */
    public function isAncestor(Model $commitA, Model $commitB): bool
    {
        if ($commitA->id === $commitB->id) {
            return true;
        }

        $modelClass = get_class($commitA);
        $visited = [$commitB->id => true];
        $queue = [$commitB->id];

        while ($queue) {
            $next = [];
            foreach ($queue as $commitId) {
                $parentIds = $this->getParentIds($modelClass, $commitId);

                foreach ($parentIds as $parentId) {
                    if ($parentId === $commitA->id) {
                        return true;
                    }

                    if (!isset($visited[$parentId])) {
                        $visited[$parentId] = true;
                        $next[] = $parentId;
                    }
                }
            }
            $queue = $next;
        }

        return false;
    }

    /**
     * Get parent commit IDs for a given commit (both parent_commit_id and merge_parent_commit_id).
     *
     * @return int[]
     */
    private function getParentIds(string $modelClass, int $commitId): array
    {
        $commit = $modelClass::select('parent_commit_id', 'merge_parent_commit_id')
            ->find($commitId);

        if (!$commit) {
            return [];
        }

        $ids = [];
        if ($commit->parent_commit_id !== null) {
            $ids[] = $commit->parent_commit_id;
        }
        if ($commit->merge_parent_commit_id !== null) {
            $ids[] = $commit->merge_parent_commit_id;
        }

        return $ids;
    }
}
