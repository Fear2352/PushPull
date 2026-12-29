<?php

namespace App\Services\Commit;

use App\Exceptions\DuplicateCommitException;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\ExerciseBundleExercise;
use App\Services\AutoForkService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ExerciseBundleCommitService
{
    public const COMMIT_EAGER_LOADS = [
        'exercises.exercise.creator',
        'exercises.exercise.visibilityType',
        'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
        'exercises.exercise.exerciseMuscles.category',
        'creator',
    ];

    public function __construct(
        private CommitHashService $hashService,
        private AutoForkService $autoForkService,
    ) {}

    /**
     * Create a new commit on an exercise bundle.
     *
     * @param ExerciseBundle $bundle The parent bundle
     * @param int $userId The user creating the commit
     * @param string $name Commit name
     * @param string $message Commit message
     * @param int|null $parentCommitId Parent commit ID (null for root commit)
     * @param array $exercises Array of [{uuid: string|null, exercise_id: int}, ...]
     *                         uuid = existing UUID from parent commit (validated), null = new item
     * @return ExerciseBundleCommit
     */
    public function createCommit(
        ExerciseBundle $bundle,
        int $userId,
        string $name,
        string $message,
        ?int $parentCommitId,
        array $exercises,
    ): ExerciseBundleCommit {
        $computedHash = null;

        try {
            return DB::transaction(function () use ($bundle, $userId, $name, $message, $parentCommitId, $exercises, &$computedHash) {
                $parentCommit = null;

                if ($parentCommitId !== null) {
                    $parentCommit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)
                        ->where('id', $parentCommitId)
                        ->first();

                    if (!$parentCommit) {
                        throw ValidationException::withMessages([
                            'parent_commit_id' => ['The specified parent commit does not belong to this bundle.'],
                        ]);
                    }
                }

                // Auto-fork cross-owner exercise refs (Phase H.3) —
                // remap exercise_id before UUID validation so the
                // canonical content + snapshot rows reference the
                // caller's forks.
                $exercises = $this->autoForkExerciseRefs($exercises, $userId);

                // Validate and resolve UUIDs.
                $resolvedExercises = $this->resolveExerciseUuids($exercises, $parentCommit);

                // Build canonical content for hashing.
                $canonicalContent = $this->buildCanonicalContent($resolvedExercises);

                $computedHash = $this->hashService->compute(
                    'eb',
                    $bundle->id,
                    $parentCommit?->hash,
                    null,
                    $canonicalContent,
                );

                $commit = ExerciseBundleCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'exercise_bundle_id' => $bundle->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommitId,
                    'merge_parent_commit_id' => null,
                ]);

                // Create snapshot rows.
                $this->createSnapshotExercises($commit, $resolvedExercises);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505' && $computedHash !== null) {
                return $this->handleDuplicateHash($bundle->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a merge commit (used by the merge service).
     *
     * @param ExerciseBundle $bundle
     * @param int $userId
     * @param string $name
     * @param string $message
     * @param ExerciseBundleCommit $targetCommit
     * @param ExerciseBundleCommit $sourceCommit
     * @param array $resolvedExercises Array of [{uuid: string, exercise_id: int}, ...]
     * @return ExerciseBundleCommit
     */
    public function createMergeCommit(
        ExerciseBundle $bundle,
        int $userId,
        string $name,
        string $message,
        ExerciseBundleCommit $targetCommit,
        ExerciseBundleCommit $sourceCommit,
        array $resolvedExercises,
    ): ExerciseBundleCommit {
        // Auto-fork cross-owner exercise refs that the user may have
        // picked in the merge-conflict resolver (Phase H.3.6).
        $resolvedExercises = $this->autoForkExerciseRefs($resolvedExercises, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedExercises);

        $computedHash = $this->hashService->compute(
            'eb',
            $bundle->id,
            $targetCommit->hash,
            $sourceCommit->hash,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($bundle, $userId, $name, $message, $targetCommit, $sourceCommit, $resolvedExercises, $computedHash) {
                $commit = ExerciseBundleCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'exercise_bundle_id' => $bundle->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $targetCommit->id,
                    'merge_parent_commit_id' => $sourceCommit->id,
                ]);

                $this->createSnapshotExercises($commit, $resolvedExercises);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($bundle->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a squash merge commit (normal commit with one parent, pre-resolved exercises).
     * Used when merging with squash=true — creates a regular commit, not a merge commit.
     *
     * @param array $resolvedExercises Array of [{uuid: string, exercise_id: int}, ...]
     */
    public function createSquashMergeCommit(
        ExerciseBundle $bundle,
        int $userId,
        string $name,
        string $message,
        ExerciseBundleCommit $parentCommit,
        array $resolvedExercises,
    ): ExerciseBundleCommit {
        // Squash-merge resolution goes through the same path as merge
        // resolution — auto-fork any cross-owner exercise refs.
        $resolvedExercises = $this->autoForkExerciseRefs($resolvedExercises, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedExercises);

        $computedHash = $this->hashService->compute(
            'eb',
            $bundle->id,
            $parentCommit->hash,
            null,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($bundle, $userId, $name, $message, $parentCommit, $resolvedExercises, $computedHash) {
                $commit = ExerciseBundleCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'exercise_bundle_id' => $bundle->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommit->id,
                    'merge_parent_commit_id' => null,
                ]);

                $this->createSnapshotExercises($commit, $resolvedExercises);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($bundle->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Validate client-supplied UUIDs against the parent commit and assign new UUIDs to new items.
     *
     * @param array $exercises [{uuid: string|null, exercise_id: int}, ...]
     * @param ExerciseBundleCommit|null $parentCommit
     * @return array [{uuid: string, exercise_id: int}, ...]
     */
    private function resolveExerciseUuids(array $exercises, ?ExerciseBundleCommit $parentCommit): array
    {
        // Build a set of valid UUIDs from the parent commit's snapshot.
        $parentUuids = [];
        if ($parentCommit) {
            $parentUuids = $parentCommit->exercises()
                ->pluck('uuid')
                ->flip()
                ->all();
        }

        $usedUuids = [];
        $resolved = [];

        foreach ($exercises as $exercise) {
            $uuid = $exercise['uuid'] ?? null;

            if ($uuid !== null) {
                // Client claims this item existed in the parent. Validate.
                if (!$parentCommit) {
                    throw ValidationException::withMessages([
                        'exercises' => ["UUID \"{$uuid}\" was provided but this is a root commit with no parent."],
                    ]);
                }

                if (!isset($parentUuids[$uuid])) {
                    throw ValidationException::withMessages([
                        'exercises' => ["UUID \"{$uuid}\" does not exist in the parent commit's snapshot."],
                    ]);
                }

                if (isset($usedUuids[$uuid])) {
                    throw ValidationException::withMessages([
                        'exercises' => ["Duplicate UUID \"{$uuid}\" in exercise list."],
                    ]);
                }

                $usedUuids[$uuid] = true;
            } else {
                // New item — generate a UUID.
                $uuid = (string) Str::uuid();
            }

            $resolved[] = [
                'uuid' => $uuid,
                'exercise_id' => $exercise['exercise_id'],
            ];
        }

        return $resolved;
    }

    /**
     * Build the canonical content array for hash computation.
     * For bundles: sorted list of exercise_id values keyed by UUID.
     */
    private function buildCanonicalContent(array $resolvedExercises): array
    {
        $content = [];
        foreach ($resolvedExercises as $exercise) {
            $content[$exercise['uuid']] = $exercise['exercise_id'];
        }

        ksort($content);

        return $content;
    }

    /**
     * Auto-fork cross-owner exercise references (Phase H.3). Collects
     * `exercise_id` from the flat payload, builds a fork map via
     * `AutoForkService::buildExerciseForkMap`, and remaps cross-owner
     * IDs to the caller's implicit forks. Owned IDs pass through
     * unchanged. Cheap no-op when the payload references only
     * caller-owned exercises.
     *
     * Runs inside the caller's open `DB::transaction` — fresh implicit
     * forks land in the same atomic unit as the new commit.
     */
    private function autoForkExerciseRefs(array $exercises, int $userId): array
    {
        $exerciseIds = [];
        foreach ($exercises as $exercise) {
            if (isset($exercise['exercise_id']) && is_int($exercise['exercise_id'])) {
                $exerciseIds[] = $exercise['exercise_id'];
            }
        }

        if (empty($exerciseIds)) {
            return $exercises;
        }

        $map = [];
        $this->autoForkService->buildExerciseForkMap(array_values(array_unique($exerciseIds)), $userId, $map);

        return array_map(function (array $exercise) use ($map) {
            if (isset($exercise['exercise_id']) && isset($map[$exercise['exercise_id']])) {
                $exercise['exercise_id'] = $map[$exercise['exercise_id']];
            }
            return $exercise;
        }, $exercises);
    }

    /**
     * Insert exercise snapshot rows for a commit.
     */
    private function createSnapshotExercises(ExerciseBundleCommit $commit, array $resolvedExercises): void
    {
        if (empty($resolvedExercises)) {
            return;
        }

        $rows = array_map(fn (array $exercise) => [
            'uuid' => $exercise['uuid'],
            'exercise_bundle_commit_id' => $commit->id,
            'exercise_id' => $exercise['exercise_id'],
            'created_at' => now(),
            'updated_at' => now(),
        ], $resolvedExercises);

        ExerciseBundleExercise::insert($rows);
    }

    /**
     * Handle a unique constraint violation on the commit hash.
     * Looks up the existing commit by hash and throws DuplicateCommitException.
     */
    private function handleDuplicateHash(int $bundleId, string $hash): never
    {
        $existing = ExerciseBundleCommit::where('exercise_bundle_id', $bundleId)
            ->where('hash', $hash)
            ->first();

        if ($existing) {
            $existing->load(self::COMMIT_EAGER_LOADS);
            throw new DuplicateCommitException($existing);
        }

        throw new DuplicateCommitException(new ExerciseBundleCommit());
    }
}
