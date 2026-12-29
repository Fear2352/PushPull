<?php

namespace Tests\Feature\Vcs;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Services\ForkService;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase H.2 — fork dedupe invariant (broadened 2026-04-24).
 *
 * `ForkService::findOrCreateImplicitFork` returns the caller's existing
 * fork of a cross-owner asset when one exists (explicit OR implicit),
 * and otherwise creates a fresh implicit fork (`is_library = false`).
 * The dedupe key is `(forked_origin_id, created_by)` scoped to
 * non-soft-deleted rows. Enforcement layers:
 *
 * 1. Service-level SELECT before fork (common path — no race).
 * 2. DB-level partial unique index `<table>_implicit_fork_unique`
 *    (scoped to `is_library = false`) catches the race between two
 *    concurrent implicit-fork inserts.
 *
 * The public Fork button is NOT routed through `findOrCreateImplicitFork`
 * — it calls `forkX(..., explicit: true)` directly, which creates a
 * fresh library copy on every click. The broadened dedupe only affects
 * the auto-fork path (picker pick-through in H.6/H.7, commit-service
 * auto-fork in H.3, log + activate auto-fork in H.4): if the user
 * already has an explicit fork of the cross-owner source, the
 * auto-fork path reuses it rather than creating a shadow implicit
 * fork that would bloat the user's library AND collide on the R2 slug
 * unique index.
 */
class ImplicitForkDedupeTest extends TestCase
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

    // ── EXERCISE DEDUPE ─────────────────────────────────────────────────

    public function test_sequential_implicit_forks_by_same_user_return_same_fork(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $forkA = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);
        $forkB = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);

        $this->assertSame($forkA->id, $forkB->id);
        $this->assertSame(
            1,
            Exercise::where('forked_origin_id', $exercise->id)
                ->where('created_by', $bob->id)
                ->where('is_library', false)
                ->count(),
            'Dedupe must yield exactly one implicit fork row for (origin, user).',
        );
        $this->assertFalse($forkA->is_library);
        $this->assertTrue($forkA->is_forked);
        $this->assertSame($exercise->id, $forkA->forked_origin_id);
    }

    public function test_implicit_forks_by_different_users_are_independent(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $carol = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $bobFork = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);
        $carolFork = $this->forkService()->findOrCreateImplicitFork($exercise, $carol->id);

        $this->assertNotSame($bobFork->id, $carolFork->id);
        $this->assertSame($bob->id, $bobFork->created_by);
        $this->assertSame($carol->id, $carolFork->created_by);
    }

    public function test_implicit_then_explicit_fork_yields_two_forks(): void
    {
        // Implicit auto-fork first, then the user clicks the public
        // Fork button — the latter goes through `forkExercise(..., explicit: true)`
        // directly, NOT through `findOrCreateImplicitFork`. Public Fork
        // always creates a fresh copy per decision 3 ("repeated Fork
        // button clicks remain independent"). The `name:` override
        // matches the real UI's rename-on-collision flow for the R2
        // slug unique index.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench');

        $implicit = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);
        $explicit = $this->forkService()->forkExercise(
            $exercise,
            $bob->id,
            explicit: true,
            name: 'Bench (library copy)',
        );

        $this->assertNotSame($implicit->id, $explicit->id);
        $this->assertFalse($implicit->is_library);
        $this->assertTrue($explicit->is_library);
        $this->assertSame(
            2,
            Exercise::where('forked_origin_id', $exercise->id)
                ->where('created_by', $bob->id)
                ->count(),
        );
    }

    public function test_find_or_create_returns_existing_explicit_fork(): void
    {
        // Broadened dedupe (ratified 2026-04-24): if the user already
        // has an explicit fork of the source, the auto-fork path reuses
        // it rather than inserting a shadow implicit. This avoids the
        // slug-collision footgun AND keeps the user's library lean when
        // they pick a Public asset they've already forked.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Squat');

        $explicit = $this->forkService()->forkExercise($exercise, $bob->id, explicit: true);
        $reused = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);

        $this->assertSame($explicit->id, $reused->id);
        $this->assertTrue($reused->is_library);
        $this->assertSame(
            1,
            Exercise::where('forked_origin_id', $exercise->id)
                ->where('created_by', $bob->id)
                ->count(),
            'No shadow implicit fork — the existing explicit is reused.',
        );
    }

    public function test_repeated_explicit_forks_by_same_user_are_never_deduped(): void
    {
        // Public Fork button behaviour: each click is a distinct intent
        // to own another copy. Phase H.2 must not break this. Each
        // explicit fork is named distinctly to avoid slug collision
        // (the UI rename flow handles this in production).
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Deadlift');

        $forkA = $this->forkService()->forkExercise(
            $exercise,
            $bob->id,
            explicit: true,
            name: 'Deadlift (copy 1)',
        );
        $forkB = $this->forkService()->forkExercise(
            $exercise,
            $bob->id,
            explicit: true,
            name: 'Deadlift (copy 2)',
        );

        $this->assertNotSame($forkA->id, $forkB->id);
        $this->assertSame(
            2,
            Exercise::where('forked_origin_id', $exercise->id)
                ->where('created_by', $bob->id)
                ->where('is_library', true)
                ->count(),
        );
    }

    public function test_partial_unique_index_blocks_duplicate_implicit_fork_insert(): void
    {
        // Proves the DB-level race-protection invariant: even if the
        // service-layer SELECT is bypassed, a second INSERT with the
        // same (origin, user) when is_library=false raises SQLSTATE
        // 23505. `findOrCreateImplicitFork` catches that exact code
        // and re-reads the winner — exercised implicitly by the
        // sequential tests above.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);

        $privateVisibilityId = VisibilityType::where('name', 'private')->firstOrFail()->id;

        $this->expectException(QueryException::class);
        Exercise::create([
            'name' => 'Shadow duplicate',
            'created_by' => $bob->id,
            'visibility_type_id' => $privateVisibilityId,
            'is_forked' => true,
            'forked_origin_id' => $exercise->id,
            'is_library' => false,
        ]);
    }

    public function test_soft_deleted_implicit_fork_does_not_block_regeneration(): void
    {
        // If the user soft-deletes their hidden fork, a later
        // cross-owner pick must produce a fresh implicit fork — the
        // partial unique index filters on `deleted_at IS NULL` so the
        // DB allows it.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $first = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);
        $first->delete();

        $second = $this->forkService()->findOrCreateImplicitFork($exercise, $bob->id);

        $this->assertNotSame($first->id, $second->id);
        $this->assertTrue($first->fresh()->trashed());
        $this->assertFalse($second->trashed());
    }

    // ── BUNDLE / WORKOUT / PROGRAM DEDUPE ──────────────────────────────

    public function test_bundle_implicit_fork_dedupes(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');
        $this->makeBundleCommit($bundle);

        $forkA = $this->forkService()->findOrCreateImplicitFork($bundle, $bob->id);
        $forkB = $this->forkService()->findOrCreateImplicitFork($bundle, $bob->id);

        $this->assertSame($forkA->id, $forkB->id);
        $this->assertSame(
            1,
            ExerciseBundle::where('forked_origin_id', $bundle->id)
                ->where('created_by', $bob->id)
                ->where('is_library', false)
                ->count(),
        );
    }

    public function test_workout_implicit_fork_dedupes(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $this->makeWorkoutCommit($workout);

        $forkA = $this->forkService()->findOrCreateImplicitFork($workout, $bob->id);
        $forkB = $this->forkService()->findOrCreateImplicitFork($workout, $bob->id);

        $this->assertSame($forkA->id, $forkB->id);
        $this->assertSame(
            1,
            Workout::where('forked_origin_id', $workout->id)
                ->where('created_by', $bob->id)
                ->where('is_library', false)
                ->count(),
        );
    }

    public function test_program_implicit_fork_dedupes(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $workoutCommit = $this->makeWorkoutCommit($workout);
        $program = $this->makeProgram($alice, 'public');
        $programCommit = $this->makeProgramCommit($program);
        // Minimal program-commit tree so forkProgram has something to copy.
        $programCommit->days()->create([
            'uuid' => (string) Str::uuid(),
            'day_index' => 0,
            'is_rest_day' => false,
        ]);

        $forkA = $this->forkService()->findOrCreateImplicitFork($program, $bob->id);
        $forkB = $this->forkService()->findOrCreateImplicitFork($program, $bob->id);

        $this->assertSame($forkA->id, $forkB->id);
        $this->assertSame(
            1,
            Program::where('forked_origin_id', $program->id)
                ->where('created_by', $bob->id)
                ->where('is_library', false)
                ->count(),
        );
    }

    // ── buildExerciseForkMap INTEGRATION (dedupe across calls) ─────────

    public function test_workout_fork_reuses_existing_explicit_exercise_fork(): void
    {
        // Explicit-fork variant of the broadened dedupe: if the user
        // has already explicit-forked Bench (through the public Fork
        // button), and later forks a workout that references Bench,
        // the workout fork must remap exercise_id to the existing
        // explicit fork's id — not create a shadow implicit.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $bobsExplicitBench = $this->forkService()->forkExercise($bench, $bob->id, explicit: true);

        $workout = $this->makeWorkout($alice, 'public');
        $workoutCommit = $this->makeWorkoutCommit($workout);
        $block = $workoutCommit->blocks()->create([
            'uuid' => (string) Str::uuid(),
            'block_type_id' => \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id,
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);
        $block->exercises()->create([
            'uuid' => (string) Str::uuid(),
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);

        $workoutFork = $this->forkService()->forkWorkout(
            $workout,
            $bob->id,
            explicit: true,
            name: 'Push Day (library copy)',
        );

        $forkRoot = WorkoutCommit::where('workout_id', $workoutFork->id)->firstOrFail();
        $forkExerciseId = $forkRoot->blocks()->first()->exercises()->first()->exercise_id;

        $this->assertSame(
            $bobsExplicitBench->id,
            $forkExerciseId,
            'Broadened dedupe: workout fork must reuse the existing explicit exercise fork.',
        );
        $this->assertSame(
            1,
            Exercise::where('forked_origin_id', $bench->id)
                ->where('created_by', $bob->id)
                ->count(),
            'No shadow implicit fork created.',
        );
    }

    public function test_workout_fork_reuses_existing_implicit_exercise_fork(): void
    {
        // Alice owns Bench. Bob implicit-forks Bench directly (e.g.
        // through a future cross-owner exercise pick — H.3). Then
        // Bob forks Alice's workout (which references Bench); the
        // workout fork must reuse Bob's existing implicit Bench fork,
        // not create a second one.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $existingFork = $this->forkService()->findOrCreateImplicitFork($bench, $bob->id);

        $workout = $this->makeWorkout($alice, 'public');
        $workoutCommit = $this->makeWorkoutCommit($workout);
        $block = $workoutCommit->blocks()->create([
            'uuid' => (string) Str::uuid(),
            'block_type_id' => \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id,
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);
        $block->exercises()->create([
            'uuid' => (string) Str::uuid(),
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);

        $workoutFork = $this->forkService()->forkWorkout($workout, $bob->id, explicit: true);

        $forkRoot = WorkoutCommit::where('workout_id', $workoutFork->id)->firstOrFail();
        $forkExerciseId = $forkRoot->blocks()->first()->exercises()->first()->exercise_id;

        // The fork's referenced exercise must be the pre-existing
        // implicit fork, not a fresh one.
        $this->assertSame($existingFork->id, $forkExerciseId);
        $this->assertSame(
            1,
            Exercise::where('forked_origin_id', $bench->id)
                ->where('created_by', $bob->id)
                ->count(),
            'Dedupe across calls: only one implicit fork of Bench exists for Bob.',
        );
    }

    public function test_program_fork_reuses_existing_implicit_workout_fork(): void
    {
        // Same shape, one level up: Bob implicit-forks Alice's workout
        // first, then forks Alice's program (which references the same
        // workout). The program fork must reuse Bob's existing implicit
        // workout fork, not create a second.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $workoutCommit = $this->makeWorkoutCommit($workout);

        $existingWorkoutFork = $this->forkService()->findOrCreateImplicitFork($workout, $bob->id);
        // Give the pre-existing fork a matching commit so forkProgram's
        // re-lookup finds a tip.
        $this->makeWorkoutCommit($existingWorkoutFork, $bob);

        $program = $this->makeProgram($alice, 'public');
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

        $programFork = $this->forkService()->forkProgram($program, $bob->id, explicit: true);

        $forkRoot = ProgramCommit::where('program_id', $programFork->id)->firstOrFail();
        $forkedItem = $forkRoot->days()->first()->items()->first();
        $referencedWorkoutId = WorkoutCommit::findOrFail($forkedItem->workout_commit_id)->workout_id;

        $this->assertSame(
            $existingWorkoutFork->id,
            $referencedWorkoutId,
            'Program fork must reuse the existing implicit workout fork.',
        );
        $this->assertSame(
            1,
            Workout::where('forked_origin_id', $workout->id)
                ->where('created_by', $bob->id)
                ->count(),
        );
    }

    public function test_find_or_create_rejects_unsupported_model(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->forkService()->findOrCreateImplicitFork(new VisibilityType(['id' => 1]), 1);
    }
}
