<?php

namespace App\Services\Merge;

use App\Exceptions\MergeConflictException;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Services\Commit\ExerciseBundleCommitService;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ExerciseBundleMergeService
{
    public function __construct(
        private readonly MergeBaseService $mergeBaseService,
        private readonly ExerciseBundleCommitService $commitService,
    ) {}

    /**
     * Merge two commits on an exercise bundle.
     *
     * Handles:
     * - Fast-forward detection (target is ancestor of source)
     * - Squash merge (creates a normal commit, not a merge commit)
     * - Three-way merge with conflict detection
     *
     * @throws MergeConflictException If there are conflicts
     * @throws ValidationException If commits don't belong to the bundle
     */
    /**
     * @return array{ExerciseBundleCommit, bool} [commit, was_fast_forward]
     */
    public function merge(
        ExerciseBundle $bundle,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        bool $squash = false,
    ): array {
        $targetCommit = $this->resolveCommit($bundle, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($bundle, $sourceCommitId, 'source_commit_id');

        if ($targetCommit->id === $sourceCommit->id) {
            throw ValidationException::withMessages([
                'source_commit_id' => ['Target and source commits must be different.'],
            ]);
        }

        // Fast-forward: target is ancestor of source → return source directly.
        if ($this->mergeBaseService->isAncestor($targetCommit, $sourceCommit)) {
            $sourceCommit->load(ExerciseBundleCommitService::COMMIT_EAGER_LOADS);
            return [$sourceCommit, true];
        }

        // Find merge base.
        $mergeBase = $this->mergeBaseService->find($targetCommit, $sourceCommit);

        if (!$mergeBase) {
            throw ValidationException::withMessages([
                'source_commit_id' => ['These commits have no common ancestor and cannot be merged.'],
            ]);
        }

        // Load exercises (pivot + exercise model for names) for all three commits.
        $mergeBase->load('exercises.exercise');
        $targetCommit->load('exercises.exercise');
        $sourceCommit->load('exercises.exercise');

        // Build UUID-keyed maps: uuid => exercise_id.
        $baseMap = $this->buildExerciseMap($mergeBase);
        $targetMap = $this->buildExerciseMap($targetCommit);
        $sourceMap = $this->buildExerciseMap($sourceCommit);

        // Three-way merge.
        $result = $this->threeWayMerge($baseMap, $targetMap, $sourceMap);

        if (!empty($result['conflicts'])) {
            // Format auto_merged as array of {uuid, exercise_id} for client consistency.
            $autoMerged = [];
            foreach ($result['merged'] as $uuid => $exerciseId) {
                $autoMerged[] = ['uuid' => $uuid, 'exercise_id' => $exerciseId];
            }

            // Build exercise name lookup so the frontend can render names in
            // the conflict resolver without a separate API call.
            $exerciseNames = [];
            foreach ([$targetCommit, $sourceCommit] as $commit) {
                foreach ($commit->exercises as $slot) {
                    if ($slot->exercise && !isset($exerciseNames[$slot->exercise_id])) {
                        $exerciseNames[$slot->exercise_id] = $slot->exercise->name;
                    }
                }
            }

            throw new MergeConflictException([
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
                'auto_merged' => $autoMerged,
                'conflicts' => $result['conflicts'],
                'exercise_names' => $exerciseNames,
            ]);
        }

        // Build the resolved exercises array for commit creation.
        $resolvedExercises = [];
        foreach ($result['merged'] as $uuid => $exerciseId) {
            $resolvedExercises[] = [
                'uuid' => $uuid,
                'exercise_id' => $exerciseId,
            ];
        }

        if ($squash) {
            // Squash merge: create a normal commit (one parent = target), no merge_parent.
            return [$this->commitService->createSquashMergeCommit(
                $bundle,
                $userId,
                'Squash merge',
                "Squash merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
                $targetCommit,
                $resolvedExercises,
            ), false];
        }

        // Normal merge: create a merge commit (two parents).
        return [$this->commitService->createMergeCommit(
            $bundle,
            $userId,
            'Merge commit',
            "Merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedExercises,
        ), false];
    }

    /**
     * Resolve conflicts submitted by the client and create the merge commit.
     *
     * @param array $resolvedExercises [{uuid: string, exercise_id: int}, ...]
     */
    public function mergeResolve(
        ExerciseBundle $bundle,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        array $resolvedExercises,
    ): ExerciseBundleCommit {
        $targetCommit = $this->resolveCommit($bundle, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($bundle, $sourceCommitId, 'source_commit_id');

        return $this->commitService->createMergeCommit(
            $bundle,
            $userId,
            'Merge commit (resolved)',
            "Resolved merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedExercises,
        );
    }

    /**
     * Squash commits along a linear path: soft-delete intermediates, repoint parent.
     * Owner only. Commits must form a linear chain (no forks in between).
     *
     * @param int $fromCommitId The older commit (will become the parent)
     * @param int $toCommitId The newer commit (will be repointed)
     */
    public function squash(
        ExerciseBundle $bundle,
        int $fromCommitId,
        int $toCommitId,
    ): ExerciseBundleCommit {
        $fromCommit = $this->resolveCommit($bundle, $fromCommitId, 'from_commit_id');
        $toCommit = $this->resolveCommit($bundle, $toCommitId, 'to_commit_id');

        if ($fromCommit->id === $toCommit->id) {
            throw ValidationException::withMessages([
                'to_commit_id' => ['From and to commits must be different.'],
            ]);
        }

        // Walk from $toCommit backwards towards $fromCommit, collecting the linear chain.
        $chain = $this->walkLinearChain($fromCommit, $toCommit);

        $intermediateIds = array_slice($chain, 1, -1);

        // Verify no branches exist off intermediate commits (other commits use them as parent).
        if (!empty($intermediateIds)) {
            $branchedOff = ExerciseBundleCommit::where(function ($q) use ($intermediateIds) {
                $q->whereIn('parent_commit_id', $intermediateIds)
                  ->orWhereIn('merge_parent_commit_id', $intermediateIds);
            })
                ->whereNotIn('id', $chain)
                ->exists();

            if ($branchedOff) {
                throw new \App\Exceptions\InvalidSquashRangeException(
                    'Cannot squash: other commits branch off the intermediate commits in this range.'
                );
            }
        }

        return DB::transaction(function () use ($fromCommit, $toCommit, $intermediateIds) {
            // Soft-delete intermediate commits (everything between from and to, exclusive).
            if (!empty($intermediateIds)) {
                ExerciseBundleCommit::whereIn('id', $intermediateIds)->delete();
            }

            // Repoint to_commit's parent to from_commit.
            $toCommit->update(['parent_commit_id' => $fromCommit->id]);

            $toCommit->load(ExerciseBundleCommitService::COMMIT_EAGER_LOADS);

            return $toCommit;
        });
    }

    /**
     * Perform a three-way merge on UUID-keyed exercise maps.
     *
     * @param array<string,int> $baseMap UUID => exercise_id for merge base
     * @param array<string,int> $targetMap UUID => exercise_id for target
     * @param array<string,int> $sourceMap UUID => exercise_id for source
     * @return array{merged: array<string,int>, conflicts: array}
     */
    private function threeWayMerge(array $baseMap, array $targetMap, array $sourceMap): array
    {
        $merged = [];
        $conflicts = [];

        // Collect all UUIDs across all three maps.
        $allUuids = array_unique(array_merge(
            array_keys($baseMap),
            array_keys($targetMap),
            array_keys($sourceMap),
        ));

        foreach ($allUuids as $uuid) {
            $inBase = array_key_exists($uuid, $baseMap);
            $inTarget = array_key_exists($uuid, $targetMap);
            $inSource = array_key_exists($uuid, $sourceMap);

            $baseVal = $baseMap[$uuid] ?? null;
            $targetVal = $targetMap[$uuid] ?? null;
            $sourceVal = $sourceMap[$uuid] ?? null;

            if ($inBase && $inTarget && $inSource) {
                // Item exists in all three.
                if ($targetVal === $baseVal && $sourceVal === $baseVal) {
                    // Unchanged in both → keep as-is.
                    $merged[$uuid] = $baseVal;
                } elseif ($targetVal !== $baseVal && $sourceVal === $baseVal) {
                    // Changed only in target → keep target version.
                    $merged[$uuid] = $targetVal;
                } elseif ($sourceVal !== $baseVal && $targetVal === $baseVal) {
                    // Changed only in source → take source version.
                    $merged[$uuid] = $sourceVal;
                } elseif ($targetVal === $sourceVal) {
                    // Changed in both to the same value → no conflict.
                    $merged[$uuid] = $targetVal;
                } else {
                    // Changed in both to different values → CONFLICT.
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => ['exercise_id' => $baseVal],
                        'target_version' => ['exercise_id' => $targetVal],
                        'source_version' => ['exercise_id' => $sourceVal],
                    ];
                }
            } elseif ($inBase && $inTarget && !$inSource) {
                // Removed in source.
                if ($targetVal === $baseVal) {
                    // Removed in source, unchanged in target → remove.
                    // (not added to merged)
                } else {
                    // Removed in source, changed in target → CONFLICT.
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => ['exercise_id' => $baseVal],
                        'target_version' => ['exercise_id' => $targetVal],
                        'source_version' => null,
                    ];
                }
            } elseif ($inBase && !$inTarget && $inSource) {
                // Removed in target.
                if ($sourceVal === $baseVal) {
                    // Removed in target, unchanged in source → remove.
                    // (not added to merged)
                } else {
                    // Removed in target, changed in source → CONFLICT.
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => ['exercise_id' => $baseVal],
                        'target_version' => null,
                        'source_version' => ['exercise_id' => $sourceVal],
                    ];
                }
            } elseif ($inBase && !$inTarget && !$inSource) {
                // Removed in both → remove (no conflict).
            } elseif (!$inBase && $inTarget && !$inSource) {
                // Added only in target → keep.
                $merged[$uuid] = $targetVal;
            } elseif (!$inBase && !$inTarget && $inSource) {
                // Added only in source → include.
                $merged[$uuid] = $sourceVal;
            } elseif (!$inBase && $inTarget && $inSource) {
                // Added in both.
                if ($targetVal === $sourceVal) {
                    // Same item added in both → keep.
                    $merged[$uuid] = $targetVal;
                } else {
                    // Different items added with same UUID in both → CONFLICT.
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => null,
                        'target_version' => ['exercise_id' => $targetVal],
                        'source_version' => ['exercise_id' => $sourceVal],
                    ];
                }
            }
        }

        return ['merged' => $merged, 'conflicts' => $conflicts];
    }

    /**
     * Build a UUID => exercise_id map from a commit's exercises.
     *
     * **Note (vcs_engine_fixes.md Phase B.2):** unlike programs (which
     * carry `day_index`) and workouts (which carry `order_index` per
     * parent block), `exercise_bundle_exercise` rows have **no
     * positional column** — bundles are unordered sets. There is no
     * positional collision to renumber when both branches of a merge
     * contribute new exercises with different UUIDs; the merged map
     * simply contains both. So MT-155's renumber fix (Phase B.1 for
     * programs, the analogous workout fix in `WorkoutMergeService`)
     * does not apply here. See `ExportExerciseBundleResource` for the
     * downstream "no order_index — sort by id for stable output"
     * convention.
     *
     * @return array<string,int>
     */
    private function buildExerciseMap(ExerciseBundleCommit $commit): array
    {
        $map = [];
        foreach ($commit->exercises as $exercise) {
            $map[$exercise->uuid] = $exercise->exercise_id;
        }
        return $map;
    }

    /**
     * Walk from toCommit backwards to fromCommit, collecting the linear chain.
     * Returns array of commit IDs from fromCommit to toCommit (inclusive).
     *
     * @throws \App\Exceptions\InvalidSquashRangeException
     * @return int[]
     */
    private function walkLinearChain(ExerciseBundleCommit $fromCommit, ExerciseBundleCommit $toCommit): array
    {
        $chain = [$toCommit->id];
        $current = $toCommit;
        $maxIterations = 1000;

        while ($current->id !== $fromCommit->id && $maxIterations-- > 0) {
            if ($current->parent_commit_id === null) {
                throw new \App\Exceptions\InvalidSquashRangeException();
            }

            // Load the parent to check for branching.
            $parent = ExerciseBundleCommit::find($current->parent_commit_id);

            if (!$parent || $parent->exercise_bundle_id !== $fromCommit->exercise_bundle_id) {
                throw new \App\Exceptions\InvalidSquashRangeException();
            }

            // Check this is a linear chain: the current commit must be a normal commit (no merge parent).
            if ($current->merge_parent_commit_id !== null) {
                throw new \App\Exceptions\InvalidSquashRangeException(
                    'Cannot squash through merge commits. The range must be a linear path.'
                );
            }

            array_unshift($chain, $parent->id);
            $current = $parent;
        }

        if ($current->id !== $fromCommit->id) {
            throw new \App\Exceptions\InvalidSquashRangeException();
        }

        // Must have at least 2 commits (from → to) for squash to make sense.
        // Git permits 2→1 squashes — so do we.
        if (count($chain) < 2) {
            throw new \App\Exceptions\InvalidSquashRangeException();
        }

        return $chain;
    }

    /**
     * Resolve a commit by ID and verify it belongs to the given bundle.
     */
    private function resolveCommit(ExerciseBundle $bundle, int $commitId, string $field): ExerciseBundleCommit
    {
        $commit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)
            ->where('id', $commitId)
            ->first();

        if (!$commit) {
            throw ValidationException::withMessages([
                $field => ['The specified commit does not belong to this bundle.'],
            ]);
        }

        return $commit;
    }
}
