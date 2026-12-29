<?php

namespace Tests\Feature\ActivePrograms;

use App\Models\Exercise;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\UserActiveProgram;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase H.4.2 — active-program auto-fork invariant.
 *
 * `ActiveProgramController::store` auto-forks a cross-owner
 * `program_commit_id` via `AutoForkService::findOrCreateImplicitFork`
 * (which calls `ForkService::forkProgram` — recursive fork of the
 * program, its workouts, and their exercises). The stored
 * `user_active_programs.program_commit_id` always references a
 * program the caller owns.
 *
 * Also covers H.4.4 decision-8 dedupe: activating Alice's program
 * (implicit-forks every referenced workout + exercise) and then
 * separately logging one of those workouts at the origin commit must
 * reuse the already-landed forks rather than producing shadow
 * duplicates.
 */
class ActivateCrossOwnerAutoForkTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    private function withIdempotencyKey(): static
    {
        return $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()]);
    }

    private function blockTypeId(string $name = 'straight_set'): int
    {
        return \App\Models\BlockType::where('name', $name)->firstOrFail()->id;
    }

    /**
     * Seed an owned public workout via the store endpoint. Returns
     * [workout, rootCommit, exercise].
     */
    private function seedPublicWorkout(User $owner, string $exerciseName = 'Bench'): array
    {
        $exercise = $this->makeExercise($owner, 'public', true, $exerciseName);
        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('workout'), [
                'name' => 'Seed Workout ' . Str::uuid(),
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'blocks' => [[
                    'block_type_id' => $this->blockTypeId(),
                    'order_index' => 0,
                    'sets' => 3,
                    'rest_after_round_seconds' => 90,
                    'exercises' => [[
                        'exercise_id' => $exercise->id,
                        'order_index' => 0,
                        'target_rep_range_min' => 8,
                        'target_rep_range_max' => 12,
                    ]],
                ]],
            ]);
        $response->assertStatus(201);
        $workout = Workout::findOrFail($response->json('data.id'));
        $commit = WorkoutCommit::where('workout_id', $workout->id)->firstOrFail();
        return [$workout, $commit, $exercise];
    }

    /**
     * Seed a public program that references one public workout (with
     * one public exercise). Returns [program, rootCommit, workout,
     * workoutCommit, exercise].
     */
    private function seedPublicProgram(User $owner): array
    {
        [$workout, $workoutCommit, $exercise] = $this->seedPublicWorkout($owner, 'Bench ' . Str::uuid());

        $response = $this->actingAs($owner)
            ->withIdempotencyKey()
            ->postJson($this->authedRepoCollectionUrl('program'), [
                'name' => 'Seed Program ' . Str::uuid(),
                'description' => 'Seeded.',
                'visibility_type_id' => $this->visibilityId('public'),
                'commit_name' => 'Initial',
                'commit_message' => 'Root.',
                'days' => [[
                    'day_index' => 0,
                    'is_rest_day' => false,
                    'items' => [
                        ['workout_commit_id' => $workoutCommit->id],
                    ],
                ]],
            ]);
        $response->assertStatus(201);
        $program = Program::findOrFail($response->json('data.id'));
        $programCommit = ProgramCommit::where('program_id', $program->id)->firstOrFail();
        return [$program, $programCommit, $workout, $workoutCommit, $exercise];
    }

    // ── 1. ACTIVATE AUTO-FORKS cross-owner program (recursive) ──────────

    public function test_activate_auto_forks_cross_owner_program(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        [$alicesProgram, $alicesProgramCommit, $alicesWorkout, , $alicesBench] = $this->seedPublicProgram($alice);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $alicesProgramCommit->id,
                'start_date' => '2026-04-05',
            ]);
        $response->assertStatus(201);

        $activeProgram = UserActiveProgram::findOrFail($response->json('data.id'));

        // Remapped to Bob's fork's tip commit.
        $this->assertNotSame($alicesProgramCommit->id, $activeProgram->program_commit_id);
        $forkTip = ProgramCommit::findOrFail($activeProgram->program_commit_id);
        $bobsProgramFork = Program::findOrFail($forkTip->program_id);
        $this->assertSame($alicesProgram->id, $bobsProgramFork->forked_origin_id);
        $this->assertSame($bob->id, $bobsProgramFork->created_by);
        $this->assertFalse((bool) $bobsProgramFork->is_library);

        // Recursive workout fork landed.
        $bobsWorkoutFork = Workout::where('forked_origin_id', $alicesWorkout->id)
            ->where('created_by', $bob->id)
            ->first();
        $this->assertNotNull($bobsWorkoutFork, 'Program fork must recursively fork referenced workouts.');

        // Recursive exercise fork landed.
        $bobsBenchFork = Exercise::where('forked_origin_id', $alicesBench->id)
            ->where('created_by', $bob->id)
            ->first();
        $this->assertNotNull($bobsBenchFork, 'Program fork must recursively fork workouts exercises.');
    }

    // ── 2. OWN PROGRAM activate passes through unchanged ────────────────

    public function test_activate_own_program_passes_through(): void
    {
        $bob = User::factory()->create();
        [, $bobsProgramCommit] = $this->seedPublicProgram($bob);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $bobsProgramCommit->id,
                'start_date' => '2026-04-05',
            ]);
        $response->assertStatus(201);

        $activeProgram = UserActiveProgram::findOrFail($response->json('data.id'));
        $this->assertSame($bobsProgramCommit->id, $activeProgram->program_commit_id, 'Owned commit must not auto-fork.');
    }

    // ── 3. DEDUPE across activate + log (decision 8 regression) ─────────

    public function test_activate_then_log_reuses_workout_fork(): void
    {
        // Bob activates Alice's program → implicit-forks program +
        // workout + exercise. Then Bob logs the SAME workout directly
        // (cites Alice's original workout_commit_id). The log auto-fork
        // must REUSE the workout fork the program-activation already
        // created — no second fork.
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        [, $alicesProgramCommit, $alicesWorkout, $alicesWorkoutCommit, $alicesBench] = $this->seedPublicProgram($alice);

        // Activate Alice's program.
        $activateResp = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $alicesProgramCommit->id,
                'start_date' => '2026-04-05',
            ]);
        $activateResp->assertStatus(201);

        $bobsWorkoutForksAfterActivate = Workout::where('forked_origin_id', $alicesWorkout->id)
            ->where('created_by', $bob->id)
            ->count();
        $this->assertSame(1, $bobsWorkoutForksAfterActivate);

        // Log Alice's workout_commit_id directly (as if Bob hit the
        // original commit via some other flow before realising it was
        // already forked).
        $logResp = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'workout_commit_id' => $alicesWorkoutCommit->id,
                'performed_at' => '2026-04-06 10:00:00',
            ]);
        $logResp->assertStatus(201);

        // Still only ONE workout fork and ONE exercise fork.
        $bobsWorkoutForksAfterLog = Workout::where('forked_origin_id', $alicesWorkout->id)
            ->where('created_by', $bob->id)
            ->count();
        $this->assertSame(1, $bobsWorkoutForksAfterLog, 'Log must reuse the fork created by activate.');

        $bobsBenchForks = Exercise::where('forked_origin_id', $alicesBench->id)
            ->where('created_by', $bob->id)
            ->count();
        $this->assertSame(1, $bobsBenchForks, 'Exercise fork must not duplicate.');

        // The log's workout_commit_id points at the same fork's tip
        // that the active program's item is pinned to.
        $log = WorkoutLog::where('user_id', $bob->id)->firstOrFail();
        $forkTip = WorkoutCommit::findOrFail($log->workout_commit_id);
        $this->assertSame($bob->id, Workout::findOrFail($forkTip->workout_id)->created_by);
    }
}
