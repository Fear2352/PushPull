<?php

namespace App\Services\Commit;

use App\Exceptions\DuplicateCommitException;
use App\Models\Workout;
use App\Models\WorkoutBlock;
use App\Models\WorkoutBlockExercise;
use App\Models\WorkoutCommit;
use App\Services\AutoForkService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class WorkoutCommitService
{
    /**
     * Eager loads for a full commit block tree, dynamically built to MAX_BLOCK_DEPTH.
     * Includes 'creator' at the top level.
     */
    public static function commitEagerLoads(): array
    {
        return array_merge(self::blockTreeEagerLoads(), ['creator']);
    }

    /**
     * Build eager load paths for the recursive block tree up to MAX_BLOCK_DEPTH levels.
     * Each level gets: blockType, exercises.exercise.creator, exercises.exercise.visibilityType,
     * exercises.exercise.exerciseMuscles.muscle, exercises.exercise.exerciseMuscles.category.
     */
    public static function blockTreeEagerLoads(): array
    {
        $loads = [];
        $exerciseSuffixes = [
            'exercises.exercise.creator',
            'exercises.exercise.visibilityType',
            'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
            'exercises.exercise.exerciseMuscles.category',
        ];

        for ($depth = 0; $depth < self::MAX_BLOCK_DEPTH; $depth++) {
            $prefix = 'blocks' . str_repeat('.childBlocks', $depth);
            $loads[] = $prefix . '.blockType';
            foreach ($exerciseSuffixes as $suffix) {
                $loads[] = $prefix . '.' . $suffix;
            }
        }

        return $loads;
    }

    /**
     * Build eager load paths for the block tree with only exercises (no blockType/exercise details).
     * Used by merge flattening and fork copying where only structure + exercise IDs are needed.
     */
    public static function blockTreeSimpleEagerLoads(): array
    {
        $loads = [];

        for ($depth = 0; $depth < self::MAX_BLOCK_DEPTH; $depth++) {
            $prefix = 'blocks' . str_repeat('.childBlocks', $depth);
            $loads[] = $prefix . '.exercises';
        }

        return $loads;
    }

    public function __construct(
        private CommitHashService $hashService,
        private AutoForkService $autoForkService,
    ) {}

    /**
     * Create a new commit on a workout.
     *
     * @param Workout $workout The parent workout
     * @param int $userId The user creating the commit
     * @param string $name Commit name
     * @param string $message Commit message
     * @param int|null $parentCommitId Parent commit ID (null for root commit)
     * @param array $blocks Recursive block tree
     * @return WorkoutCommit
     */
    public function createCommit(
        Workout $workout,
        int $userId,
        string $name,
        string $message,
        ?int $parentCommitId,
        array $blocks,
    ): WorkoutCommit {
        $computedHash = null;

        try {
            return DB::transaction(function () use ($workout, $userId, $name, $message, $parentCommitId, $blocks, &$computedHash) {
                $parentCommit = null;

                if ($parentCommitId !== null) {
                    $parentCommit = WorkoutCommit::where('workout_id', $workout->id)
                        ->where('id', $parentCommitId)
                        ->first();

                    if (!$parentCommit) {
                        throw ValidationException::withMessages([
                            'parent_commit_id' => ['The specified parent commit does not belong to this workout.'],
                        ]);
                    }
                }

                // Auto-fork cross-owner exercise refs (Phase H.3) —
                // remap exercise_id before resolveBlockTree so the
                // canonical content + snapshot rows reference the
                // caller's forks.
                $blocks = $this->autoForkExerciseRefs($blocks, $userId);

                // Collect valid UUIDs from parent commit's snapshot.
                $parentUuids = $this->collectParentUuids($parentCommit);

                // Resolve UUIDs and validate the block tree.
                $resolvedBlocks = $this->resolveBlockTree($blocks, $parentCommit, $parentUuids);

                // Build canonical content for hashing.
                $canonicalContent = $this->buildCanonicalContent($resolvedBlocks);

                $computedHash = $this->hashService->compute(
                    'wo',
                    $workout->id,
                    $parentCommit?->hash,
                    null,
                    $canonicalContent,
                );

                $commit = WorkoutCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'workout_id' => $workout->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommitId,
                    'merge_parent_commit_id' => null,
                ]);

                // Create snapshot rows recursively.
                $this->createSnapshotBlocks($commit, $resolvedBlocks, null);

                $commit->load(self::commitEagerLoads());

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505' && $computedHash !== null) {
                return $this->handleDuplicateHash($workout->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a merge commit (used by the merge service).
     */
    public function createMergeCommit(
        Workout $workout,
        int $userId,
        string $name,
        string $message,
        WorkoutCommit $targetCommit,
        WorkoutCommit $sourceCommit,
        array $resolvedBlocks,
    ): WorkoutCommit {
        // Validate the resolved block tree (user-submitted merge resolution).
        $this->validateResolvedBlockTree($resolvedBlocks);

        // Auto-fork cross-owner exercise refs that the user may have
        // picked in the merge-conflict resolver (Phase H.3.6).
        $resolvedBlocks = $this->autoForkExerciseRefs($resolvedBlocks, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedBlocks);

        $computedHash = $this->hashService->compute(
            'wo',
            $workout->id,
            $targetCommit->hash,
            $sourceCommit->hash,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($workout, $userId, $name, $message, $targetCommit, $sourceCommit, $resolvedBlocks, $computedHash) {
                $commit = WorkoutCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'workout_id' => $workout->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $targetCommit->id,
                    'merge_parent_commit_id' => $sourceCommit->id,
                ]);

                $this->createSnapshotBlocks($commit, $resolvedBlocks, null);

                $commit->load(self::commitEagerLoads());

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($workout->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a squash merge commit (normal commit with one parent, pre-resolved content).
     */
    public function createSquashMergeCommit(
        Workout $workout,
        int $userId,
        string $name,
        string $message,
        WorkoutCommit $parentCommit,
        array $resolvedBlocks,
    ): WorkoutCommit {
        // Squash-merge resolution goes through the same path as merge
        // resolution — auto-fork any cross-owner exercise refs.
        $resolvedBlocks = $this->autoForkExerciseRefs($resolvedBlocks, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedBlocks);

        $computedHash = $this->hashService->compute(
            'wo',
            $workout->id,
            $parentCommit->hash,
            null,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($workout, $userId, $name, $message, $parentCommit, $resolvedBlocks, $computedHash) {
                $commit = WorkoutCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'workout_id' => $workout->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommit->id,
                    'merge_parent_commit_id' => null,
                ]);

                $this->createSnapshotBlocks($commit, $resolvedBlocks, null);

                $commit->load(self::commitEagerLoads());

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($workout->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Collect all block and exercise UUIDs from a parent commit's snapshot.
     *
     * @return array{blocks: array<string,true>, exercises: array<string,true>}
     */
    private function collectParentUuids(?WorkoutCommit $parentCommit): array
    {
        $result = ['blocks' => [], 'exercises' => []];

        if (!$parentCommit) {
            return $result;
        }

        $blocks = WorkoutBlock::where('workout_commit_id', $parentCommit->id)->get();
        foreach ($blocks as $block) {
            $result['blocks'][$block->uuid] = true;
        }

        $blockIds = $blocks->pluck('id')->all();
        if ($blockIds) {
            $exercises = WorkoutBlockExercise::whereIn('workout_block_id', $blockIds)->get();
            foreach ($exercises as $exercise) {
                $result['exercises'][$exercise->uuid] = true;
            }
        }

        return $result;
    }

    /**
     * Resolve UUIDs and validate the block tree recursively.
     * Validates: required fields, no duplicate UUIDs, UUIDs exist in parent commit,
     * order_index no collisions at all levels including top-level siblings.
     *
     * @return array Resolved block tree with all UUIDs assigned
     */
    private function resolveBlockTree(array $blocks, ?WorkoutCommit $parentCommit, array $parentUuids): array
    {
        $usedUuids = ['blocks' => [], 'exercises' => []];

        // Validate top-level block order_index duplicates (sibling blocks at root).
        $topLevelOrderIndices = array_column($blocks, 'order_index');
        if (count($topLevelOrderIndices) !== count(array_unique($topLevelOrderIndices))) {
            throw ValidationException::withMessages([
                'blocks' => ['Duplicate order_index values found among top-level blocks.'],
            ]);
        }

        return $this->resolveBlockTreeRecursive($blocks, $parentCommit, $parentUuids, $usedUuids, depth: 1);
    }

    /**
     * Maximum allowed block nesting depth.
     * Eager loads, merge flattening, and fork copying all rely on this limit.
     */
    public const MAX_BLOCK_DEPTH = 10;

    private function resolveBlockTreeRecursive(
        array $blocks,
        ?WorkoutCommit $parentCommit,
        array $parentUuids,
        array &$usedUuids,
        int $depth = 1,
    ): array {
        $resolved = [];

        if ($depth > self::MAX_BLOCK_DEPTH) {
            throw ValidationException::withMessages([
                'blocks' => ['Block nesting exceeds maximum depth of ' . self::MAX_BLOCK_DEPTH . '.'],
            ]);
        }

        foreach ($blocks as $blockIndex => $block) {
            // Validate required block fields (covers nested blocks not validated by FormRequest).
            $this->validateBlockFields($block, $blockIndex);

            $blockUuid = $block['uuid'] ?? null;

            if ($blockUuid !== null) {
                $this->validateUuid($blockUuid, 'block', $parentCommit, $parentUuids['blocks'], $usedUuids['blocks']);
                $usedUuids['blocks'][$blockUuid] = true;
            } else {
                $blockUuid = (string) Str::uuid();
            }

            // Validate order_index: collect all order indices within this block's children.
            $childOrderIndices = [];
            $children = $block['children'] ?? [];
            $exercises = $block['exercises'] ?? [];

            foreach ($children as $child) {
                if (!isset($child['order_index']) || !is_int($child['order_index'])) {
                    throw ValidationException::withMessages([
                        'blocks' => ['Each child block must have an integer order_index.'],
                    ]);
                }
                $childOrderIndices[] = $child['order_index'];
            }
            foreach ($exercises as $exercise) {
                if (!isset($exercise['order_index']) || !is_int($exercise['order_index'])) {
                    throw ValidationException::withMessages([
                        'blocks' => ['Each exercise must have an integer order_index.'],
                    ]);
                }
                $childOrderIndices[] = $exercise['order_index'];
            }

            // Check for duplicate order indices within this parent block.
            if (count($childOrderIndices) !== count(array_unique($childOrderIndices))) {
                throw ValidationException::withMessages([
                    'blocks' => ['Duplicate order_index values found within a block. Child blocks and exercises share the same order_index sequence.'],
                ]);
            }

            // Resolve exercises (validate required fields for each).
            $resolvedExercises = [];
            foreach ($exercises as $exerciseIndex => $exercise) {
                $this->validateExerciseFields($exercise, $exerciseIndex);

                $exerciseUuid = $exercise['uuid'] ?? null;

                if ($exerciseUuid !== null) {
                    $this->validateUuid($exerciseUuid, 'exercise', $parentCommit, $parentUuids['exercises'], $usedUuids['exercises']);
                    $usedUuids['exercises'][$exerciseUuid] = true;
                } else {
                    $exerciseUuid = (string) Str::uuid();
                }

                $resolvedExercises[] = [
                    'uuid' => $exerciseUuid,
                    'exercise_id' => $exercise['exercise_id'],
                    'order_index' => $exercise['order_index'],
                    'target_rep_range_min' => $exercise['target_rep_range_min'],
                    'target_rep_range_max' => $exercise['target_rep_range_max'],
                ];
            }

            // Recursively resolve child blocks.
            $resolvedChildren = [];
            if (!empty($children)) {
                $resolvedChildren = $this->resolveBlockTreeRecursive(
                    $children,
                    $parentCommit,
                    $parentUuids,
                    $usedUuids,
                    depth: $depth + 1,
                );
            }

            $resolved[] = [
                'uuid' => $blockUuid,
                'block_type_id' => $block['block_type_id'],
                'order_index' => $block['order_index'],
                'sets' => $block['sets'] ?? 1,
                'rest_after_round_seconds' => $block['rest_after_round_seconds'],
                'exercises' => $resolvedExercises,
                'children' => $resolvedChildren,
            ];
        }

        return $resolved;
    }

    /**
     * Validate a client-supplied UUID against the parent commit.
     */
    private function validateUuid(
        string $uuid,
        string $type,
        ?WorkoutCommit $parentCommit,
        array $parentTypeUuids,
        array $usedTypeUuids,
    ): void {
        if (!$parentCommit) {
            throw ValidationException::withMessages([
                'blocks' => ["UUID \"{$uuid}\" was provided but this is a root commit with no parent."],
            ]);
        }

        if (!isset($parentTypeUuids[$uuid])) {
            throw ValidationException::withMessages([
                'blocks' => ["UUID \"{$uuid}\" does not exist in the parent commit's {$type} snapshot."],
            ]);
        }

        if (isset($usedTypeUuids[$uuid])) {
            throw ValidationException::withMessages([
                'blocks' => ["Duplicate UUID \"{$uuid}\" in {$type} list."],
            ]);
        }
    }

    /**
     * Validate required fields on a block (covers nested blocks not validated by FormRequest).
     */
    private function validateBlockFields(array $block, int $index): void
    {
        $errors = [];

        if (!isset($block['block_type_id']) || !is_int($block['block_type_id'])) {
            $errors[] = "Block at index {$index} is missing a valid block_type_id.";
        }

        if (!isset($block['order_index']) || !is_int($block['order_index'])) {
            $errors[] = "Block at index {$index} is missing a valid order_index.";
        }

        if (!isset($block['rest_after_round_seconds']) || !is_int($block['rest_after_round_seconds'])) {
            $errors[] = "Block at index {$index} is missing a valid rest_after_round_seconds.";
        }

        if ($errors) {
            throw ValidationException::withMessages(['blocks' => $errors]);
        }
    }

    /**
     * Validate required fields on an exercise within a block.
     */
    private function validateExerciseFields(array $exercise, int $index): void
    {
        $errors = [];

        if (!isset($exercise['exercise_id']) || !is_int($exercise['exercise_id'])) {
            $errors[] = "Exercise at index {$index} is missing a valid exercise_id.";
        }

        if (!isset($exercise['order_index']) || !is_int($exercise['order_index'])) {
            $errors[] = "Exercise at index {$index} is missing a valid order_index.";
        }

        if (!isset($exercise['target_rep_range_min']) || !is_int($exercise['target_rep_range_min'])) {
            $errors[] = "Exercise at index {$index} is missing a valid target_rep_range_min.";
        }

        if (!isset($exercise['target_rep_range_max']) || !is_int($exercise['target_rep_range_max'])) {
            $errors[] = "Exercise at index {$index} is missing a valid target_rep_range_max.";
        }

        if ($errors) {
            throw ValidationException::withMessages(['blocks' => $errors]);
        }
    }

    /**
     * Build the canonical content for hash computation.
     * Flattens the block tree into sorted maps keyed by UUID.
     */
    private function buildCanonicalContent(array $resolvedBlocks): array
    {
        $blockMap = [];
        $exerciseMap = [];

        $this->flattenForHash($resolvedBlocks, null, $blockMap, $exerciseMap);

        ksort($blockMap);
        ksort($exerciseMap);

        return ['blocks' => $blockMap, 'exercises' => $exerciseMap];
    }

    private function flattenForHash(
        array $blocks,
        ?string $parentBlockUuid,
        array &$blockMap,
        array &$exerciseMap,
    ): void {
        foreach ($blocks as $block) {
            $blockMap[$block['uuid']] = [
                'block_type_id' => $block['block_type_id'],
                'parent_block_uuid' => $parentBlockUuid,
                'order_index' => $block['order_index'],
                'sets' => $block['sets'],
                'rest_after_round_seconds' => $block['rest_after_round_seconds'],
            ];

            foreach ($block['exercises'] as $exercise) {
                $exerciseMap[$exercise['uuid']] = [
                    'exercise_id' => $exercise['exercise_id'],
                    'parent_block_uuid' => $block['uuid'],
                    'order_index' => $exercise['order_index'],
                    'target_rep_range_min' => $exercise['target_rep_range_min'],
                    'target_rep_range_max' => $exercise['target_rep_range_max'],
                ];
            }

            if (!empty($block['children'])) {
                $this->flattenForHash($block['children'], $block['uuid'], $blockMap, $exerciseMap);
            }
        }
    }

    /**
     * Validate the structure of a resolved block tree (merge resolve / squash merge).
     * Checks required fields, order_index collisions, and depth limit.
     */
    private function validateResolvedBlockTree(array $blocks, int $depth = 1): void
    {
        if ($depth > self::MAX_BLOCK_DEPTH) {
            throw ValidationException::withMessages([
                'blocks' => ['Block nesting exceeds maximum depth of ' . self::MAX_BLOCK_DEPTH . '.'],
            ]);
        }

        $orderIndices = array_column($blocks, 'order_index');
        if (count($orderIndices) !== count(array_unique($orderIndices))) {
            throw ValidationException::withMessages([
                'blocks' => ['Duplicate order_index values found among sibling blocks.'],
            ]);
        }

        foreach ($blocks as $blockIndex => $block) {
            $this->validateBlockFields($block, $blockIndex);

            $childOrderIndices = [];
            $children = $block['children'] ?? [];
            $exercises = $block['exercises'] ?? [];

            foreach ($exercises as $exerciseIndex => $exercise) {
                $this->validateExerciseFields($exercise, $exerciseIndex);
                $childOrderIndices[] = $exercise['order_index'];
            }

            foreach ($children as $child) {
                $childOrderIndices[] = $child['order_index'] ?? -1;
            }

            if (count($childOrderIndices) !== count(array_unique($childOrderIndices))) {
                throw ValidationException::withMessages([
                    'blocks' => ['Duplicate order_index values found within a block.'],
                ]);
            }

            if (!empty($children)) {
                $this->validateResolvedBlockTree($children, $depth + 1);
            }
        }
    }

    /**
     * Handle a unique constraint violation on the commit hash.
     */
    private function handleDuplicateHash(int $workoutId, string $hash): never
    {
        $existing = WorkoutCommit::where('workout_id', $workoutId)
            ->where('hash', $hash)
            ->first();

        if ($existing) {
            $existing->load(self::commitEagerLoads());
            throw new DuplicateCommitException($existing);
        }

        throw new DuplicateCommitException(new WorkoutCommit());
    }

    /**
     * Auto-fork cross-owner exercise references (Phase H.3). Walks the
     * block tree payload, collects every `exercise_id`, builds a
     * fork map via `AutoForkService::buildExerciseForkMap`, and
     * returns a new payload with cross-owner IDs remapped to the
     * caller's implicit forks. Owned IDs pass through unchanged; the
     * map is identity for them. Cheap no-op when the payload only
     * references user-owned exercises (e.g. when called from
     * `ForkService::forkWorkout`, which already pre-remapped IDs).
     *
     * Runs inside the caller's open `DB::transaction` — any fresh
     * implicit forks land in the same atomic unit as the new commit.
     */
    private function autoForkExerciseRefs(array $blocks, int $userId): array
    {
        $exerciseIds = $this->collectExerciseIdsFromBlockPayload($blocks);
        if (empty($exerciseIds)) {
            return $blocks;
        }

        $map = [];
        $this->autoForkService->buildExerciseForkMap($exerciseIds, $userId, $map);

        return $this->remapExerciseIdsInBlockPayload($blocks, $map);
    }

    /**
     * Walk the block tree payload and collect all referenced
     * `exercise_id` values (deduped).
     *
     * @return array<int>
     */
    private function collectExerciseIdsFromBlockPayload(array $blocks): array
    {
        $ids = [];
        foreach ($blocks as $block) {
            foreach ($block['exercises'] ?? [] as $exercise) {
                if (isset($exercise['exercise_id']) && is_int($exercise['exercise_id'])) {
                    $ids[] = $exercise['exercise_id'];
                }
            }
            if (!empty($block['children'])) {
                $ids = array_merge($ids, $this->collectExerciseIdsFromBlockPayload($block['children']));
            }
        }

        return array_values(array_unique($ids));
    }

    /**
     * Walk the block tree payload and return a new array with every
     * `exercise_id` remapped via `$map`. IDs not present in the map
     * pass through unchanged.
     */
    private function remapExerciseIdsInBlockPayload(array $blocks, array $map): array
    {
        $result = [];
        foreach ($blocks as $block) {
            $exercises = [];
            foreach ($block['exercises'] ?? [] as $exercise) {
                $remapped = $exercise;
                if (isset($exercise['exercise_id']) && isset($map[$exercise['exercise_id']])) {
                    $remapped['exercise_id'] = $map[$exercise['exercise_id']];
                }
                $exercises[] = $remapped;
            }

            $children = [];
            if (!empty($block['children'])) {
                $children = $this->remapExerciseIdsInBlockPayload($block['children'], $map);
            }

            $result[] = array_merge($block, [
                'exercises' => $exercises,
                'children' => $children,
            ]);
        }

        return $result;
    }

    /**
     * Insert block and exercise snapshot rows recursively.
     */
    private function createSnapshotBlocks(WorkoutCommit $commit, array $resolvedBlocks, ?int $parentBlockId): void
    {
        foreach ($resolvedBlocks as $block) {
            $dbBlock = WorkoutBlock::create([
                'uuid' => $block['uuid'],
                'workout_commit_id' => $commit->id,
                'parent_block_id' => $parentBlockId,
                'order_index' => $block['order_index'],
                'block_type_id' => $block['block_type_id'],
                'sets' => $block['sets'],
                'rest_after_round_seconds' => $block['rest_after_round_seconds'],
            ]);

            // Insert exercises for this block.
            if (!empty($block['exercises'])) {
                $rows = array_map(fn (array $exercise) => [
                    'uuid' => $exercise['uuid'],
                    'workout_block_id' => $dbBlock->id,
                    'exercise_id' => $exercise['exercise_id'],
                    'order_index' => $exercise['order_index'],
                    'target_rep_range_min' => $exercise['target_rep_range_min'],
                    'target_rep_range_max' => $exercise['target_rep_range_max'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ], $block['exercises']);

                WorkoutBlockExercise::insert($rows);
            }

            // Recursively create child blocks.
            if (!empty($block['children'])) {
                $this->createSnapshotBlocks($commit, $block['children'], $dbBlock->id);
            }
        }
    }
}
