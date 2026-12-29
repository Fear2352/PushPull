<?php

namespace Database\Seeders;

use App\Models\BlockType;
use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\ExerciseBundleExercise;
use App\Models\ExerciseMuscle;
use App\Models\Follow;
use App\Models\Muscle;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\ProgramDayItem;
use App\Models\Star;
use App\Models\User;
use App\Models\UserActiveProgram;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutBlock;
use App\Models\WorkoutBlockExercise;
use App\Models\WorkoutCommit;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Fixture-capture seeder — creates a deterministic set of assets for the
 * `make capture-fixtures` workflow.
 *
 * Invoked ONLY via explicit artisan call:
 *   php artisan db:seed --class=FixtureCaptureSeeder --force
 *
 * NOT registered in DatabaseSeeder::run() — a seeder that auto-runs on
 * every `migrate:fresh --seed` would pollute the normal dev workflow.
 *
 * Idempotent: truncates fixture-user-owned data on re-run so
 * `make capture-fixtures` is safe to repeat without accumulating rows.
 *
 * Reaudit 1 Phase 9.
 */
class FixtureCaptureSeeder extends Seeder
{
    private const ALICE_USERNAME = 'fixture_alice';
    private const ALICE_EMAIL    = 'fixture_alice@pushpull.test';
    private const ALICE_PASSWORD = 'fixture-password-alice';

    private const BOB_USERNAME = 'fixture_bob';
    private const BOB_EMAIL    = 'fixture_bob@pushpull.test';
    private const BOB_PASSWORD = 'fixture-password-bob';

    public function run(): void
    {
        // Lookups must exist before we can reference visibility_type_id etc.
        $this->call(LookupSeeder::class);

        DB::transaction(function () {
            $this->cleanPriorRun();

            $alice = $this->createUser(
                self::ALICE_USERNAME,
                self::ALICE_EMAIL,
                self::ALICE_PASSWORD,
                'Fixture user Alice — owner of the canonical asset set.',
            );

            $bob = $this->createUser(
                self::BOB_USERNAME,
                self::BOB_EMAIL,
                self::BOB_PASSWORD,
                'Fixture user Bob — follows Alice, forks her workout.',
            );

            // Bob follows Alice.
            Follow::firstOrCreate([
                'follower_id'  => $bob->id,
                'following_id' => $alice->id,
            ]);

            $publicVis = VisibilityType::where('name', 'public')->firstOrFail()->id;

            // ── Alice's exercise ────────────────────────────────────
            // Post-Feature 04 schema: `muscles` are atomic (e.g.
            // "Middle chest"), `muscle_groups` are the parent concept
            // (e.g. "Chest"). `ExerciseMuscle` joins on atomic
            // `muscle_id`, so seed with atomic names.
            $exercise = $this->createExercise($alice, 'Bench Press', $publicVis);
            $this->attachMuscles($exercise, [
                ['muscle' => 'Middle chest',         'category' => 'primary'],
                ['muscle' => 'Triceps long head',    'category' => 'secondary'],
                ['muscle' => 'Front delts',          'category' => 'secondary'],
            ]);

            // Bob's exercise (for feed coverage).
            $bobExercise = $this->createExercise($bob, 'Deadlift', $publicVis);
            $this->attachMuscles($bobExercise, [
                ['muscle' => 'Iliocostalis',             'category' => 'primary'],
                ['muscle' => 'Biceps femoris long head', 'category' => 'primary'],
                ['muscle' => 'Gluteus maximus',          'category' => 'secondary'],
            ]);

            // ── Alice's bundle ─────────────────────────────────────
            $bundle = $this->createBundle($alice, 'Push Exercises', $publicVis);
            $bundleCommit1 = $this->createBundleCommit($bundle, $alice, [$exercise]);
            $bundleCommit2 = $this->createBundleCommit($bundle, $alice, [$exercise], $bundleCommit1, 'Add variation');

            // ── Alice's workout ────────────────────────────────────
            $workout = $this->createWorkout($alice, 'Push Day', $publicVis);
            $woCommit1 = $this->createWorkoutCommit($workout, $alice, $exercise);
            $woCommit2 = $this->createWorkoutCommit($workout, $alice, $exercise, $woCommit1, 'Increase sets');

            // ── Bob forks Alice's workout ──────────────────────────
            $fork = $this->createWorkout($bob, 'Push Day Fork', $publicVis, isForked: true);
            $this->createWorkoutCommit($fork, $bob, $exercise);

            // ── Alice's program ────────────────────────────────────
            $program = $this->createProgram($alice, 'PPL Split', $publicVis);
            $progCommit1 = $this->createProgramCommit($program, $alice, $woCommit1);
            $progCommit2 = $this->createProgramCommit($program, $alice, $woCommit2, $progCommit1, 'Update day 1 workout');

            // ── Alice activates the program ────────────────────────
            UserActiveProgram::create([
                'user_id'            => $alice->id,
                'program_commit_id'  => $progCommit2->id,
                'start_date'         => '2026-04-01',
                'end_date'           => null,
                'repeat_forever'     => true,
            ]);

            // ── Alice logs a workout ───────────────────────────────
            $log = WorkoutLog::create([
                'user_id'            => $alice->id,
                'workout_commit_id'  => $woCommit2->id,
                'performed_at'       => '2026-04-10',
                'notes'              => 'Felt strong.',
                'rpe'                => 8,
            ]);

            WorkoutExerciseLog::insert([
                [
                    'workout_log_id'              => $log->id,
                    'exercise_id'                 => $exercise->id,
                    'workout_block_exercise_uuid' => null,
                    'order_index'                 => 0,
                    'set_index'                   => 0,
                    'reps'                        => 10,
                    'weight'                      => 80.0,
                    'rir'                         => 2,
                    'created_at'                  => now(),
                    'updated_at'                  => now(),
                ],
                [
                    'workout_log_id'              => $log->id,
                    'exercise_id'                 => $exercise->id,
                    'workout_block_exercise_uuid' => null,
                    'order_index'                 => 0,
                    'set_index'                   => 1,
                    'reps'                        => 8,
                    'weight'                      => 85.0,
                    'rir'                         => 1,
                    'created_at'                  => now(),
                    'updated_at'                  => now(),
                ],
                [
                    'workout_log_id'              => $log->id,
                    'exercise_id'                 => $exercise->id,
                    'workout_block_exercise_uuid' => null,
                    'order_index'                 => 0,
                    'set_index'                   => 2,
                    'reps'                        => 6,
                    'weight'                      => 90.0,
                    'rir'                         => 0,
                    'created_at'                  => now(),
                    'updated_at'                  => now(),
                ],
            ]);

            // ── Alice stars Bob's fork ─────────────────────────────
            Star::create([
                'user_id'        => $alice->id,
                'starrable_type' => 'workout',
                'starrable_id'   => $fork->id,
            ]);

            // ── Phase 3 (RT-02): comprehensive assets for canary depth. ─
            // The one-of-each assets above pin the MINIMAL shape
            // (1 block, 1 commit, 1 day). The assets below pin the
            // VARIED shapes canaries need to catch regressions where
            // recursive nesting, merge commits, or multi-day programs
            // silently flatten.

            // Two extra exercises for the nested / bundle fixtures.
            $squat = $this->createExercise($alice, 'Back Squat', $publicVis);
            $this->attachMuscles($squat, [
                ['muscle' => 'Rectus femoris',   'category' => 'primary'],
                ['muscle' => 'Gluteus maximus',  'category' => 'primary'],
                ['muscle' => 'Iliocostalis',     'category' => 'secondary'],
            ]);

            $ohp = $this->createExercise($alice, 'Overhead Press', $publicVis);
            $this->attachMuscles($ohp, [
                ['muscle' => 'Front delts',       'category' => 'primary'],
                ['muscle' => 'Side delts',        'category' => 'secondary'],
                ['muscle' => 'Triceps long head', 'category' => 'secondary'],
            ]);

            // -- Full Push (Nested) — 3 top-level blocks, one is a
            //    superset containing 2 inner blocks (each with 1
            //    exercise). Depth-2 tree pins the recursive `children`
            //    contract the schema asserts but no prior fixture did.
            $nestedWorkout = $this->createWorkout($alice, 'Full Push (Nested)', $publicVis);
            $fullPushCommit1 = $this->createNestedWorkoutCommit(
                $nestedWorkout,
                $alice,
                $exercise,
                $ohp,
            );
            $this->createNestedWorkoutCommit(
                $nestedWorkout,
                $alice,
                $exercise,
                $ohp,
                $fullPushCommit1,
                'Increase superset sets',
            );

            // -- Full Push Bundle — 4 exercises across 3 commits with
            //    a merge commit (parent + merge_parent populated) so
            //    the bundle fixtures cover a divergent ancestry.
            $fullBundle = $this->createBundle($alice, 'Full Push Bundle', $publicVis);
            $fbRoot = $this->createBundleCommit(
                $fullBundle,
                $alice,
                [$exercise, $ohp],
                null,
                'Initial commit',
            );
            $fbA = $this->createBundleCommit(
                $fullBundle,
                $alice,
                [$exercise, $ohp, $squat],
                $fbRoot,
                'Add squat',
            );
            $fbB = $this->createBundleCommit(
                $fullBundle,
                $alice,
                [$exercise, $ohp, $bobExercise],
                $fbRoot,
                'Add deadlift',
            );
            // Merge commit: two parents. fbA is `parent_commit_id`,
            // fbB is `merge_parent_commit_id`. No service call here —
            // the seeder directly populates the fields that a merge
            // would persist (the VCS semantics are preserved; the
            // fixture just needs the resulting row shape).
            $mergeCommit = ExerciseBundleCommit::create([
                'name'                    => 'Merge: squat + deadlift',
                'message'                 => 'Combine both child branches.',
                'created_by'              => $alice->id,
                'exercise_bundle_id'      => $fullBundle->id,
                'parent_commit_id'        => $fbA->id,
                'merge_parent_commit_id'  => $fbB->id,
                'hash'                    => hash('sha256', 'eb|merge|' . $fullBundle->id . '|' . Str::uuid()),
            ]);
            foreach ([$exercise, $ohp, $squat, $bobExercise] as $ex) {
                ExerciseBundleExercise::create([
                    'uuid'                      => Str::uuid()->toString(),
                    'exercise_bundle_commit_id' => $mergeCommit->id,
                    'exercise_id'               => $ex->id,
                ]);
            }

            // -- Full Split Program — 7 days (Mon-Sun), 2 rest days,
            //    5 workouts spanning the simple "Push Day" and the
            //    nested "Full Push (Nested)" workouts. Pins the
            //    multi-day cross-commit resolution path.
            $fullProgram = $this->createProgram($alice, 'Full Split Program', $publicVis);
            $this->createFullSplitCommit(
                $fullProgram,
                $alice,
                $woCommit2,
                $fullPushCommit1,
            );
        });
    }

    // ────────────────────────────────────────────────────────────────────
    // Helpers
    // ────────────────────────────────────────────────────────────────────

    private function cleanPriorRun(): void
    {
        $usernames = [self::ALICE_USERNAME, self::BOB_USERNAME];
        $userIds = User::whereIn('username', $usernames)->pluck('id')->toArray();

        if (empty($userIds)) {
            return;
        }

        // Cascade from outermost to innermost to respect FK constraints.
        Star::whereIn('user_id', $userIds)->delete();

        $logIds = WorkoutLog::whereIn('user_id', $userIds)->pluck('id')->toArray();
        WorkoutExerciseLog::whereIn('workout_log_id', $logIds)->delete();
        WorkoutLog::whereIn('user_id', $userIds)->delete();

        UserActiveProgram::whereIn('user_id', $userIds)->delete();

        $programIds = Program::whereIn('created_by', $userIds)->pluck('id')->toArray();
        $progCommitIds = ProgramCommit::whereIn('program_id', $programIds)->pluck('id')->toArray();
        ProgramDayItem::whereIn('program_day_id', ProgramDay::whereIn('program_commit_id', $progCommitIds)->pluck('id')->toArray())->delete();
        ProgramDay::whereIn('program_commit_id', $progCommitIds)->delete();
        ProgramCommit::whereIn('program_id', $programIds)->delete();
        Program::whereIn('id', $programIds)->forceDelete();

        $workoutIds = Workout::whereIn('created_by', $userIds)->pluck('id')->toArray();
        $woCommitIds = WorkoutCommit::whereIn('workout_id', $workoutIds)->pluck('id')->toArray();
        WorkoutBlockExercise::whereIn('workout_block_id', WorkoutBlock::whereIn('workout_commit_id', $woCommitIds)->pluck('id')->toArray())->delete();
        WorkoutBlock::whereIn('workout_commit_id', $woCommitIds)->delete();
        WorkoutCommit::whereIn('workout_id', $workoutIds)->delete();
        Workout::whereIn('id', $workoutIds)->forceDelete();

        $bundleIds = ExerciseBundle::whereIn('created_by', $userIds)->pluck('id')->toArray();
        $bundleCommitIds = ExerciseBundleCommit::whereIn('exercise_bundle_id', $bundleIds)->pluck('id')->toArray();
        ExerciseBundleExercise::whereIn('exercise_bundle_commit_id', $bundleCommitIds)->delete();
        ExerciseBundleCommit::whereIn('exercise_bundle_id', $bundleIds)->delete();
        ExerciseBundle::whereIn('id', $bundleIds)->forceDelete();

        $exerciseIds = Exercise::whereIn('created_by', $userIds)->pluck('id')->toArray();
        ExerciseMuscle::whereIn('exercise_id', $exerciseIds)->delete();
        Exercise::whereIn('id', $exerciseIds)->forceDelete();

        Follow::whereIn('follower_id', $userIds)
            ->orWhereIn('following_id', $userIds)
            ->delete();

        User::whereIn('id', $userIds)->forceDelete();
    }

    private function createUser(string $username, string $email, string $password, string $bio): User
    {
        return User::create([
            'username'          => $username,
            'email'             => $email,
            'password'          => Hash::make($password),
            'email_verified_at' => now(),
            'bio'               => $bio,
        ]);
    }

    private function createExercise(User $owner, string $name, int $visibilityId): Exercise
    {
        return Exercise::create([
            'name'               => $name,
            'description'        => "{$name} description.",
            'created_by'         => $owner->id,
            'visibility_type_id' => $visibilityId,
            'is_library'         => true,
        ]);
    }

    private function attachMuscles(Exercise $exercise, array $muscles): void
    {
        foreach ($muscles as $m) {
            ExerciseMuscle::create([
                'exercise_id' => $exercise->id,
                'muscle_id'   => Muscle::where('name', $m['muscle'])->firstOrFail()->id,
                'category_id' => Category::where('name', $m['category'])->firstOrFail()->id,
            ]);
        }
    }

    private function createBundle(User $owner, string $name, int $visibilityId): ExerciseBundle
    {
        $bundle = ExerciseBundle::create([
            'name'               => $name,
            'description'        => "{$name} description.",
            'created_by'         => $owner->id,
            'visibility_type_id' => $visibilityId,
            'is_library'         => true,
        ]);
        return $bundle;
    }

    private function createBundleCommit(
        ExerciseBundle $bundle,
        User $creator,
        array $exercises,
        ?ExerciseBundleCommit $parent = null,
        string $name = 'Initial commit',
    ): ExerciseBundleCommit {
        $commit = ExerciseBundleCommit::create([
            'name'                   => $name,
            'message'                => "{$name} message.",
            'created_by'             => $creator->id,
            'exercise_bundle_id'     => $bundle->id,
            'parent_commit_id'       => $parent?->id,
            'hash'                   => hash('sha256', 'eb|' . $bundle->id . '|' . Str::uuid()),
        ]);

        foreach ($exercises as $exercise) {
            ExerciseBundleExercise::create([
                'uuid'                         => Str::uuid()->toString(),
                'exercise_bundle_commit_id'    => $commit->id,
                'exercise_id'                  => $exercise->id,
            ]);
        }

        return $commit;
    }

    private function createWorkout(
        User $owner,
        string $name,
        int $visibilityId,
        bool $isForked = false,
    ): Workout {
        $workout = Workout::create([
            'name'               => $name,
            'description'        => "{$name} description.",
            'created_by'         => $owner->id,
            'visibility_type_id' => $visibilityId,
            'is_library'         => true,
            'is_forked'          => $isForked,
        ]);
        return $workout;
    }

    private function createWorkoutCommit(
        Workout $workout,
        User $creator,
        Exercise $exercise,
        ?WorkoutCommit $parent = null,
        string $name = 'Initial commit',
    ): WorkoutCommit {
        $blockType = BlockType::where('name', 'straight_set')->firstOrFail();

        $commit = WorkoutCommit::create([
            'name'              => $name,
            'message'           => "{$name} message.",
            'created_by'        => $creator->id,
            'workout_id'        => $workout->id,
            'parent_commit_id'  => $parent?->id,
            'hash'              => hash('sha256', 'wo|' . $workout->id . '|' . Str::uuid()),
        ]);

        $block = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'block_type_id'            => $blockType->id,
            'order_index'              => 0,
            'sets'                     => $parent ? 4 : 3,
            'rest_after_round_seconds' => 90,
        ]);

        WorkoutBlockExercise::create([
            'uuid'             => Str::uuid()->toString(),
            'workout_block_id' => $block->id,
            'exercise_id'      => $exercise->id,
            'order_index'      => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);

        return $commit;
    }

    /**
     * Phase 3 helper (RT-02). Creates a workout commit with 3 top-level
     * blocks where block 1 is a superset (container with `children[]`
     * and no direct exercises) containing 2 inner blocks, each with
     * one exercise. The tree depth is 2 so canaries can pin
     * `blocks[n].children[m].exercises[0]` as a real recursion case.
     *
     * Block 0: straight_set × 1 exercise (bench press).
     * Block 1: Superset × 0 exercises, children = [
     *   straight_set × 1 exercise (overhead press),
     *   straight_set × 1 exercise (bench press),
     * ].
     * Block 2: straight_set × 2 exercises (bench press + overhead press).
     */
    private function createNestedWorkoutCommit(
        Workout $workout,
        User $creator,
        Exercise $primary,
        Exercise $secondary,
        ?WorkoutCommit $parent = null,
        string $name = 'Initial commit',
    ): WorkoutCommit {
        $straight = BlockType::where('name', 'straight_set')->firstOrFail();
        $superset = BlockType::where('name', 'Superset')->firstOrFail();

        $commit = WorkoutCommit::create([
            'name'             => $name,
            'message'          => "{$name} message.",
            'created_by'       => $creator->id,
            'workout_id'       => $workout->id,
            'parent_commit_id' => $parent?->id,
            'hash'             => hash('sha256', 'wo|nested|' . $workout->id . '|' . Str::uuid()),
        ]);

        // Block 0 — straight_set, 1 exercise.
        $block0 = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'parent_block_id'          => null,
            'block_type_id'            => $straight->id,
            'order_index'              => 0,
            'sets'                     => 3,
            'rest_after_round_seconds' => 90,
        ]);
        WorkoutBlockExercise::create([
            'uuid'                 => Str::uuid()->toString(),
            'workout_block_id'     => $block0->id,
            'exercise_id'          => $primary->id,
            'order_index'          => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);

        // Block 1 — Superset, 0 direct exercises, 2 children.
        $block1 = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'parent_block_id'          => null,
            'block_type_id'            => $superset->id,
            'order_index'              => 1,
            'sets'                     => $parent ? 4 : 3,
            'rest_after_round_seconds' => 120,
        ]);
        $child0 = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'parent_block_id'          => $block1->id,
            'block_type_id'            => $straight->id,
            'order_index'              => 0,
            'sets'                     => 3,
            'rest_after_round_seconds' => 0,
        ]);
        WorkoutBlockExercise::create([
            'uuid'                 => Str::uuid()->toString(),
            'workout_block_id'     => $child0->id,
            'exercise_id'          => $secondary->id,
            'order_index'          => 0,
            'target_rep_range_min' => 10,
            'target_rep_range_max' => 15,
        ]);
        $child1 = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'parent_block_id'          => $block1->id,
            'block_type_id'            => $straight->id,
            'order_index'              => 1,
            'sets'                     => 3,
            'rest_after_round_seconds' => 0,
        ]);
        WorkoutBlockExercise::create([
            'uuid'                 => Str::uuid()->toString(),
            'workout_block_id'     => $child1->id,
            'exercise_id'          => $primary->id,
            'order_index'          => 0,
            'target_rep_range_min' => 10,
            'target_rep_range_max' => 15,
        ]);

        // Block 2 — straight_set, 2 exercises (pins multi-exercise list).
        $block2 = WorkoutBlock::create([
            'uuid'                     => Str::uuid()->toString(),
            'workout_commit_id'        => $commit->id,
            'parent_block_id'          => null,
            'block_type_id'            => $straight->id,
            'order_index'              => 2,
            'sets'                     => 3,
            'rest_after_round_seconds' => 90,
        ]);
        WorkoutBlockExercise::create([
            'uuid'                 => Str::uuid()->toString(),
            'workout_block_id'     => $block2->id,
            'exercise_id'          => $primary->id,
            'order_index'          => 0,
            'target_rep_range_min' => 6,
            'target_rep_range_max' => 10,
        ]);
        WorkoutBlockExercise::create([
            'uuid'                 => Str::uuid()->toString(),
            'workout_block_id'     => $block2->id,
            'exercise_id'          => $secondary->id,
            'order_index'          => 1,
            'target_rep_range_min' => 6,
            'target_rep_range_max' => 10,
        ]);

        return $commit;
    }

    /**
     * Phase 3 helper (RT-02). Creates a program commit with 7 days
     * (Mon-Sun), 2 of which are rest. Pins multi-day cross-commit
     * resolution — prior fixture only had 2 days (1 workout + 1 rest).
     *
     * Day 0: simple "Push Day" workout commit.
     * Day 1: rest.
     * Day 2: nested "Full Push" workout commit.
     * Day 3: simple "Push Day" again (pins workout reuse across days).
     * Day 4: rest.
     * Day 5: nested "Full Push" again.
     * Day 6: simple "Push Day".
     */
    private function createFullSplitCommit(
        Program $program,
        User $creator,
        WorkoutCommit $simpleWorkoutCommit,
        WorkoutCommit $nestedWorkoutCommit,
    ): ProgramCommit {
        $commit = ProgramCommit::create([
            'name'             => 'Initial split plan',
            'message'          => '7-day PPL-ish split with nested pushes.',
            'created_by'       => $creator->id,
            'program_id'       => $program->id,
            'parent_commit_id' => null,
            'hash'             => hash('sha256', 'pr|fullsplit|' . $program->id . '|' . Str::uuid()),
        ]);

        $dayPlan = [
            ['index' => 0, 'rest' => false, 'workout' => $simpleWorkoutCommit],
            ['index' => 1, 'rest' => true,  'workout' => null],
            ['index' => 2, 'rest' => false, 'workout' => $nestedWorkoutCommit],
            ['index' => 3, 'rest' => false, 'workout' => $simpleWorkoutCommit],
            ['index' => 4, 'rest' => true,  'workout' => null],
            ['index' => 5, 'rest' => false, 'workout' => $nestedWorkoutCommit],
            ['index' => 6, 'rest' => false, 'workout' => $simpleWorkoutCommit],
        ];

        foreach ($dayPlan as $d) {
            $day = ProgramDay::create([
                'uuid'              => Str::uuid()->toString(),
                'program_commit_id' => $commit->id,
                'day_index'         => $d['index'],
                'is_rest_day'       => $d['rest'],
            ]);
            if (! $d['rest']) {
                ProgramDayItem::create([
                    'uuid'                  => Str::uuid()->toString(),
                    'program_day_id'        => $day->id,
                    'workout_commit_id'     => $d['workout']->id,
                    'workout_modifier_json' => null,
                ]);
            }
        }

        return $commit;
    }

    private function createProgram(User $owner, string $name, int $visibilityId): Program
    {
        $program = Program::create([
            'name'               => $name,
            'description'        => "{$name} description.",
            'created_by'         => $owner->id,
            'visibility_type_id' => $visibilityId,
            'is_library'         => true,
        ]);
        return $program;
    }

    private function createProgramCommit(
        Program $program,
        User $creator,
        WorkoutCommit $workoutCommit,
        ?ProgramCommit $parent = null,
        string $name = 'Initial commit',
    ): ProgramCommit {
        $commit = ProgramCommit::create([
            'name'              => $name,
            'message'           => "{$name} message.",
            'created_by'        => $creator->id,
            'program_id'        => $program->id,
            'parent_commit_id'  => $parent?->id,
            'hash'              => hash('sha256', 'pr|' . $program->id . '|' . Str::uuid()),
        ]);

        $day = ProgramDay::create([
            'uuid'               => Str::uuid()->toString(),
            'program_commit_id'  => $commit->id,
            'day_index'          => 0,
            'is_rest_day'        => false,
        ]);

        ProgramDayItem::create([
            'uuid'                    => Str::uuid()->toString(),
            'program_day_id'          => $day->id,
            'workout_commit_id'       => $workoutCommit->id,
            'workout_modifier_json'   => null,
        ]);

        // Add a rest day to give the program more structure.
        ProgramDay::create([
            'uuid'               => Str::uuid()->toString(),
            'program_commit_id'  => $commit->id,
            'day_index'          => 1,
            'is_rest_day'        => true,
        ]);

        return $commit;
    }
}
