<?php

namespace App\Services\Merge;

use App\Exceptions\MergeConflictException;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Services\Commit\WorkoutCommitService;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class WorkoutMergeService
{
    public function __construct(
        private readonly MergeBaseService $mergeBaseService,
        private readonly WorkoutCommitService $commitService,
    ) {}

    /**
     * Merge two commits on a workout.
     *
     * @return array{WorkoutCommit, bool} [commit, was_fast_forward]
     */
    public function merge(
        Workout $workout,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        bool $squash = false,
    ): array {
        $targetCommit = $this->resolveCommit($workout, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($workout, $sourceCommitId, 'source_commit_id');

        if ($targetCommit->id === $sourceCommit->id) {
            throw ValidationException::withMessages([
                'source_commit_id' => ['Target and source commits must be different.'],
            ]);
        }

        // Fast-forward: target is ancestor of source.
        if ($this->mergeBaseService->isAncestor($targetCommit, $sourceCommit)) {
            $sourceCommit->load(WorkoutCommitService::commitEagerLoads());
            return [$sourceCommit, true];
        }

        // Find merge base.
        $mergeBase = $this->mergeBaseService->find($targetCommit, $sourceCommit);

        if (!$mergeBase) {
            throw ValidationException::withMessages([
                'source_commit_id' => ['These commits have no common ancestor and cannot be merged.'],
            ]);
        }

        // Flatten all three commits to UUID-keyed maps.
        $baseBlocks = $this->flattenCommit($mergeBase);
        $targetBlocks = $this->flattenCommit($targetCommit);
        $sourceBlocks = $this->flattenCommit($sourceCommit);

        // Three-way merge on blocks and exercises separately.
        $blockResult = $this->threeWayMerge($baseBlocks['blocks'], $targetBlocks['blocks'], $sourceBlocks['blocks']);
        $exerciseResult = $this->threeWayMerge($baseBlocks['exercises'], $targetBlocks['exercises'], $sourceBlocks['exercises']);

        $allConflicts = array_merge($blockResult['conflicts'], $exerciseResult['conflicts']);

        if (!empty($allConflicts)) {
            $autoMerged = $this->buildAutoMergedPayload($blockResult['merged'], $exerciseResult['merged']);

            // Build exercise name lookup from the flattened exercise maps.
            $allExerciseIds = array_unique(array_merge(
                array_column($targetBlocks['exercises'], 'exercise_id'),
                array_column($sourceBlocks['exercises'], 'exercise_id'),
            ));
            $exerciseNames = \App\Models\Exercise::whereIn('id', $allExerciseIds)
                ->pluck('name', 'id')
                ->toArray();

            throw new MergeConflictException([
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
                'auto_merged' => $autoMerged,
                'conflicts' => $allConflicts,
                'exercise_names' => $exerciseNames,
            ]);
        }

        // Rebuild the block tree from merged flat maps.
        $resolvedBlocks = $this->rebuildTree($blockResult['merged'], $exerciseResult['merged']);

        if ($squash) {
            return [$this->commitService->createSquashMergeCommit(
                $workout,
                $userId,
                'Squash merge',
                "Squash merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
                $targetCommit,
                $resolvedBlocks,
            ), false];
        }

        return [$this->commitService->createMergeCommit(
            $workout,
            $userId,
            'Merge commit',
            "Merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedBlocks,
        ), false];
    }

    /**
     * Resolve conflicts submitted by the client and create the merge commit.
     *
     * @param array $resolvedBlocks Fully resolved block tree
     */
    public function mergeResolve(
        Workout $workout,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        array $resolvedBlocks,
    ): WorkoutCommit {
        $targetCommit = $this->resolveCommit($workout, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($workout, $sourceCommitId, 'source_commit_id');

        return $this->commitService->createMergeCommit(
            $workout,
            $userId,
            'Merge commit (resolved)',
            "Resolved merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedBlocks,
        );
    }

    /**
     * Squash commits along a linear path.
     */
    public function squash(
        Workout $workout,
        int $fromCommitId,
        int $toCommitId,
    ): WorkoutCommit {
        $fromCommit = $this->resolveCommit($workout, $fromCommitId, 'from_commit_id');
        $toCommit = $this->resolveCommit($workout, $toCommitId, 'to_commit_id');

        if ($fromCommit->id === $toCommit->id) {
            throw ValidationException::withMessages([
                'to_commit_id' => ['From and to commits must be different.'],
            ]);
        }

        $chain = $this->walkLinearChain($fromCommit, $toCommit);

        $intermediateIds = array_slice($chain, 1, -1);

        if (!empty($intermediateIds)) {
            $branchedOff = WorkoutCommit::where(function ($q) use ($intermediateIds) {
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
            if (!empty($intermediateIds)) {
                WorkoutCommit::whereIn('id', $intermediateIds)->delete();
            }

            $toCommit->update(['parent_commit_id' => $fromCommit->id]);

            $toCommit->load(WorkoutCommitService::commitEagerLoads());

            return $toCommit;
        });
    }

    /**
     * Flatten a commit's block/exercise tree into UUID-keyed maps for merging.
     *
     * @return array{blocks: array<string,array>, exercises: array<string,array>}
     */
    private function flattenCommit(WorkoutCommit $commit): array
    {
        $commit->load(WorkoutCommitService::blockTreeSimpleEagerLoads());

        $blocks = [];
        $exercises = [];

        $this->flattenBlocksRecursive($commit->blocks->whereNull('parent_block_id'), null, $blocks, $exercises);

        return ['blocks' => $blocks, 'exercises' => $exercises];
    }

    private function flattenBlocksRecursive($blockCollection, ?string $parentBlockUuid, array &$blocks, array &$exercises): void
    {
        foreach ($blockCollection as $block) {
            $blocks[$block->uuid] = [
                'block_type_id' => $block->block_type_id,
                'parent_block_uuid' => $parentBlockUuid,
                'order_index' => $block->order_index,
                'sets' => $block->sets,
                'rest_after_round_seconds' => $block->rest_after_round_seconds,
            ];

            foreach ($block->exercises as $exercise) {
                $exercises[$exercise->uuid] = [
                    'exercise_id' => $exercise->exercise_id,
                    'parent_block_uuid' => $block->uuid,
                    'order_index' => $exercise->order_index,
                    'target_rep_range_min' => $exercise->target_rep_range_min,
                    'target_rep_range_max' => $exercise->target_rep_range_max,
                ];
            }

            if ($block->relationLoaded('childBlocks')) {
                $this->flattenBlocksRecursive($block->childBlocks, $block->uuid, $blocks, $exercises);
            }
        }
    }

    /**
     * Three-way merge for UUID-keyed maps.
     * Works for both blocks and exercises — items are compared by all field values.
     *
     * @return array{merged: array<string,array>, conflicts: array}
     */
    private function threeWayMerge(array $baseMap, array $targetMap, array $sourceMap): array
    {
        $merged = [];
        $conflicts = [];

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
                if ($targetVal === $baseVal && $sourceVal === $baseVal) {
                    $merged[$uuid] = $baseVal;
                } elseif ($targetVal !== $baseVal && $sourceVal === $baseVal) {
                    $merged[$uuid] = $targetVal;
                } elseif ($sourceVal !== $baseVal && $targetVal === $baseVal) {
                    $merged[$uuid] = $sourceVal;
                } elseif ($targetVal === $sourceVal) {
                    $merged[$uuid] = $targetVal;
                } else {
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => $baseVal,
                        'target_version' => $targetVal,
                        'source_version' => $sourceVal,
                    ];
                }
            } elseif ($inBase && $inTarget && !$inSource) {
                if ($targetVal === $baseVal) {
                    // Removed in source, unchanged in target → remove.
                } else {
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => $baseVal,
                        'target_version' => $targetVal,
                        'source_version' => null,
                    ];
                }
            } elseif ($inBase && !$inTarget && $inSource) {
                if ($sourceVal === $baseVal) {
                    // Removed in target, unchanged in source → remove.
                } else {
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => $baseVal,
                        'target_version' => null,
                        'source_version' => $sourceVal,
                    ];
                }
            } elseif ($inBase && !$inTarget && !$inSource) {
                // Removed in both → remove.
            } elseif (!$inBase && $inTarget && !$inSource) {
                $merged[$uuid] = $targetVal;
            } elseif (!$inBase && !$inTarget && $inSource) {
                $merged[$uuid] = $sourceVal;
            } elseif (!$inBase && $inTarget && $inSource) {
                if ($targetVal === $sourceVal) {
                    $merged[$uuid] = $targetVal;
                } else {
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => null,
                        'target_version' => $targetVal,
                        'source_version' => $sourceVal,
                    ];
                }
            }
        }

        return ['merged' => $merged, 'conflicts' => $conflicts];
    }

    /**
     * Rebuild the recursive block tree from flat merged maps.
     */
    private function rebuildTree(array $mergedBlocks, array $mergedExercises): array
    {
        // Group exercises by parent block UUID.
        $exercisesByBlock = [];
        foreach ($mergedExercises as $uuid => $exercise) {
            $parentUuid = $exercise['parent_block_uuid'];
            $exercisesByBlock[$parentUuid][] = [
                'uuid' => $uuid,
                'exercise_id' => $exercise['exercise_id'],
                'order_index' => $exercise['order_index'],
                'target_rep_range_min' => $exercise['target_rep_range_min'],
                'target_rep_range_max' => $exercise['target_rep_range_max'],
            ];
        }

        // Group blocks by parent block UUID.
        $blocksByParent = [];
        foreach ($mergedBlocks as $uuid => $block) {
            $parentUuid = $block['parent_block_uuid'];
            $blocksByParent[$parentUuid][] = array_merge($block, ['uuid' => $uuid]);
        }

        return $this->buildTreeRecursive(null, $blocksByParent, $exercisesByBlock);
    }

    private function buildTreeRecursive(?string $parentUuid, array &$blocksByParent, array &$exercisesByBlock): array
    {
        $blocks = $blocksByParent[$parentUuid] ?? [];
        $result = [];

        foreach ($blocks as $block) {
            $uuid = $block['uuid'];

            $result[] = [
                'uuid' => $uuid,
                'block_type_id' => $block['block_type_id'],
                'order_index' => $block['order_index'],
                'sets' => $block['sets'],
                'rest_after_round_seconds' => $block['rest_after_round_seconds'],
                // Renumber sibling exercises within this block — same
                // policy as the sibling block renumber below.
                'exercises' => $this->renumberOrderIndices($exercisesByBlock[$uuid] ?? []),
                'children' => $this->buildTreeRecursive($uuid, $blocksByParent, $exercisesByBlock),
            ];
        }

        // Renumber siblings at this level so two blocks added at the
        // same `(parent, order_index)` with different UUIDs across two
        // merge branches don't both land with the same `order_index`
        // (MT-155 — same shape as the program day_index bug).
        return $this->renumberOrderIndices($result);
    }

    /**
     * Renumber `order_index` collisions within a sibling group (blocks
     * sharing a parent, or exercises sharing a parent block). When two
     * siblings collide on `order_index`, lex-smaller UUID keeps its
     * index; later rows shift to the next unused index, cascading past
     * any pre-existing rows.
     *
     * Mirrors `ProgramMergeService::renumberDayIndices` but operates
     * per sibling group (workouts are recursive; programs are flat).
     *
     * @param array $siblings  Rows with at least `uuid` + `order_index` keys.
     * @return array           Same shape with collisions resolved.
     */
    private function renumberOrderIndices(array $siblings): array
    {
        $byIndex = [];
        foreach ($siblings as $i => $sibling) {
            $byIndex[$sibling['order_index']][] = $i;
        }

        $hasCollision = false;
        foreach ($byIndex as $positions) {
            if (count($positions) > 1) {
                $hasCollision = true;
                break;
            }
        }
        if (!$hasCollision) {
            return $siblings;
        }

        $usedSet = [];
        foreach ($siblings as $sibling) {
            $usedSet[$sibling['order_index']] = true;
        }

        $indices = array_keys($byIndex);
        sort($indices);

        foreach ($indices as $idx) {
            $positions = $byIndex[$idx];
            if (count($positions) <= 1) {
                continue;
            }

            usort($positions, fn ($a, $b) => strcmp($siblings[$a]['uuid'], $siblings[$b]['uuid']));

            for ($k = 1; $k < count($positions); $k++) {
                $candidate = $idx + 1;
                while (isset($usedSet[$candidate])) {
                    $candidate++;
                }
                $siblings[$positions[$k]]['order_index'] = $candidate;
                $usedSet[$candidate] = true;
            }
        }

        return $siblings;
    }

    /**
     * Build the auto_merged payload for conflict responses.
     */
    private function buildAutoMergedPayload(array $mergedBlocks, array $mergedExercises): array
    {
        return $this->rebuildTree($mergedBlocks, $mergedExercises);
    }

    /**
     * Walk from toCommit backwards to fromCommit collecting the linear chain.
     *
     * @return int[]
     */
    private function walkLinearChain(WorkoutCommit $fromCommit, WorkoutCommit $toCommit): array
    {
        $chain = [$toCommit->id];
        $current = $toCommit;
        $maxIterations = 1000;

        while ($current->id !== $fromCommit->id && $maxIterations-- > 0) {
            if ($current->parent_commit_id === null) {
                throw new \App\Exceptions\InvalidSquashRangeException();
            }

            $parent = WorkoutCommit::find($current->parent_commit_id);

            if (!$parent || $parent->workout_id !== $fromCommit->workout_id) {
                throw new \App\Exceptions\InvalidSquashRangeException();
            }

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

    private function resolveCommit(Workout $workout, int $commitId, string $field): WorkoutCommit
    {
        $commit = WorkoutCommit::where('workout_id', $workout->id)
            ->where('id', $commitId)
            ->first();

        if (!$commit) {
            throw ValidationException::withMessages([
                $field => ['The specified commit does not belong to this workout.'],
            ]);
        }

        return $commit;
    }
}
