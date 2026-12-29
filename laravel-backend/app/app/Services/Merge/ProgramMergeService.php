<?php

namespace App\Services\Merge;

use App\Exceptions\MergeConflictException;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Services\Commit\ProgramCommitService;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ProgramMergeService
{
    public function __construct(
        private readonly MergeBaseService $mergeBaseService,
        private readonly ProgramCommitService $commitService,
    ) {}

    /**
     * Merge two commits on a program.
     *
     * @return array{ProgramCommit, bool} [commit, was_fast_forward]
     */
    public function merge(
        Program $program,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        bool $squash = false,
    ): array {
        $targetCommit = $this->resolveCommit($program, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($program, $sourceCommitId, 'source_commit_id');

        if ($targetCommit->id === $sourceCommit->id) {
            throw ValidationException::withMessages([
                'source_commit_id' => ['Target and source commits must be different.'],
            ]);
        }

        // Fast-forward: target is ancestor of source.
        if ($this->mergeBaseService->isAncestor($targetCommit, $sourceCommit)) {
            $sourceCommit->load(ProgramCommitService::COMMIT_EAGER_LOADS);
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
        $baseDays = $this->flattenCommit($mergeBase);
        $targetDays = $this->flattenCommit($targetCommit);
        $sourceDays = $this->flattenCommit($sourceCommit);

        // Three-way merge on days and items separately.
        $dayResult = $this->threeWayMerge($baseDays['days'], $targetDays['days'], $sourceDays['days']);
        $itemResult = $this->threeWayMerge($baseDays['items'], $targetDays['items'], $sourceDays['items']);

        $allConflicts = array_merge($dayResult['conflicts'], $itemResult['conflicts']);

        if (!empty($allConflicts)) {
            $autoMerged = $this->buildAutoMergedPayload($dayResult['merged'], $itemResult['merged']);

            throw new MergeConflictException([
                'target_commit_id' => $targetCommit->id,
                'source_commit_id' => $sourceCommit->id,
                'auto_merged' => $autoMerged,
                'conflicts' => $allConflicts,
            ]);
        }

        // Rebuild the day tree from merged flat maps.
        $resolvedDays = $this->rebuildTree($dayResult['merged'], $itemResult['merged']);

        if ($squash) {
            return [$this->commitService->createSquashMergeCommit(
                $program,
                $userId,
                'Squash merge',
                "Squash merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
                $targetCommit,
                $resolvedDays,
            ), false];
        }

        return [$this->commitService->createMergeCommit(
            $program,
            $userId,
            'Merge commit',
            "Merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedDays,
        ), false];
    }

    /**
     * Resolve conflicts submitted by the client and create the merge commit.
     */
    public function mergeResolve(
        Program $program,
        int $targetCommitId,
        int $sourceCommitId,
        int $userId,
        array $resolvedDays,
    ): ProgramCommit {
        $targetCommit = $this->resolveCommit($program, $targetCommitId, 'target_commit_id');
        $sourceCommit = $this->resolveCommit($program, $sourceCommitId, 'source_commit_id');

        return $this->commitService->createMergeCommit(
            $program,
            $userId,
            'Merge commit (resolved)',
            "Resolved merge of commit #{$sourceCommit->id} into #{$targetCommit->id}",
            $targetCommit,
            $sourceCommit,
            $resolvedDays,
        );
    }

    /**
     * Squash commits along a linear path.
     */
    public function squash(
        Program $program,
        int $fromCommitId,
        int $toCommitId,
    ): ProgramCommit {
        $fromCommit = $this->resolveCommit($program, $fromCommitId, 'from_commit_id');
        $toCommit = $this->resolveCommit($program, $toCommitId, 'to_commit_id');

        if ($fromCommit->id === $toCommit->id) {
            throw ValidationException::withMessages([
                'to_commit_id' => ['From and to commits must be different.'],
            ]);
        }

        $chain = $this->walkLinearChain($fromCommit, $toCommit);

        $intermediateIds = array_slice($chain, 1, -1);

        if (!empty($intermediateIds)) {
            $branchedOff = ProgramCommit::where(function ($q) use ($intermediateIds) {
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
                ProgramCommit::whereIn('id', $intermediateIds)->delete();
            }

            $toCommit->update(['parent_commit_id' => $fromCommit->id]);

            $toCommit->load(ProgramCommitService::COMMIT_EAGER_LOADS);

            return $toCommit;
        });
    }

    /**
     * Flatten a commit's day/item tree into UUID-keyed maps for merging.
     *
     * @return array{days: array<string,array>, items: array<string,array>}
     */
    private function flattenCommit(ProgramCommit $commit): array
    {
        $commit->load(['days.items']);

        $days = [];
        $items = [];

        foreach ($commit->days as $day) {
            $days[$day->uuid] = [
                'day_index' => $day->day_index,
                'is_rest_day' => $day->is_rest_day,
            ];

            foreach ($day->items as $item) {
                $items[$item->uuid] = [
                    'parent_day_uuid' => $day->uuid,
                    'workout_commit_id' => $item->workout_commit_id,
                    'workout_modifier_json' => $item->workout_modifier_json,
                ];
            }
        }

        return ['days' => $days, 'items' => $items];
    }

    /**
     * Three-way merge for UUID-keyed maps.
     * Works for both days and items — items are compared by all field values.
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
                    // Removed in source, unchanged in target -> remove.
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
                    // Removed in target, unchanged in source -> remove.
                } else {
                    $conflicts[] = [
                        'uuid' => $uuid,
                        'base_version' => $baseVal,
                        'target_version' => null,
                        'source_version' => $sourceVal,
                    ];
                }
            } elseif ($inBase && !$inTarget && !$inSource) {
                // Removed in both -> remove.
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
     * Rebuild the day tree from flat merged maps.
     */
    private function rebuildTree(array $mergedDays, array $mergedItems): array
    {
        // Group items by parent day UUID.
        $itemsByDay = [];
        foreach ($mergedItems as $uuid => $item) {
            $parentUuid = $item['parent_day_uuid'];
            $itemsByDay[$parentUuid][] = [
                'uuid' => $uuid,
                'workout_commit_id' => $item['workout_commit_id'],
                'workout_modifier_json' => $item['workout_modifier_json'],
            ];
        }

        $result = [];
        foreach ($mergedDays as $uuid => $day) {
            $result[] = [
                'uuid' => $uuid,
                'day_index' => $day['day_index'],
                'is_rest_day' => $day['is_rest_day'],
                'items' => $itemsByDay[$uuid] ?? [],
            ];
        }

        return $this->renumberDayIndices($result);
    }

    /**
     * Renumber `day_index` collisions produced by three-way merges where
     * target + source both contributed a day at the same position with
     * different UUIDs. Policy is **renumber, don't deduplicate** —
     * collided rows shift to the next available `day_index`, preserving
     * both days' content (matches the user-confirmed merge policy from
     * vcs_engine_fixes.md Phase B).
     *
     * Deterministic ordering: within each collision group rows are
     * sorted by UUID lexicographically, so the same merged map always
     * produces the same renumbered output.
     *
     * @param array $days  Rebuilt day rows ([{uuid, day_index, is_rest_day, items}, ...])
     * @return array       Same shape with `day_index` collisions resolved.
     */
    private function renumberDayIndices(array $days): array
    {
        // Group row indices by their day_index.
        $byIndex = [];
        foreach ($days as $i => $day) {
            $byIndex[$day['day_index']][] = $i;
        }

        // Bail early if no collisions.
        $hasCollision = false;
        foreach ($byIndex as $positions) {
            if (count($positions) > 1) {
                $hasCollision = true;
                break;
            }
        }
        if (!$hasCollision) {
            return $days;
        }

        // Live "used" set of day_index values; updated as we shift rows.
        $usedSet = [];
        foreach ($days as $day) {
            $usedSet[$day['day_index']] = true;
        }

        // Walk collision groups in ascending day_index order so cascades
        // resolve from the lowest index upward (deterministic).
        $indices = array_keys($byIndex);
        sort($indices);

        foreach ($indices as $idx) {
            $positions = $byIndex[$idx];
            if (count($positions) <= 1) {
                continue;
            }

            // Sort the colliding rows by UUID lex order — the only
            // information available on the rebuilt tree, and stable
            // across re-runs.
            usort($positions, fn ($a, $b) => strcmp($days[$a]['uuid'], $days[$b]['uuid']));

            // First row keeps its day_index; subsequent rows shift to the
            // next available index above the current one (cascading).
            for ($k = 1; $k < count($positions); $k++) {
                $candidate = $idx + 1;
                while (isset($usedSet[$candidate])) {
                    $candidate++;
                }
                $days[$positions[$k]]['day_index'] = $candidate;
                $usedSet[$candidate] = true;
            }
        }

        return $days;
    }

    /**
     * Build the auto_merged payload for conflict responses.
     */
    private function buildAutoMergedPayload(array $mergedDays, array $mergedItems): array
    {
        return $this->rebuildTree($mergedDays, $mergedItems);
    }

    /**
     * Walk from toCommit backwards to fromCommit collecting the linear chain.
     *
     * @return int[]
     */
    private function walkLinearChain(ProgramCommit $fromCommit, ProgramCommit $toCommit): array
    {
        $chain = [$toCommit->id];
        $current = $toCommit;
        $maxIterations = 1000;

        while ($current->id !== $fromCommit->id && $maxIterations-- > 0) {
            if ($current->parent_commit_id === null) {
                throw new \App\Exceptions\InvalidSquashRangeException();
            }

            $parent = ProgramCommit::find($current->parent_commit_id);

            if (!$parent || $parent->program_id !== $fromCommit->program_id) {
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

    private function resolveCommit(Program $program, int $commitId, string $field): ProgramCommit
    {
        $commit = ProgramCommit::where('program_id', $program->id)
            ->where('id', $commitId)
            ->first();

        if (!$commit) {
            throw ValidationException::withMessages([
                $field => ['The specified commit does not belong to this program.'],
            ]);
        }

        return $commit;
    }
}
