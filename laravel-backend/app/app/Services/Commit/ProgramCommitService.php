<?php

namespace App\Services\Commit;

use App\Exceptions\DuplicateCommitException;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\ProgramDayItem;
use App\Models\WorkoutCommit;
use App\Services\AutoForkService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class ProgramCommitService
{
    public const COMMIT_EAGER_LOADS = [
        'days.items.workoutCommit.workout.creator',
        'days.items.workoutCommit.creator',
        'creator',
    ];

    public function __construct(
        private CommitHashService $hashService,
        private AutoForkService $autoForkService,
    ) {}

    /**
     * Create a new commit on a program.
     */
    public function createCommit(
        Program $program,
        int $userId,
        string $name,
        string $message,
        ?int $parentCommitId,
        array $days,
    ): ProgramCommit {
        $computedHash = null;

        try {
            return DB::transaction(function () use ($program, $userId, $name, $message, $parentCommitId, $days, &$computedHash) {
                $parentCommit = null;

                if ($parentCommitId !== null) {
                    $parentCommit = ProgramCommit::where('program_id', $program->id)
                        ->where('id', $parentCommitId)
                        ->first();

                    if (!$parentCommit) {
                        throw ValidationException::withMessages([
                            'parent_commit_id' => ['The specified parent commit does not belong to this program.'],
                        ]);
                    }
                }

                // Auto-fork cross-owner workout refs (Phase H.3.3) —
                // remap `workout_commit_id` in the days payload to the
                // caller's fork's tip commit before UUID validation.
                // Each cross-owner workout recursively auto-forks its
                // referenced exercises via `ForkService::forkWorkout`.
                $days = $this->autoForkWorkoutRefs($days, $userId);

                // Collect valid UUIDs from parent commit's snapshot.
                $parentUuids = $this->collectParentUuids($parentCommit);

                // Resolve UUIDs and validate the day tree.
                $resolvedDays = $this->resolveDayTree($days, $parentCommit, $parentUuids);

                // Build canonical content for hashing.
                $canonicalContent = $this->buildCanonicalContent($resolvedDays);

                $computedHash = $this->hashService->compute(
                    'pr',
                    $program->id,
                    $parentCommit?->hash,
                    null,
                    $canonicalContent,
                );

                $commit = ProgramCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'program_id' => $program->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommitId,
                    'merge_parent_commit_id' => null,
                ]);

                // Create snapshot rows.
                $this->createSnapshotDays($commit, $resolvedDays);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505' && $computedHash !== null) {
                return $this->handleDuplicateHash($program->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a merge commit (used by the merge service).
     */
    public function createMergeCommit(
        Program $program,
        int $userId,
        string $name,
        string $message,
        ProgramCommit $targetCommit,
        ProgramCommit $sourceCommit,
        array $resolvedDays,
    ): ProgramCommit {
        // Auto-fork cross-owner workout refs the user may have picked
        // in the merge-conflict resolver (Phase H.3.6).
        $resolvedDays = $this->autoForkWorkoutRefs($resolvedDays, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedDays);

        $computedHash = $this->hashService->compute(
            'pr',
            $program->id,
            $targetCommit->hash,
            $sourceCommit->hash,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($program, $userId, $name, $message, $targetCommit, $sourceCommit, $resolvedDays, $computedHash) {
                $commit = ProgramCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'program_id' => $program->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $targetCommit->id,
                    'merge_parent_commit_id' => $sourceCommit->id,
                ]);

                $this->createSnapshotDays($commit, $resolvedDays);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($program->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Create a squash merge commit (normal commit with one parent, pre-resolved content).
     */
    public function createSquashMergeCommit(
        Program $program,
        int $userId,
        string $name,
        string $message,
        ProgramCommit $parentCommit,
        array $resolvedDays,
    ): ProgramCommit {
        // Squash-merge resolution goes through the same path as merge
        // resolution — auto-fork any cross-owner workout refs.
        $resolvedDays = $this->autoForkWorkoutRefs($resolvedDays, $userId);

        $canonicalContent = $this->buildCanonicalContent($resolvedDays);

        $computedHash = $this->hashService->compute(
            'pr',
            $program->id,
            $parentCommit->hash,
            null,
            $canonicalContent,
        );

        try {
            return DB::transaction(function () use ($program, $userId, $name, $message, $parentCommit, $resolvedDays, $computedHash) {
                $commit = ProgramCommit::create([
                    'name' => $name,
                    'message' => $message,
                    'created_by' => $userId,
                    'program_id' => $program->id,
                    'hash' => $computedHash,
                    'parent_commit_id' => $parentCommit->id,
                    'merge_parent_commit_id' => null,
                ]);

                $this->createSnapshotDays($commit, $resolvedDays);

                $commit->load(self::COMMIT_EAGER_LOADS);

                return $commit;
            });
        } catch (QueryException $e) {
            if ($e->getCode() === '23505') {
                return $this->handleDuplicateHash($program->id, $computedHash);
            }

            throw $e;
        }
    }

    /**
     * Collect all day and item UUIDs from a parent commit's snapshot.
     *
     * @return array{days: array<string,true>, items: array<string,true>}
     */
    private function collectParentUuids(?ProgramCommit $parentCommit): array
    {
        $result = ['days' => [], 'items' => []];

        if (!$parentCommit) {
            return $result;
        }

        $days = ProgramDay::where('program_commit_id', $parentCommit->id)->get();
        foreach ($days as $day) {
            $result['days'][$day->uuid] = true;
        }

        $dayIds = $days->pluck('id')->all();
        if ($dayIds) {
            $items = ProgramDayItem::whereIn('program_day_id', $dayIds)->get();
            foreach ($items as $item) {
                $result['items'][$item->uuid] = true;
            }
        }

        return $result;
    }

    /**
     * Resolve UUIDs and validate the day tree.
     * Validates: required fields, no duplicate UUIDs, UUIDs exist in parent commit,
     * no duplicate day_index values, workout_commit_id references exist.
     *
     * @return array Resolved day tree with all UUIDs assigned
     */
    private function resolveDayTree(array $days, ?ProgramCommit $parentCommit, array $parentUuids): array
    {
        $usedUuids = ['days' => [], 'items' => []];

        // Validate no duplicate day_index values among sibling days.
        $dayIndices = array_column($days, 'day_index');
        if (count($dayIndices) !== count(array_unique($dayIndices))) {
            throw ValidationException::withMessages([
                'days' => ['Duplicate day_index values found among days.'],
            ]);
        }

        $resolved = [];

        foreach ($days as $dayIndex => $day) {
            $this->validateDayFields($day, $dayIndex);

            $dayUuid = $day['uuid'] ?? null;

            if ($dayUuid !== null) {
                $this->validateUuid($dayUuid, 'day', $parentCommit, $parentUuids['days'], $usedUuids['days']);
                $usedUuids['days'][$dayUuid] = true;
            } else {
                $dayUuid = (string) Str::uuid();
            }

            $items = $day['items'] ?? [];
            $resolvedItems = [];

            foreach ($items as $itemIndex => $item) {
                $this->validateItemFields($item, $itemIndex);

                $itemUuid = $item['uuid'] ?? null;

                if ($itemUuid !== null) {
                    $this->validateUuid($itemUuid, 'item', $parentCommit, $parentUuids['items'], $usedUuids['items']);
                    $usedUuids['items'][$itemUuid] = true;
                } else {
                    $itemUuid = (string) Str::uuid();
                }

                // Validate workout_commit_id exists.
                if (!WorkoutCommit::where('id', $item['workout_commit_id'])->exists()) {
                    throw ValidationException::withMessages([
                        'days' => ["Item at day index {$dayIndex}, item index {$itemIndex} references a non-existent workout commit."],
                    ]);
                }

                $resolvedItems[] = [
                    'uuid' => $itemUuid,
                    'workout_commit_id' => $item['workout_commit_id'],
                    'workout_modifier_json' => $item['workout_modifier_json'] ?? null,
                ];
            }

            $resolved[] = [
                'uuid' => $dayUuid,
                'day_index' => $day['day_index'],
                'is_rest_day' => $day['is_rest_day'],
                'items' => $resolvedItems,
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
        ?ProgramCommit $parentCommit,
        array $parentTypeUuids,
        array $usedTypeUuids,
    ): void {
        if (!$parentCommit) {
            throw ValidationException::withMessages([
                'days' => ["UUID \"{$uuid}\" was provided but this is a root commit with no parent."],
            ]);
        }

        if (!isset($parentTypeUuids[$uuid])) {
            throw ValidationException::withMessages([
                'days' => ["UUID \"{$uuid}\" does not exist in the parent commit's {$type} snapshot."],
            ]);
        }

        if (isset($usedTypeUuids[$uuid])) {
            throw ValidationException::withMessages([
                'days' => ["Duplicate UUID \"{$uuid}\" in {$type} list."],
            ]);
        }
    }

    /**
     * Validate required fields on a day.
     */
    private function validateDayFields(array $day, int $index): void
    {
        $errors = [];

        if (!isset($day['day_index']) || !is_int($day['day_index'])) {
            $errors[] = "Day at index {$index} is missing a valid day_index.";
        }

        if (!isset($day['is_rest_day']) || !is_bool($day['is_rest_day'])) {
            $errors[] = "Day at index {$index} is missing a valid is_rest_day.";
        }

        if ($errors) {
            throw ValidationException::withMessages(['days' => $errors]);
        }
    }

    /**
     * Validate required fields on an item within a day.
     */
    private function validateItemFields(array $item, int $index): void
    {
        $errors = [];

        if (!isset($item['workout_commit_id']) || !is_int($item['workout_commit_id'])) {
            $errors[] = "Item at index {$index} is missing a valid workout_commit_id.";
        }

        if ($errors) {
            throw ValidationException::withMessages(['days' => $errors]);
        }
    }

    /**
     * Build the canonical content for hash computation.
     * Flattens the day tree into sorted maps keyed by UUID.
     */
    private function buildCanonicalContent(array $resolvedDays): array
    {
        $dayMap = [];
        $itemMap = [];

        foreach ($resolvedDays as $day) {
            $dayMap[$day['uuid']] = [
                'day_index' => $day['day_index'],
                'is_rest_day' => $day['is_rest_day'],
            ];

            foreach ($day['items'] as $item) {
                $itemMap[$item['uuid']] = [
                    'parent_day_uuid' => $day['uuid'],
                    'workout_commit_id' => $item['workout_commit_id'],
                    'workout_modifier_json' => $item['workout_modifier_json'],
                ];
            }
        }

        ksort($dayMap);
        ksort($itemMap);

        return ['days' => $dayMap, 'items' => $itemMap];
    }

    /**
     * Handle a unique constraint violation on the commit hash.
     */
    private function handleDuplicateHash(int $programId, string $hash): never
    {
        $existing = ProgramCommit::where('program_id', $programId)
            ->where('hash', $hash)
            ->first();

        if ($existing) {
            $existing->load(self::COMMIT_EAGER_LOADS);
            throw new DuplicateCommitException($existing);
        }

        throw new DuplicateCommitException(new ProgramCommit());
    }

    /**
     * Auto-fork cross-owner workout references (Phase H.3.3). Walks
     * the days payload, resolves each item's `workout_commit_id` to
     * its parent `Workout`, and — for every cross-owner workout —
     * calls `AutoForkService::findOrCreateImplicitForkedWorkout` to
     * get (or create) the caller's fork. The item's `workout_commit_id`
     * is then remapped to the fork's tip commit id. Each fresh
     * workout fork recursively auto-forks its referenced exercises via
     * `ForkService::forkWorkout` (which shares the `$exerciseForkMap`
     * across workouts in this call for cross-item dedupe).
     *
     * Owned workouts pass through unchanged. No-op when the payload
     * references only caller-owned workouts.
     *
     * Runs inside the caller's open `DB::transaction` — fresh implicit
     * forks land in the same atomic unit as the new commit.
     */
    private function autoForkWorkoutRefs(array $days, int $userId): array
    {
        $workoutCommitIds = $this->collectWorkoutCommitIdsFromDaysPayload($days);
        if (empty($workoutCommitIds)) {
            return $days;
        }

        // Bulk-load commits with their parent workout. Keeps N+1 contained
        // to one query even for large programs.
        $commits = WorkoutCommit::with('workout')
            ->whereIn('id', $workoutCommitIds)
            ->get()
            ->keyBy('id');

        $commitMap = [];
        $exerciseForkMap = [];

        foreach ($workoutCommitIds as $commitId) {
            $commit = $commits->get($commitId);
            if (!$commit || !$commit->workout) {
                // Leave missing ids alone — `resolveDayTree` will emit
                // the existing "references a non-existent workout commit"
                // validation error downstream.
                continue;
            }

            if ($commit->workout->isOwner($userId)) {
                $commitMap[$commitId] = $commitId;
                continue;
            }

            // Cross-owner workout — find (or create) the caller's fork
            // and remap to the fork's tip commit.
            $fork = $this->autoForkService->findOrCreateImplicitForkedWorkout(
                $commit->workout,
                $userId,
                $exerciseForkMap,
            );

            $tip = $fork->tipCommits()->latest()->first();
            if (!$tip) {
                // Forks always land with a root commit — defensive
                // fallback to surface a validation error rather than
                // persist a broken reference.
                throw ValidationException::withMessages([
                    'days' => ['Auto-forked workout has no tip commit. This should not happen — please retry.'],
                ]);
            }

            $commitMap[$commitId] = $tip->id;
        }

        return $this->remapWorkoutCommitIdsInDaysPayload($days, $commitMap);
    }

    /**
     * Collect all `workout_commit_id` values referenced in the days
     * payload (deduped).
     *
     * @return array<int>
     */
    private function collectWorkoutCommitIdsFromDaysPayload(array $days): array
    {
        $ids = [];
        foreach ($days as $day) {
            foreach ($day['items'] ?? [] as $item) {
                if (isset($item['workout_commit_id']) && is_int($item['workout_commit_id'])) {
                    $ids[] = $item['workout_commit_id'];
                }
            }
        }

        return array_values(array_unique($ids));
    }

    /**
     * Walk the days payload and remap every item's `workout_commit_id`
     * via `$map`. IDs not present in the map pass through unchanged.
     */
    private function remapWorkoutCommitIdsInDaysPayload(array $days, array $map): array
    {
        $result = [];
        foreach ($days as $day) {
            $items = [];
            foreach ($day['items'] ?? [] as $item) {
                $remapped = $item;
                if (isset($item['workout_commit_id']) && isset($map[$item['workout_commit_id']])) {
                    $remapped['workout_commit_id'] = $map[$item['workout_commit_id']];
                }
                $items[] = $remapped;
            }
            $result[] = array_merge($day, ['items' => $items]);
        }

        return $result;
    }

    /**
     * Insert day and item snapshot rows.
     */
    private function createSnapshotDays(ProgramCommit $commit, array $resolvedDays): void
    {
        foreach ($resolvedDays as $day) {
            $dbDay = ProgramDay::create([
                'uuid' => $day['uuid'],
                'program_commit_id' => $commit->id,
                'day_index' => $day['day_index'],
                'is_rest_day' => $day['is_rest_day'],
            ]);

            if (!empty($day['items'])) {
                $rows = array_map(fn (array $item) => [
                    'uuid' => $item['uuid'],
                    'program_day_id' => $dbDay->id,
                    'workout_commit_id' => $item['workout_commit_id'],
                    'workout_modifier_json' => $item['workout_modifier_json'] !== null
                        ? json_encode($item['workout_modifier_json'])
                        : null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ], $day['items']);

                ProgramDayItem::insert($rows);
            }
        }
    }
}
