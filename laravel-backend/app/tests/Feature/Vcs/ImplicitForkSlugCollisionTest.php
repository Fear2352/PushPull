<?php

namespace Tests\Feature\Vcs;

use App\Models\BlockType;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Services\AutoForkService;
use App\Services\ForkService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * MT-176 — implicit-fork slug collision resolution.
 *
 * `AutoForkService::findOrCreateImplicitFork` and
 * `findOrCreateImplicitForkedWorkout` pre-resolve the implicit fork's
 * slug against the partial unique index `<table>_created_by_slug_unique`
 * BEFORE dispatching to `ForkService::forkX(..., explicit: false)`.
 * Pre-MT-176, the dispatcher always created with `slug = Str::slug($source->name)`;
 * if the user already owned an unrelated same-named repo, the insert
 * raised SQLSTATE 23505 and 500'd the calling controller.
 *
 * After MT-176: the user's existing repo is left untouched; the implicit
 * fork lands with a numerically suffixed slug (`same-name-2`,
 * `same-name-3`, …). Display name stays as `$source->name` — only the
 * URL slug differs.
 */
class ImplicitForkSlugCollisionTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    private function forkService(): ForkService
    {
        return app(ForkService::class);
    }

    private function autoForkService(): AutoForkService
    {
        return app(AutoForkService::class);
    }

    /**
     * Build a minimal program with one day referencing one workout
     * commit. Sufficient input for `forkProgram` → `copyDayTree` to
     * walk into `findOrCreateImplicitForkedWorkout` for the
     * referenced workout.
     */
    private function makeProgramWithWorkoutDay(User $owner, WorkoutCommit $workoutCommit): Program
    {
        $program = $this->makeProgram($owner, 'public');
        $programCommit = $this->makeProgramCommit($program);
        $day = $programCommit->days()->create([
            'uuid' => (string) Str::uuid(),
            'day_index' => 0,
            'is_rest_day' => false,
        ]);
        $day->items()->create([
            'uuid' => (string) Str::uuid(),
            'workout_commit_id' => $workoutCommit->id,
        ]);
        return $program;
    }

    // ── F.3.1 program-fork repro for MT-176 ────────────────────────────

    public function test_program_fork_succeeds_when_user_owns_unrelated_same_named_workout(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Bob already owns "Same Name" — slug `same-name`. NOT a fork
        // of Alice's workout — independent content, same display name.
        $bobsOriginal = $this->makeWorkout($bob, 'public', true, 'Same Name');
        $this->makeWorkoutCommit($bobsOriginal);

        // Alice owns "Same Name" too (totally unrelated) and a program
        // whose day references it.
        $alicesWorkout = $this->makeWorkout($alice, 'public', true, 'Same Name');
        $alicesWorkoutCommit = $this->makeWorkoutCommit($alicesWorkout);
        $alicesProgram = $this->makeProgramWithWorkoutDay($alice, $alicesWorkoutCommit);

        // The fork must succeed (pre-MT-176 fix this 500'd on the
        // partial unique index `workouts_created_by_slug_unique`).
        $programFork = $this->forkService()->forkProgram($alicesProgram, $bob->id, explicit: true);

        // Bob now has TWO workouts: his own untouched "Same Name" and
        // the implicit fork of Alice's, with a suffixed slug.
        $bobsWorkouts = Workout::where('created_by', $bob->id)
            ->orderBy('id')
            ->get();

        $this->assertCount(2, $bobsWorkouts, 'Bob should now own his original + the implicit fork.');
        $this->assertSame($bobsOriginal->id, $bobsWorkouts[0]->id);
        $this->assertSame('same-name', $bobsWorkouts[0]->slug);
        $this->assertNull($bobsWorkouts[0]->forked_origin_id, "Bob's original is untouched.");

        $this->assertSame($alicesWorkout->id, $bobsWorkouts[1]->forked_origin_id);
        $this->assertSame('same-name-2', $bobsWorkouts[1]->slug);
        $this->assertSame('Same Name', $bobsWorkouts[1]->name, 'Display name preserved.');
        $this->assertFalse((bool) $bobsWorkouts[1]->is_library, 'Implicit fork stays hidden.');

        // The program fork's day item references the implicit fork's tip.
        $programForkRoot = ProgramCommit::where('program_id', $programFork->id)->firstOrFail();
        $forkedItem = $programForkRoot->days()->first()->items()->first();
        $referencedWorkoutId = WorkoutCommit::findOrFail($forkedItem->workout_commit_id)->workout_id;
        $this->assertSame($bobsWorkouts[1]->id, $referencedWorkoutId);
    }

    // ── F.3.2 bundle implicit-fork ─────────────────────────────────────

    public function test_implicit_bundle_fork_succeeds_with_slug_collision(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $bobsOriginal = $this->makeBundle($bob, 'public', true, 'Same Bundle');
        $alicesBundle = $this->makeBundle($alice, 'public', true, 'Same Bundle');

        $fork = $this->forkService()->findOrCreateImplicitFork($alicesBundle, $bob->id);

        $this->assertInstanceOf(ExerciseBundle::class, $fork);
        $this->assertSame($alicesBundle->id, $fork->forked_origin_id);
        $this->assertSame('same-bundle-2', $fork->slug);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertFalse((bool) $fork->is_library);

        // Bob's original bundle untouched.
        $bobsOriginal->refresh();
        $this->assertSame('same-bundle', $bobsOriginal->slug);
    }

    // ── F.3.3 exercise implicit-fork via buildExerciseForkMap ──────────

    public function test_implicit_exercise_fork_succeeds_with_slug_collision(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $bobsBench = $this->makeExercise($bob, 'public', true, 'Bench Press');
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $map = [];
        $this->autoForkService()->buildExerciseForkMap([$alicesBench->id], $bob->id, $map);

        $this->assertArrayHasKey($alicesBench->id, $map);
        $forkedId = $map[$alicesBench->id];
        $this->assertNotSame($alicesBench->id, $forkedId, 'A new fork must be created.');

        $forkedExercise = Exercise::findOrFail($forkedId);
        $this->assertSame('bench-press-2', $forkedExercise->slug);
        $this->assertSame($alicesBench->id, $forkedExercise->forked_origin_id);
        $this->assertFalse((bool) $forkedExercise->is_library);

        $bobsBench->refresh();
        $this->assertSame('bench-press', $bobsBench->slug, "Bob's original exercise untouched.");
    }

    // ── F.3.4 existing fork is reused, no slug suffix burned ───────────

    public function test_existing_fork_is_reused_and_does_not_burn_a_slug_suffix(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Bob owns "Same Name" — slug `same-name`.
        $this->makeWorkout($bob, 'public', true, 'Same Name');
        // Alice's workout — Bob will implicit-fork this.
        $alicesWorkout = $this->makeWorkout($alice, 'public', true, 'Same Name');
        $alicesWorkoutCommit = $this->makeWorkoutCommit($alicesWorkout);

        // First implicit fork (program-fork path) — should land with
        // suffix -2.
        $alicesProgram = $this->makeProgramWithWorkoutDay($alice, $alicesWorkoutCommit);
        $this->forkService()->forkProgram($alicesProgram, $bob->id, explicit: true);

        $afterFirst = Workout::where('created_by', $bob->id)->count();

        // Second program fork referencing the same workout — must
        // dedupe via `findExistingFork` and reuse the existing fork.
        // No new row, no suffix counter advance.
        $alicesProgram2 = $this->makeProgramWithWorkoutDay($alice, $alicesWorkoutCommit);
        $this->forkService()->forkProgram($alicesProgram2, $bob->id, explicit: true);

        $afterSecond = Workout::where('created_by', $bob->id)->count();
        $this->assertSame($afterFirst, $afterSecond, 'No new workout row on second program fork.');

        // No `same-name-3` ghost row.
        $this->assertFalse(
            Workout::where('created_by', $bob->id)->where('slug', 'same-name-3')->exists(),
            'Reuse path must not advance the slug suffix counter.',
        );
    }

    // ── F.3.5 explicit-fork path remains hard-reject (FormRequest job) ──

    public function test_explicit_fork_does_not_pre_resolve_slug(): void
    {
        // The explicit Fork button goes through controllers → 422 on
        // collision via FormRequest (the UI surfaces a rename dialog).
        // The slug pre-resolution lives in AutoForkService and only
        // fires on the implicit auto-fork dispatch path. Direct calls
        // to `ForkService::forkExercise(..., explicit: true)` without
        // a name override therefore still raise the partial unique
        // index when a slug is taken — the controller layer is
        // responsible for catching this.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeExercise($bob, 'public', true, 'Bench Press');
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $this->expectException(\Illuminate\Database\QueryException::class);
        $this->forkService()->forkExercise($alicesBench, $bob->id, explicit: true);
    }

    // ── F.3.6 nextAvailableSlug pure helper ────────────────────────────

    public function test_next_available_slug_walks_suffixes_until_free(): void
    {
        $bob = User::factory()->create();
        $this->makeExercise($bob, 'public', true, 'Bench');           // slug: bench
        $this->makeExercise($bob, 'public', true, 'Bench (2)');       // slug: bench-2
        $this->makeExercise($bob, 'public', true, 'Bench (3)');       // slug: bench-3

        $next = $this->autoForkService()->nextAvailableSlug('bench', 'exercises', $bob->id);
        $this->assertSame('bench-4', $next);
    }

    public function test_next_available_slug_returns_base_when_free(): void
    {
        $bob = User::factory()->create();
        $next = $this->autoForkService()->nextAvailableSlug('totally-fresh', 'workouts', $bob->id);
        $this->assertSame('totally-fresh', $next);
    }

    public function test_next_available_slug_scoped_per_user(): void
    {
        // Slug uniqueness is `(created_by, slug)` — a slug taken by
        // another user does not conflict.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeExercise($alice, 'public', true, 'Bench');

        $next = $this->autoForkService()->nextAvailableSlug('bench', 'exercises', $bob->id);
        $this->assertSame('bench', $next, 'Slug taken by another user does not block.');
    }
}
