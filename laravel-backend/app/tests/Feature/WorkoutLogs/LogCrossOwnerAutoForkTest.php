<?php

namespace Tests\Feature\WorkoutLogs;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase H.4.1 — workout-log auto-fork invariant.
 *
 * `WorkoutLogController::store` (+ update) runs an auto-fork pre-flight
 * inside the create transaction: any cross-owner `workout_commit_id`
 * or per-log `exercise_id` is replaced with the caller's fork of the
 * origin before the log rows land. Logged workouts and their exercise
 * entries therefore always reference assets the log's author owns.
 *
 * Backend-boundary regression: without the pre-flight, logging
 * Alice's public workout would store a cross-owner `workout_commit_id`,
 * which subsequently blows up stats (owner-scoped queries miss it)
 * and breaks any reasoning that assumes "every workout_log row
 * references a workout the log's user owns."
 */
class LogCrossOwnerAutoForkTest extends TestCase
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
     * Seed an owned public workout with one block + one exercise via
     * the store endpoint. Returns [workout, rootCommit, exercise].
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

    // ── 1. CROSS-OWNER workout_commit_id auto-forks on log ──────────────

    public function test_log_auto_forks_cross_owner_workout_commit(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        [$alicesWorkout, $alicesCommit, $alicesBench] = $this->seedPublicWorkout($alice, 'Alices Bench');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'workout_commit_id' => $alicesCommit->id,
                'performed_at' => '2026-04-05 10:00:00',
                'notes' => 'Tried Alices workout.',
            ]);
        $response->assertStatus(201);

        $log = WorkoutLog::findOrFail($response->json('data.id'));

        // The log references a DIFFERENT commit — the tip of Bob's fork
        // of Alice's workout.
        $this->assertNotSame($alicesCommit->id, $log->workout_commit_id);
        $forkTip = WorkoutCommit::findOrFail($log->workout_commit_id);
        $bobsWorkoutFork = Workout::findOrFail($forkTip->workout_id);
        $this->assertSame($alicesWorkout->id, $bobsWorkoutFork->forked_origin_id);
        $this->assertSame($bob->id, $bobsWorkoutFork->created_by);
        $this->assertFalse((bool) $bobsWorkoutFork->is_library, 'Auto-fork must be implicit.');

        // Recursive exercise fork — Bob's library now has an implicit
        // fork of Alice's bench (inside the forked workout's commit).
        $bobsBenchFork = Exercise::where('forked_origin_id', $alicesBench->id)
            ->where('created_by', $bob->id)
            ->first();
        $this->assertNotNull($bobsBenchFork);
    }

    // ── 2. CROSS-OWNER per-log exercise_id auto-forks ───────────────────

    public function test_log_auto_forks_cross_owner_per_log_exercise_ids(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // A "logged extra exercise" scenario: Bob logs a session
        // referencing Alice's public bench directly (no workout
        // commit). The exercise row must remap to Bob's fork.
        $alicesBench = $this->makeExercise($alice, 'public', true, 'Alices Bench');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
                'exercises' => [
                    ['exercise_id' => $alicesBench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                    ['exercise_id' => $alicesBench->id, 'order_index' => 0, 'set_index' => 2, 'reps' => 5, 'weight' => 105],
                ],
            ]);
        $response->assertStatus(201);

        $log = WorkoutLog::findOrFail($response->json('data.id'));
        $exerciseLogIds = $log->exerciseLogs()->pluck('exercise_id')->unique()->values();
        $this->assertCount(1, $exerciseLogIds, 'Both sets must point at the same fork.');
        $this->assertNotSame($alicesBench->id, $exerciseLogIds[0]);
        $fork = Exercise::findOrFail($exerciseLogIds[0]);
        $this->assertSame($bob->id, $fork->created_by);
        $this->assertSame($alicesBench->id, $fork->forked_origin_id);
    }

    // ── 3. DEDUPE ACROSS workout fork + log-level exercises ─────────────

    public function test_log_with_cross_owner_workout_and_exercise_shares_one_fork(): void
    {
        // When Bob logs Alice's workout AND separately records a set
        // for Alice's exercise, there must be only ONE implicit fork
        // of the exercise — the workout-level fork's shared map feeds
        // the log-level remap.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [, $alicesCommit, $alicesBench] = $this->seedPublicWorkout($alice, 'Alices Bench');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'workout_commit_id' => $alicesCommit->id,
                'performed_at' => '2026-04-05 10:00:00',
                'exercises' => [
                    ['exercise_id' => $alicesBench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                ],
            ]);
        $response->assertStatus(201);

        $bobsBenchForks = Exercise::where('forked_origin_id', $alicesBench->id)
            ->where('created_by', $bob->id)
            ->get();
        $this->assertCount(1, $bobsBenchForks, 'Workout-level + log-level refs must share one fork.');
    }

    // ── 4. LOG UPDATE auto-forks a new cross-owner workout_commit_id ────

    public function test_log_update_auto_forks_new_cross_owner_workout_commit(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        [, $alicesCommit, ] = $this->seedPublicWorkout($alice, 'Alices Bench');

        // Bob starts with a bare log (no workout commit).
        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
            ]);
        $response->assertStatus(201);
        $logId = $response->json('data.id');
        $logUserIndex = $response->json('data.user_log_index');

        // Bob updates it to link Alice's cross-owner commit — auto-fork
        // fires on the update path too.
        $updateResp = $this->actingAs($bob)
            ->putJson("/workout-logs/{$logUserIndex}", [
                'workout_commit_id' => $alicesCommit->id,
            ]);
        $updateResp->assertOk();

        $log = WorkoutLog::findOrFail($logId);
        $this->assertNotSame($alicesCommit->id, $log->workout_commit_id);
        $forkTip = WorkoutCommit::findOrFail($log->workout_commit_id);
        $this->assertSame($bob->id, Workout::findOrFail($forkTip->workout_id)->created_by);
    }

    // ── 5. OWN WORKOUT passes through unchanged ─────────────────────────

    public function test_log_with_own_workout_commit_passes_through(): void
    {
        $bob = User::factory()->create();
        [, $bobsCommit, ] = $this->seedPublicWorkout($bob, 'Bobs Bench');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'workout_commit_id' => $bobsCommit->id,
                'performed_at' => '2026-04-05 10:00:00',
            ]);
        $response->assertStatus(201);

        $log = WorkoutLog::findOrFail($response->json('data.id'));
        $this->assertSame($bobsCommit->id, $log->workout_commit_id, 'Owned commit must not auto-fork.');
    }
}
