<?php

namespace Tests\Feature\WorkoutLogs;

use App\Models\User;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for the nested exercise-log routes:
 * - POST   /workout-logs/{log}/exercises               — add one or more sets
 * - PUT    /workout-logs/{log}/exercises/{exerciseLog} — update a single set
 * - DELETE /workout-logs/{log}/exercises/{exerciseLog} — delete a single set
 *
 * Access control follows the parent log: the WorkoutLogPolicy::update
 * check is delegated via Gate::allows('update', $log). Other users' logs
 * 404. Mismatched parent/child URL (child belongs to a different log)
 * also 404 — cross-log access must not be possible via URL manipulation.
 */
class ExerciseLogTest extends TestCase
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

    private function makeLog(User $user): WorkoutLog
    {
        return WorkoutLog::create([
            'user_id' => $user->id,
            'workout_commit_id' => null,
            'performed_at' => '2026-04-05 10:00:00',
        ]);
    }

    // ── STORE ────────────────────────────────────────────────────────────

    public function test_owner_can_add_exercise_logs_to_own_log(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $log = $this->makeLog($alice);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson("/workout-logs/{$log->user_log_index}/exercises", [
                'exercises' => [
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 2, 'reps' => 5, 'weight' => 105, 'rir' => 2],
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonCount(2, 'data');
        $this->assertSame(2, WorkoutExerciseLog::where('workout_log_id', $log->id)->count());
    }

    public function test_store_returns_results_sorted_by_order_and_set_index(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);

        // Send out-of-order — controller's response sort should reorder.
        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson("/workout-logs/{$log->user_log_index}/exercises", [
                'exercises' => [
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 3, 'reps' => 5, 'weight' => 100],
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 2, 'reps' => 5, 'weight' => 100],
                ],
            ]);

        $response->assertStatus(201);
        $sets = collect($response->json('data'))->pluck('set_index')->all();
        $this->assertSame([1, 2, 3], $sets);
    }

    public function test_store_validates_exercises_array_required(): void
    {
        $alice = User::factory()->create();
        $log = $this->makeLog($alice);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson("/workout-logs/{$log->user_log_index}/exercises", []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['exercises']);
    }

    public function test_store_validates_required_set_fields(): void
    {
        $alice = User::factory()->create();
        $log = $this->makeLog($alice);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson("/workout-logs/{$log->user_log_index}/exercises", [
                'exercises' => [['exercise_id' => 1]], // missing everything else
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors([
            'exercises.0.order_index',
            'exercises.0.set_index',
            'exercises.0.reps',
            'exercises.0.weight',
        ]);
    }

    public function test_store_to_other_users_log_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson("/workout-logs/{$log->user_log_index}/exercises", [
                'exercises' => [
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                ],
            ]);

        $response->assertStatus(404);
    }

    public function test_store_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);

        $response = $this->actingAs($alice)->postJson("/workout-logs/{$log->user_log_index}/exercises", [
            'exercises' => [
                ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
            ],
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    // ── UPDATE ───────────────────────────────────────────────────────────

    public function test_owner_can_update_a_single_exercise_log(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);
        $exerciseLog = WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $response = $this->actingAs($alice)->putJson(
            "/workout-logs/{$log->user_log_index}/exercises/{$exerciseLog->id}",
            ['reps' => 6, 'weight' => 102.5]
        );

        $response->assertOk();
        $response->assertJsonPath('data.reps', 6);
        $response->assertJsonPath('data.weight', 102.5);
    }

    public function test_update_mismatched_parent_returns_404(): void
    {
        // Security: if the URL's {log} doesn't own the {exerciseLog},
        // must return 404. Prevents "walk the ID space" attacks.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $logA = $this->makeLog($alice);
        $logB = $this->makeLog($alice);
        $exerciseLog = WorkoutExerciseLog::create([
            'workout_log_id' => $logB->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $response = $this->actingAs($alice)->putJson(
            "/workout-logs/{$logA->user_log_index}/exercises/{$exerciseLog->id}",
            ['reps' => 99]
        );

        $response->assertStatus(404);
    }

    public function test_update_other_users_exercise_log_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);
        $exerciseLog = WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $response = $this->actingAs($bob)->putJson(
            "/workout-logs/{$log->user_log_index}/exercises/{$exerciseLog->id}",
            ['reps' => 99]
        );

        $response->assertStatus(404);
    }

    // ── DESTROY ──────────────────────────────────────────────────────────

    public function test_owner_can_delete_single_exercise_log(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $log = $this->makeLog($alice);
        $exerciseLog = WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $response = $this->actingAs($alice)->deleteJson(
            "/workout-logs/{$log->user_log_index}/exercises/{$exerciseLog->id}"
        );

        $response->assertNoContent();
        $this->assertDatabaseMissing('workout_exercise_logs', ['id' => $exerciseLog->id]);
        // Parent log must still exist.
        $this->assertDatabaseHas('workout_logs', ['id' => $log->id]);
    }

    public function test_destroy_mismatched_parent_returns_404(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $logA = $this->makeLog($alice);
        $logB = $this->makeLog($alice);
        $exerciseLog = WorkoutExerciseLog::create([
            'workout_log_id' => $logB->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $this->actingAs($alice)->deleteJson(
            "/workout-logs/{$logA->user_log_index}/exercises/{$exerciseLog->id}"
        )->assertStatus(404);
    }
}
