<?php

namespace App\Services;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleExercise;
use App\Models\ExerciseMuscle;
use App\Models\Program;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutBlockExercise;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\Commit\ProgramCommitService;
use App\Services\Commit\WorkoutCommitService;
use App\Services\Slug\Slugger;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

class ForkService
{
    public function __construct(
        private readonly ExerciseBundleCommitService $commitService,
        private readonly WorkoutCommitService $workoutCommitService,
        private readonly ProgramCommitService $programCommitService,
        private readonly AutoForkService $autoForkService,
    ) {}

    /**
     * Find-or-create the caller's fork of a cross-owner asset. Thin
     * wrapper that delegates to `AutoForkService::findOrCreateImplicitFork`
     * — see that class's docblock for the ratified dedupe contract.
     *
     * ForkService keeps this as a public entry point because the
     * Phase H.2 test suite and any future callers call
     * `ForkService::findOrCreateImplicitFork` directly; the delegation
     * is purely to break the construction-time cycle between ForkService
     * (depends on the three commit services) and the commit services
     * (which now depend on AutoForkService for H.3 auto-fork).
     *
     * @template T of Model
     * @param T $source
     * @return T
     */
    public function findOrCreateImplicitFork(Model $source, int $userId): Model
    {
        return $this->autoForkService->findOrCreateImplicitFork($source, $userId);
    }

    /**
     * Fork an exercise. Creates an independent copy owned by the forking user.
     *
     * @param bool $explicit true = user clicked Fork (is_library = true), false = system auto-fork (is_library = false)
     */
    /**
     * @param string|null $name Optional name override for the fork. When
     *                          supplied, the fork uses this name instead
     *                          of the origin's name — used by the repo
     *                          slug rework's fork collision handling so
     *                          the forker can rename during fork to
     *                          avoid a slug collision with their own
     *                          existing repos.
     * @param string|null $slug Optional pre-resolved slug. When supplied,
     *                          bypasses the HasSlug `creating` hook's
     *                          auto-derivation. Used by AutoForkService
     *                          to silently suffix on implicit forks (see
     *                          fork_rework.md Phase F / MT-176).
     */
    public function forkExercise(
        Exercise $source,
        int $userId,
        bool $explicit = true,
        ?string $name = null,
        ?string $slug = null,
    ): Exercise {
        $this->assertSlugIsValidIfProvided($slug);

        return DB::transaction(function () use ($source, $userId, $explicit, $name, $slug) {
            $privateVisibility = VisibilityType::where('name', 'private')->firstOrFail();

            $fork = Exercise::create([
                'name' => $name ?? $source->name,
                'slug' => $slug,
                'description' => $source->description,
                'created_by' => $userId,
                'visibility_type_id' => $privateVisibility->id,
                'is_forked' => true,
                'forked_origin_id' => $source->id,
                'is_library' => $explicit,
            ]);

            // Copy muscle targets.
            $muscleMappings = $source->exerciseMuscles->map(fn (ExerciseMuscle $em) => [
                'exercise_id' => $fork->id,
                'muscle_id' => $em->muscle_id,
                'category_id' => $em->category_id,
                'created_at' => now(),
                'updated_at' => now(),
            ])->all();

            if ($muscleMappings) {
                ExerciseMuscle::insert($muscleMappings);
            }

            $fork->load(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);

            return $fork;
        });
    }

    /**
     * Fork an exercise bundle. Creates an independent copy with:
     * - New bundle owned by forking user
     * - Root commit copying the source's latest tip commit with NEW UUIDs
     * - Private visibility
     *
     * @param bool $explicit true = user clicked Fork (is_library = true), false = system auto-fork (is_library = false)
     */
    public function forkExerciseBundle(
        ExerciseBundle $source,
        int $userId,
        bool $explicit = true,
        ?string $name = null,
        ?string $slug = null,
    ): ExerciseBundle {
        $this->assertSlugIsValidIfProvided($slug);

        return DB::transaction(function () use ($source, $userId, $explicit, $name, $slug) {
            $privateVisibility = VisibilityType::where('name', 'private')->firstOrFail();

            $fork = ExerciseBundle::create([
                'name' => $name ?? $source->name,
                'slug' => $slug,
                'description' => $source->description,
                'created_by' => $userId,
                'visibility_type_id' => $privateVisibility->id,
                'is_forked' => true,
                'forked_origin_id' => $source->id,
                'is_library' => $explicit,
            ]);

            // Get the source's latest tip commit with exercises.
            $sourceTip = $source->tipCommits()
                ->with('exercises')
                ->latest()
                ->first();

            if ($sourceTip) {
                // Fork exercises not owned by the user (recursive deep copy).
                $exerciseIds = $sourceTip->exercises->pluck('exercise_id')->unique()->values()->all();
                $exerciseForkMap = [];
                $this->autoForkService->buildExerciseForkMap($exerciseIds, $userId, $exerciseForkMap);

                // Build exercises array with NEW UUIDs and remapped exercise IDs.
                $exercises = $sourceTip->exercises->map(fn (ExerciseBundleExercise $e) => [
                    'uuid' => null,
                    'exercise_id' => $exerciseForkMap[$e->exercise_id] ?? $e->exercise_id,
                ])->all();

                $commit = $this->commitService->createCommit(
                    $fork,
                    $userId,
                    'Initial commit',
                    'Forked from ' . $source->name,
                    null, // Root commit — no parent
                    $exercises,
                );

                $fork->setRelation('latestTipCommit', $commit);
            }

            $fork->load(['creator', 'visibilityType']);
            $fork->loadCount('stars');

            return $fork;
        });
    }

    /**
     * Fork a workout. Creates an independent copy with:
     * - New workout owned by forking user
     * - Root commit copying the source's latest tip commit with NEW UUIDs on all blocks and exercises
     * - Private visibility
     *
     * @param bool $explicit true = user clicked Fork (is_library = true), false = system auto-fork (is_library = false)
     */
    public function forkWorkout(
        Workout $source,
        int $userId,
        bool $explicit = true,
        array &$exerciseForkMap = [],
        ?string $name = null,
        ?string $slug = null,
    ): Workout {
        $this->assertSlugIsValidIfProvided($slug);

        return DB::transaction(function () use ($source, $userId, $explicit, &$exerciseForkMap, $name, $slug) {
            $privateVisibility = VisibilityType::where('name', 'private')->firstOrFail();

            $fork = Workout::create([
                'name' => $name ?? $source->name,
                'slug' => $slug,
                'description' => $source->description,
                'created_by' => $userId,
                'visibility_type_id' => $privateVisibility->id,
                'is_forked' => true,
                'forked_origin_id' => $source->id,
                'is_library' => $explicit,
            ]);

            // Get the source's latest tip commit with full block tree.
            $sourceTip = $source->tipCommits()
                ->with(WorkoutCommitService::blockTreeSimpleEagerLoads())
                ->latest()
                ->first();

            if ($sourceTip) {
                // Collect exercise IDs from the full block tree and fork those not owned by the user.
                $rootBlocks = $sourceTip->blocks->whereNull('parent_block_id');
                $exerciseIds = $this->collectExerciseIdsFromBlocks($rootBlocks);
                $this->autoForkService->buildExerciseForkMap(array_values($exerciseIds), $userId, $exerciseForkMap);

                // Deep copy the block tree with NEW UUIDs and remapped exercise IDs.
                $blocks = $this->copyBlockTree($rootBlocks, $exerciseForkMap);

                $commit = $this->workoutCommitService->createCommit(
                    $fork,
                    $userId,
                    'Initial commit',
                    'Forked from ' . $source->name,
                    null,
                    $blocks,
                );

                $fork->setRelation('latestTipCommit', $commit);
            }

            $fork->load(['creator', 'visibilityType']);
            $fork->loadCount('stars');

            return $fork;
        });
    }

    /**
     * Fork a program. Creates an independent copy with:
     * - New program owned by forking user
     * - Root commit copying the source's latest tip commit with NEW UUIDs on all days and items
     * - Private visibility
     * - Implicit fork of referenced workouts the user doesn't own
     *
     * @param bool $explicit true = user clicked Fork (is_library = true), false = system auto-fork (is_library = false)
     */
    public function forkProgram(
        Program $source,
        int $userId,
        bool $explicit = true,
        ?string $name = null,
        ?string $slug = null,
    ): Program {
        $this->assertSlugIsValidIfProvided($slug);

        return DB::transaction(function () use ($source, $userId, $explicit, $name, $slug) {
            $privateVisibility = VisibilityType::where('name', 'private')->firstOrFail();

            $fork = Program::create([
                'name' => $name ?? $source->name,
                'slug' => $slug,
                'description' => $source->description,
                'created_by' => $userId,
                'visibility_type_id' => $privateVisibility->id,
                'is_forked' => true,
                'forked_origin_id' => $source->id,
                'is_library' => $explicit,
            ]);

            // Get the source's latest tip commit with full day/item tree.
            $sourceTip = $source->tipCommits()
                ->with(['days.items'])
                ->latest()
                ->first();

            if ($sourceTip) {
                // Exercise fork map accumulates across all implicit workout forks
                // in this program — ensures cross-workout deduplication.
                $exerciseForkMap = [];

                // Deep copy the day tree with NEW UUIDs.
                // Implicit fork workouts (and their exercises) the user doesn't own.
                $days = $this->copyDayTree($sourceTip->days, $userId, $exerciseForkMap);

                $commit = $this->programCommitService->createCommit(
                    $fork,
                    $userId,
                    'Initial commit',
                    'Forked from ' . $source->name,
                    null,
                    $days,
                );

                $fork->setRelation('latestTipCommit', $commit);
            }

            $fork->load(['creator', 'visibilityType']);
            $fork->loadCount('stars');

            return $fork;
        });
    }

    /**
     * Copy a program's day tree with null UUIDs (so the commit service generates new ones).
     * For each day item, if the user doesn't own the referenced workout, implicit-fork it
     * (including recursive exercise forking). The exercise fork map is shared across all
     * implicit workout forks for cross-workout deduplication.
     *
     * @param  array<int, int>  &$exerciseForkMap  Shared map of old_exercise_id → new_exercise_id
     */
    private function copyDayTree($dayCollection, int $userId, array &$exerciseForkMap): array
    {
        $result = [];
        // Cache forked workout commit IDs to avoid forking the same workout multiple times.
        $workoutCommitMap = [];

        foreach ($dayCollection as $day) {
            $items = [];
            foreach ($day->items as $item) {
                $workoutCommitId = $item->workout_commit_id;

                // Check if we need to implicit-fork this workout.
                if (!isset($workoutCommitMap[$workoutCommitId])) {
                    $workoutCommit = $item->workoutCommit()->with('workout')->first();
                    if ($workoutCommit && !$workoutCommit->workout->isOwner($userId)) {
                        // Implicit fork — user doesn't own this workout.
                        // Dedupe against an existing hidden fork of the
                        // same source workout for this user (Phase H.2).
                        // When creating a fresh fork, pass the shared
                        // exercise fork map for cross-workout dedup of
                        // exercise implicit forks.
                        $forkedWorkout = $this->autoForkService->findOrCreateImplicitForkedWorkout(
                            $workoutCommit->workout,
                            $userId,
                            $exerciseForkMap,
                        );
                        // Get the fork's initial commit (the latest tip).
                        $forkedTip = $forkedWorkout->tipCommits()->latest()->first();
                        $workoutCommitMap[$workoutCommitId] = $forkedTip->id;
                    } else {
                        // User owns the workout — keep the same commit reference.
                        $workoutCommitMap[$workoutCommitId] = $workoutCommitId;
                    }
                }

                $items[] = [
                    'uuid' => null,
                    'workout_commit_id' => $workoutCommitMap[$workoutCommitId],
                    'workout_modifier_json' => $item->workout_modifier_json,
                ];
            }

            $result[] = [
                'uuid' => null,
                'day_index' => $day->day_index,
                'is_rest_day' => $day->is_rest_day,
                'items' => $items,
            ];
        }

        return $result;
    }

    /**
     * Pre-validate a caller-supplied slug. Explicit forks coming from
     * a FormRequest already validate at the request layer; the
     * AutoForkService implicit path resolves slugs against the live
     * `(created_by, slug)` index. Either way, a slug that fails
     * `Slugger::isValid` or `Slugger::isReserved` indicates programmer
     * error, not user input — fail loudly via InvalidArgumentException.
     */
    private function assertSlugIsValidIfProvided(?string $slug): void
    {
        if ($slug === null) {
            return;
        }
        $slugger = app(Slugger::class);
        if (!$slugger->isValid($slug) || $slugger->isReserved($slug)) {
            throw new \InvalidArgumentException(
                "ForkService received an invalid or reserved slug '{$slug}'."
                . ' Slug pre-resolution must run upstream before reaching the fork service.',
            );
        }
    }

    /**
     * Recursively collect all exercise_ids from a block tree.
     *
     * @param  iterable  $blocks  Collection of WorkoutBlock models with exercises and childBlocks loaded
     * @return array<int>  Unique exercise IDs
     */
    private function collectExerciseIdsFromBlocks($blocks): array
    {
        $ids = [];

        foreach ($blocks as $block) {
            foreach ($block->exercises as $exercise) {
                $ids[] = $exercise->exercise_id;
            }
            if ($block->relationLoaded('childBlocks')) {
                $ids = array_merge($ids, $this->collectExerciseIdsFromBlocks($block->childBlocks));
            }
        }

        return array_unique($ids);
    }

    /**
     * Recursively copy a block tree with null UUIDs (so the commit service generates new ones).
     *
     * @param  array<int, int>  $exerciseForkMap  Mapping of old_exercise_id → new_exercise_id
     */
    private function copyBlockTree($blockCollection, array $exerciseForkMap = []): array
    {
        $result = [];

        foreach ($blockCollection as $block) {
            $exercises = $block->exercises->map(fn (WorkoutBlockExercise $e) => [
                'uuid' => null,
                'exercise_id' => $exerciseForkMap[$e->exercise_id] ?? $e->exercise_id,
                'order_index' => $e->order_index,
                'target_rep_range_min' => $e->target_rep_range_min,
                'target_rep_range_max' => $e->target_rep_range_max,
            ])->all();

            $children = [];
            if ($block->relationLoaded('childBlocks')) {
                $children = $this->copyBlockTree($block->childBlocks, $exerciseForkMap);
            }

            $result[] = [
                'uuid' => null,
                'block_type_id' => $block->block_type_id,
                'order_index' => $block->order_index,
                'sets' => $block->sets,
                'rest_after_round_seconds' => $block->rest_after_round_seconds,
                'exercises' => $exercises,
                'children' => $children,
            ];
        }

        return $result;
    }
}
