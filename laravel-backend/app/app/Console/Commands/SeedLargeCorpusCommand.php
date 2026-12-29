<?php

namespace App\Console\Commands;

use App\Models\BlockType;
use App\Models\Category;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\Program;
use App\Models\User;
use App\Models\UserActiveProgram;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\Commit\ProgramCommitService;
use App\Services\Commit\WorkoutCommitService;
use Database\Seeders\LookupSeeder;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Seed the dev database with a large corpus of repos for E2E, load,
 * and visual QA testing (Phase A Phase 4 of the testing implementation
 * plan — documentation/plans/infrastructure/testing_implementation.md).
 *
 * Creates:
 *   - 1 primary QA user (qa@pushpull.local, username `qa-user`)
 *   - 500 exercises distributed across all muscle groups
 *   - 50 exercise bundles (3-5 exercises each, via commit service)
 *   - 50 workouts (2-4 blocks with exercises, via commit service)
 *   - 50 programs (2-3 workouts each, via commit service)
 *   - 60 workout logs spread over the last 180 days with sets/reps/weight
 *
 * With `--qa-users=N` (default 1), ALSO creates N-1 additional QA users
 * (`qa-user-002 … qa-user-NNN`, emails `qa-002@pushpull.local …`). Each
 * additional user is given a `UserActiveProgram` row pointing at the
 * primary qa-user's latest program commit so authed read paths like
 * `/active-programs`, `/dashboard`, and `/schedule` return non-empty
 * results under per-VU load (Reaudit Testing Infra Phase 14 / RT-07).
 *
 * Idempotent. Keyed by email on users, by name+created_by on repos, and
 * by marker note on logs; re-running does not duplicate rows. Re-running
 * with a larger `--qa-users` after a smaller prior run only creates the
 * users that don't already exist. Refuses to run unless APP_ENV=local.
 *
 * Invoked via `make seed-large-corpus` (N=1) or `N=50 make seed-large-corpus`
 * / `N=50 make seed-large-corpus-N` which run the artisan command inside
 * the laravel-backend container.
 */
class SeedLargeCorpusCommand extends Command
{
    protected $signature = 'pushpull:seed-large-corpus {--qa-users=1 : Total number of QA users to ensure exist (>=1)}';

    protected $description = 'Seed a large corpus (500 exercises + 50 bundles/workouts/programs + logs) + N QA users for E2E / load / visual QA.';

    private const QA_EMAIL = 'qa@pushpull.local';
    private const QA_USERNAME = 'qa-user';
    private const QA_USER_EMAIL_PREFIX = 'qa-';
    private const QA_USER_EMAIL_DOMAIN = '@pushpull.local';
    private const QA_USER_USERNAME_PREFIX = 'qa-user-';
    private const NAME_PREFIX = 'Seeder: ';
    private const LOG_NOTE_PREFIX = 'Seeded workout log #';

    private const EXERCISES_TOTAL = 500;
    private const BUNDLES_TOTAL = 50;
    private const WORKOUTS_TOTAL = 50;
    private const PROGRAMS_TOTAL = 50;
    private const WORKOUT_LOGS_TOTAL = 60;

    /** Exercise name stems used round-robin with a #NNN suffix so names stay unique per QA user. */
    private const EXERCISE_STEMS = [
        'Bench Press', 'Incline Press', 'Overhead Press', 'Push-Up', 'Dip',
        'Chin-Up', 'Pull-Up', 'Barbell Row', 'Cable Row', 'Lat Pulldown',
        'Back Squat', 'Front Squat', 'Lunge', 'Split Squat', 'Leg Press',
        'Romanian Deadlift', 'Conventional Deadlift', 'Sumo Deadlift', 'Good Morning', 'Hip Thrust',
        'Bicep Curl', 'Hammer Curl', 'Preacher Curl', 'Tricep Extension', 'Skull Crusher',
        'Lateral Raise', 'Rear Delt Fly', 'Face Pull', 'Shrug', 'Farmer Carry',
        'Calf Raise', 'Seated Calf Raise', 'Tibialis Raise', 'Leg Curl', 'Leg Extension',
        'Cable Crunch', 'Hanging Leg Raise', 'Plank', 'Russian Twist', 'Ab Wheel',
    ];

    public function handle(
        ExerciseBundleCommitService $bundleCommitService,
        WorkoutCommitService $workoutCommitService,
        ProgramCommitService $programCommitService,
    ): int {
        if (app()->environment() !== 'local') {
            $this->error('Refusing to run outside local environment. APP_ENV=' . app()->environment());
            return Command::FAILURE;
        }

        $qaUsers = max(1, (int) $this->option('qa-users'));

        DB::disableQueryLog();

        // Lookups are a hard dependency — every repo needs visibility_type_id,
        // every exercise needs muscle/category rows, every workout block needs
        // a block_type_id. Delegate to LookupSeeder; it is itself idempotent.
        $this->info('Ensuring lookup rows exist...');
        $this->call('db:seed', ['--class' => LookupSeeder::class, '--force' => true]);

        $start = microtime(true);

        DB::transaction(function () use ($bundleCommitService, $workoutCommitService, $programCommitService, $qaUsers) {
            $qaUser = $this->createQaUser();
            $this->info("QA user: {$qaUser->username} (id={$qaUser->id})");

            $muscleGroups = MuscleGroup::with('muscles')->orderBy('id')->get();
            if ($muscleGroups->isEmpty()) {
                throw new \RuntimeException('No muscle groups found. Run `make migrate-fresh` or reseed lookups.');
            }

            $categories = Category::pluck('id', 'name');
            $publicVis = VisibilityType::where('name', 'public')->value('id');
            $defaultBlockType = BlockType::where('is_default', true)->first() ?? BlockType::orderBy('id')->first();
            if (!$defaultBlockType) {
                throw new \RuntimeException('No block types found.');
            }

            $exercises = $this->seedExercises($qaUser, $muscleGroups, $categories, $publicVis);
            $bundles   = $this->seedBundles($qaUser, $exercises, $publicVis, $bundleCommitService);
            $workouts  = $this->seedWorkouts($qaUser, $exercises, $publicVis, $defaultBlockType->id, $workoutCommitService);
            $programs  = $this->seedPrograms($qaUser, $workouts, $publicVis, $programCommitService);

            $this->seedWorkoutLogs($qaUser, $exercises, $muscleGroups);

            $this->info(sprintf(
                'Final counts — exercises: %d, bundles: %d, workouts: %d, programs: %d',
                Exercise::where('created_by', $qaUser->id)->count(),
                ExerciseBundle::where('created_by', $qaUser->id)->count(),
                Workout::where('created_by', $qaUser->id)->count(),
                Program::where('created_by', $qaUser->id)->count(),
            ));

            if ($qaUsers > 1) {
                $this->seedAdditionalQaUsers($qaUser, $programs, $qaUsers);
            }
        });

        $elapsed = round(microtime(true) - $start, 2);
        $this->info("Done in {$elapsed}s.");

        return Command::SUCCESS;
    }

    /**
     * Create additional QA users (qa-user-002 … qa-user-NNN). Each
     * receives a `UserActiveProgram` row pinned to the primary qa-user's
     * latest program commit so authed endpoints return non-empty lists
     * under load.
     *
     * Idempotent: uses firstOrCreate keyed by email, and firstOrCreate
     * on the active-program pin by (user_id, program_commit_id). Safe to
     * re-run with a larger N to top up.
     *
     * @param list<Program> $programs seeded programs (tip commits used for pinning)
     */
    private function seedAdditionalQaUsers(User $primary, array $programs, int $total): void
    {
        if (empty($programs)) {
            $this->warn('No programs seeded — skipping additional QA users (they would have nothing to activate).');
            return;
        }

        $tipCommit = $programs[0]->commits()->orderByDesc('id')->first();
        if ($tipCommit === null) {
            $this->warn('No program commits available — skipping additional QA users.');
            return;
        }

        $this->info("Ensuring {$total} QA users total (primary + " . ($total - 1) . ' extra) with active-program pins...');
        $hashedPassword = Hash::make(env('QA_USER_PASSWORD', 'password'));

        for ($i = 2; $i <= $total; $i++) {
            $suffix = sprintf('%03d', $i);
            $email = self::QA_USER_EMAIL_PREFIX . $suffix . self::QA_USER_EMAIL_DOMAIN;
            $username = self::QA_USER_USERNAME_PREFIX . $suffix;

            $user = User::firstOrCreate(
                ['email' => $email],
                [
                    'username' => $username,
                    'password' => $hashedPassword,
                    'bio' => "Seeded QA user #{$suffix} for per-VU k6 load scenarios.",
                ],
            );

            if ($user->email_verified_at === null) {
                $user->forceFill(['email_verified_at' => now()])->save();
            }

            UserActiveProgram::firstOrCreate(
                [
                    'user_id' => $user->id,
                    'program_commit_id' => $tipCommit->id,
                ],
                [
                    'start_date' => now()->subDays(7)->toDateString(),
                    'end_date' => null,
                    'repeat_forever' => true,
                ],
            );

            if ($i % 10 === 0) {
                $this->info("  ... {$i}/{$total} QA users");
            }
        }

        $this->info("  done: {$total} QA users total.");
    }

    private function createQaUser(): User
    {
        $user = User::firstOrCreate(
            ['email' => self::QA_EMAIL],
            [
                'username' => self::QA_USERNAME,
                'password' => Hash::make(env('QA_USER_PASSWORD', 'password')),
                'bio' => 'Seeded QA user for E2E / load / visual tests.',
            ],
        );

        // `email_verified_at` is not in the User model's $fillable, so
        // mass assignment above silently drops it. Set it explicitly so
        // the QA user can pass the `verified` middleware that guards
        // every authenticated route.
        if ($user->email_verified_at === null) {
            $user->forceFill(['email_verified_at' => now()])->save();
        }

        return $user;
    }

    /**
     * Create 500 exercises distributed across muscle groups. Returns
     * exercises grouped by muscle_group_id for downstream consumers.
     *
     * @return array<int, list<Exercise>> map of muscle_group_id → exercises
     */
    private function seedExercises($qaUser, $muscleGroups, $categories, ?int $publicVis): array
    {
        $this->info('Seeding exercises...');
        $grouped = [];
        $perGroup = (int) ceil(self::EXERCISES_TOTAL / $muscleGroups->count());
        $stems = self::EXERCISE_STEMS;
        $created = 0;
        $sequence = 1;

        foreach ($muscleGroups as $group) {
            $grouped[$group->id] = [];
            $groupMuscles = $group->muscles;
            if ($groupMuscles->isEmpty()) {
                continue;
            }

            // Distribute 500 roughly evenly but add a mild bias so some
            // groups have more exercises than others (tests discover
            // filtering with varied result counts). Any shortfall from
            // the biased distribution is made up by the top-up pass
            // below, so total creation always reaches EXERCISES_TOTAL.
            $target = $perGroup;
            if (in_array($group->name, ['Chest', 'Upper Back'], true)) {
                $target = (int) ceil($perGroup * 1.3);
            }
            if (in_array($group->name, ['Forearms', 'Neck'], true)) {
                $target = (int) floor($perGroup * 0.6);
            }

            for ($i = 0; $i < $target && $created < self::EXERCISES_TOTAL; $i++) {
                $stem = $stems[$sequence % count($stems)];
                $name = sprintf('%s%s #%03d', self::NAME_PREFIX, $stem, $sequence);

                $description = $this->makeDescription($stem, $group->name, $sequence);

                $exercise = Exercise::firstOrCreate(
                    [
                        'created_by' => $qaUser->id,
                        'name' => $name,
                    ],
                    [
                        'description' => $description,
                        'visibility_type_id' => $publicVis,
                        'is_forked' => false,
                        'is_library' => true,
                    ],
                );

                if ($exercise->wasRecentlyCreated) {
                    $primary = $groupMuscles->random();
                    $rows = [[
                        'exercise_id' => $exercise->id,
                        'muscle_id' => $primary->id,
                        'category_id' => $categories['primary'],
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]];

                    // Add 0-2 secondary muscles from any group (including
                    // this one) to create realistic cross-group overlap.
                    $secondaryCount = ($sequence % 3); // 0, 1, 2
                    $allMuscles = Muscle::where('muscle_group_id', '!=', $group->id)->inRandomOrder()->limit($secondaryCount)->get();
                    foreach ($allMuscles as $sec) {
                        $rows[] = [
                            'exercise_id' => $exercise->id,
                            'muscle_id' => $sec->id,
                            'category_id' => $categories['secondary'],
                            'created_at' => now(),
                            'updated_at' => now(),
                        ];
                    }

                    ExerciseMuscle::insert($rows);
                }

                $grouped[$group->id][] = $exercise;
                $created++;
                $sequence++;

                if ($created % 50 === 0) {
                    $this->info("  ... {$created}/" . self::EXERCISES_TOTAL . ' exercises');
                }
            }
        }

        // Top-up pass: if the biased distribution undershoots the target
        // (it can by a dozen or so), cycle through the groups again and
        // add one exercise per group until we hit EXERCISES_TOTAL. This
        // keeps the final count deterministic and >= 500.
        $groupCycle = $muscleGroups->filter(fn ($g) => $g->muscles->isNotEmpty())->values();
        $cycleIdx = 0;
        while ($created < self::EXERCISES_TOTAL && $groupCycle->isNotEmpty()) {
            $group = $groupCycle[$cycleIdx % $groupCycle->count()];
            $groupMuscles = $group->muscles;

            $stem = $stems[$sequence % count($stems)];
            $name = sprintf('%s%s #%03d', self::NAME_PREFIX, $stem, $sequence);
            $description = $this->makeDescription($stem, $group->name, $sequence);

            $exercise = Exercise::firstOrCreate(
                ['created_by' => $qaUser->id, 'name' => $name],
                [
                    'description' => $description,
                    'visibility_type_id' => $publicVis,
                    'is_forked' => false,
                    'is_library' => true,
                ],
            );

            if ($exercise->wasRecentlyCreated) {
                ExerciseMuscle::insert([[
                    'exercise_id' => $exercise->id,
                    'muscle_id' => $groupMuscles->random()->id,
                    'category_id' => $categories['primary'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ]]);
            }

            $grouped[$group->id][] = $exercise;
            $created++;
            $sequence++;
            $cycleIdx++;
        }

        $this->info("  done: {$created} exercises total.");

        return $grouped;
    }

    private function makeDescription(string $stem, string $groupName, int $seq): string
    {
        // Vary length so full-text search has a mix of short + long descriptions.
        if ($seq % 5 === 0) {
            return sprintf(
                '%s targeting the %s. A compound movement used for hypertrophy and strength development. '
                . 'Focus on controlled eccentric tempo, full range of motion, and consistent breathing. '
                . 'Programmed variations include pause reps, tempo work, and cluster sets depending on the '
                . 'training phase. Well-suited for both accumulation and intensification blocks across '
                . 'beginner to advanced trainees.',
                $stem,
                strtolower($groupName),
            );
        }
        if ($seq % 3 === 0) {
            return "{$stem} targeting the {$groupName}. Controlled tempo, full ROM.";
        }
        return "{$stem} for {$groupName}.";
    }

    /**
     * Flatten grouped exercises to a single list for random selection.
     *
     * @param array<int, list<Exercise>> $grouped
     * @return list<Exercise>
     */
    private function flatten(array $grouped): array
    {
        $flat = [];
        foreach ($grouped as $list) {
            foreach ($list as $ex) {
                $flat[] = $ex;
            }
        }
        return $flat;
    }

    private function seedBundles(
        User $qaUser,
        array $groupedExercises,
        ?int $publicVis,
        ExerciseBundleCommitService $commitService,
    ): array {
        $this->info('Seeding exercise bundles...');
        $flat = $this->flatten($groupedExercises);
        $bundles = [];

        for ($i = 1; $i <= self::BUNDLES_TOTAL; $i++) {
            $name = sprintf('%sBundle #%03d', self::NAME_PREFIX, $i);
            $bundle = ExerciseBundle::firstOrCreate(
                ['created_by' => $qaUser->id, 'name' => $name],
                [
                    'description' => "Seeded bundle #{$i} for E2E / load tests.",
                    'visibility_type_id' => $publicVis,
                    'is_forked' => false,
                    'is_library' => true,
                ],
            );

            if ($bundle->wasRecentlyCreated) {
                $size = 3 + ($i % 3); // 3-5 exercises
                $picks = array_map(
                    fn ($ex) => ['uuid' => null, 'exercise_id' => $ex->id],
                    $this->pickRandom($flat, $size),
                );

                $commitService->createCommit(
                    $bundle,
                    $qaUser->id,
                    'Initial commit',
                    "Initial commit for bundle #{$i}.",
                    null,
                    $picks,
                );
            }

            $bundles[] = $bundle;

            if ($i % 10 === 0) {
                $this->info("  ... {$i}/" . self::BUNDLES_TOTAL . ' bundles');
            }
        }

        return $bundles;
    }

    private function seedWorkouts(
        User $qaUser,
        array $groupedExercises,
        ?int $publicVis,
        int $blockTypeId,
        WorkoutCommitService $commitService,
    ): array {
        $this->info('Seeding workouts...');
        $flat = $this->flatten($groupedExercises);
        $workouts = [];

        for ($i = 1; $i <= self::WORKOUTS_TOTAL; $i++) {
            $name = sprintf('%sWorkout #%03d', self::NAME_PREFIX, $i);
            $workout = Workout::firstOrCreate(
                ['created_by' => $qaUser->id, 'name' => $name],
                [
                    'description' => "Seeded workout #{$i} for E2E / load tests.",
                    'visibility_type_id' => $publicVis,
                    'is_forked' => false,
                    'is_library' => true,
                ],
            );

            if ($workout->wasRecentlyCreated) {
                $blockCount = 2 + ($i % 3); // 2-4 blocks
                $blocks = [];
                for ($b = 0; $b < $blockCount; $b++) {
                    $exerciseCount = 1 + ($b % 3); // 1-3 exercises per block
                    $exercises = [];
                    foreach ($this->pickRandom($flat, $exerciseCount) as $idx => $ex) {
                        $exercises[] = [
                            'uuid' => null,
                            'exercise_id' => $ex->id,
                            'order_index' => $idx,
                            'target_rep_range_min' => 6 + ($idx % 3) * 2,
                            'target_rep_range_max' => 10 + ($idx % 3) * 2,
                        ];
                    }

                    $blocks[] = [
                        'uuid' => null,
                        'block_type_id' => $blockTypeId,
                        'order_index' => $b,
                        'sets' => 3 + ($b % 2),
                        'rest_after_round_seconds' => 60 + ($b % 3) * 30,
                        'exercises' => $exercises,
                        'children' => [],
                    ];
                }

                $commitService->createCommit(
                    $workout,
                    $qaUser->id,
                    'Initial commit',
                    "Initial commit for workout #{$i}.",
                    null,
                    $blocks,
                );
            }

            $workouts[] = $workout->fresh();

            if ($i % 10 === 0) {
                $this->info("  ... {$i}/" . self::WORKOUTS_TOTAL . ' workouts');
            }
        }

        return $workouts;
    }

    private function seedPrograms(
        User $qaUser,
        array $workouts,
        ?int $publicVis,
        ProgramCommitService $commitService,
    ): array {
        $this->info('Seeding programs...');
        $programs = [];

        for ($i = 1; $i <= self::PROGRAMS_TOTAL; $i++) {
            $name = sprintf('%sProgram #%03d', self::NAME_PREFIX, $i);
            $program = Program::firstOrCreate(
                ['created_by' => $qaUser->id, 'name' => $name],
                [
                    'description' => "Seeded program #{$i} for E2E / load tests.",
                    'visibility_type_id' => $publicVis,
                    'is_forked' => false,
                    'is_library' => true,
                ],
            );

            if ($program->wasRecentlyCreated) {
                $dayCount = 2 + ($i % 2); // 2-3 days
                $picks = $this->pickRandom($workouts, $dayCount);
                $days = [];
                foreach ($picks as $idx => $workout) {
                    $tipCommit = $workout->commits()->orderByDesc('id')->first();
                    $days[] = [
                        'uuid' => null,
                        'day_index' => $idx,
                        'is_rest_day' => false,
                        'items' => [[
                            'uuid' => null,
                            'workout_commit_id' => $tipCommit->id,
                            'workout_modifier_json' => null,
                        ]],
                    ];
                }
                // Add a trailing rest day so programs have mixed structure.
                $days[] = [
                    'uuid' => null,
                    'day_index' => $dayCount,
                    'is_rest_day' => true,
                    'items' => [],
                ];

                $commitService->createCommit(
                    $program,
                    $qaUser->id,
                    'Initial commit',
                    "Initial commit for program #{$i}.",
                    null,
                    $days,
                );
            }

            $programs[] = $program;

            if ($i % 10 === 0) {
                $this->info("  ... {$i}/" . self::PROGRAMS_TOTAL . ' programs');
            }
        }

        return $programs;
    }

    /**
     * Create workout_logs + workout_exercise_logs spread across the last
     * 180 days, touching every muscle group at least once with varied
     * per-group volume so the stats heatmap renders non-uniformly.
     */
    private function seedWorkoutLogs(User $qaUser, array $groupedExercises, $muscleGroups): void
    {
        $this->info('Seeding workout logs...');

        // Uneven per-group intensity budget. Higher values = more logged volume.
        $groupIds = $muscleGroups->pluck('id')->all();
        $intensityByGroup = [];
        foreach ($groupIds as $idx => $gid) {
            $intensityByGroup[$gid] = 1 + ($idx % 4); // 1..4
        }

        $logIndex = 1;
        $totalLogs = self::WORKOUT_LOGS_TOTAL;

        for ($i = 0; $i < $totalLogs; $i++) {
            $note = self::LOG_NOTE_PREFIX . sprintf('%03d', $logIndex);
            $performedAt = now()->subDays(180 - (int) round($i * (180 / $totalLogs)));

            $log = WorkoutLog::firstOrCreate(
                ['user_id' => $qaUser->id, 'notes' => $note],
                [
                    'workout_commit_id' => null,
                    'performed_at' => $performedAt,
                    'rpe' => 6 + ($i % 4),
                ],
            );

            if ($log->wasRecentlyCreated) {
                // Pick 2-4 groups for this log, weighted by the intensity budget.
                $pickedGroups = $this->weightedSample($intensityByGroup, 2 + ($i % 3));

                $orderIndex = 0;
                $rows = [];
                foreach ($pickedGroups as $gid) {
                    $groupExercises = $groupedExercises[$gid] ?? [];
                    if (empty($groupExercises)) {
                        continue;
                    }
                    $exercise = $groupExercises[array_rand($groupExercises)];
                    $setCount = 2 + ($i % 4); // 2-5 sets
                    $baseWeight = 40 + (($i + $orderIndex) % 10) * 10; // 40..130kg

                    for ($s = 0; $s < $setCount; $s++) {
                        $rows[] = [
                            'workout_log_id' => $log->id,
                            'exercise_id' => $exercise->id,
                            'workout_block_exercise_uuid' => null,
                            'order_index' => $orderIndex,
                            'set_index' => $s,
                            'reps' => 12 - $s,
                            'weight' => $baseWeight + $s * 2.5,
                            'rir' => max(0, 3 - $s),
                            'created_at' => now(),
                            'updated_at' => now(),
                        ];
                    }
                    $orderIndex++;
                }

                if ($rows) {
                    WorkoutExerciseLog::insert($rows);
                }
            }

            $logIndex++;

            if ($logIndex % 20 === 0) {
                $this->info("  ... {$logIndex}/{$totalLogs} logs");
            }
        }

        $this->info("  done: {$totalLogs} workout logs.");
    }

    /**
     * Pick N items at random without replacement. If N >= count($pool),
     * returns the whole pool.
     *
     * @template T
     * @param list<T> $pool
     * @param int $n
     * @return list<T>
     */
    private function pickRandom(array $pool, int $n): array
    {
        if ($n >= count($pool)) {
            return $pool;
        }
        $keys = array_rand($pool, $n);
        if (!is_array($keys)) {
            $keys = [$keys];
        }
        return array_values(array_map(fn ($k) => $pool[$k], $keys));
    }

    /**
     * Pick N distinct keys from a weight map, where each key's selection
     * probability is proportional to its weight. Uses roulette-wheel
     * with rejection on repeat.
     *
     * @param array<int|string, int|float> $weighted
     * @return list<int|string>
     */
    private function weightedSample(array $weighted, int $n): array
    {
        $picked = [];
        $keys = array_keys($weighted);
        $totalWeight = array_sum($weighted);
        $attempts = 0;

        while (count($picked) < $n && count($picked) < count($keys) && $attempts < $n * 10) {
            $r = mt_rand(1, (int) $totalWeight);
            foreach ($weighted as $k => $w) {
                $r -= $w;
                if ($r <= 0) {
                    if (!in_array($k, $picked, true)) {
                        $picked[] = $k;
                    }
                    break;
                }
            }
            $attempts++;
        }

        // Fallback: if we couldn't fill via weighted sampling, top up
        // with the first un-picked keys (maintains determinism of size).
        foreach ($keys as $k) {
            if (count($picked) >= $n) {
                break;
            }
            if (!in_array($k, $picked, true)) {
                $picked[] = $k;
            }
        }

        return $picked;
    }
}
