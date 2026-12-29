<?php

namespace Tests\Feature\WorkoutLogs;

use App\Models\User;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for workout-log CRUD:
 * - GET    /workout-logs                  — user-scoped, date/exercise filter, paginated
 * - POST   /workout-logs                  — create with optional inline exercises, idempotent
 * - GET    /workout-logs/{log}            — show with eager-loaded exerciseLogs
 * - PUT    /workout-logs/{log}            — metadata update (notes, rpe, performed_at)
 * - DELETE /workout-logs/{log}            — cascade delete via DB FK
 * - GET    /workout-logs/calendar         — daily counts in optional date range
 *
 * Gate contract: WorkoutLogPolicy returns true only when the log belongs
 * to the auth user. On denial, the controller 404s (not 403) so other
 * users' log IDs cannot be enumerated.
 */
class WorkoutLogTest extends TestCase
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

    /** Seed a bare workout-log row for the user (no inline sets). */
    private function makeLog(
        User $user,
        ?int $workoutCommitId = null,
        string $performedAt = '2026-04-05 10:00:00',
    ): WorkoutLog {
        return WorkoutLog::create([
            'user_id' => $user->id,
            'workout_commit_id' => $workoutCommitId,
            'performed_at' => $performedAt,
        ]);
    }

    // ── INDEX ────────────────────────────────────────────────────────────

    public function test_index_returns_only_current_users_logs(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-06 10:00:00');
        $this->makeLog($bob, performedAt: '2026-04-05 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $response->assertJsonPath('meta.total', 2);
    }

    public function test_index_ordered_by_performed_at_descending(): void
    {
        $alice = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-04-01 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-07 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-04 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs');

        $response->assertOk();
        $dates = collect($response->json('data'))->pluck('performed_at')->map(
            fn ($d) => substr($d, 0, 10)
        )->all();
        $this->assertSame(['2026-04-07', '2026-04-04', '2026-04-01'], $dates);
    }

    public function test_index_date_range_filter(): void
    {
        $alice = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-03-15 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-07 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-20 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs?from=2026-04-01&to=2026-04-10');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
    }

    public function test_index_exercise_id_filter_only_returns_logs_containing_that_exercise(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $squat = $this->makeExercise($alice, 'public', true, 'Squat');
        $benchLog = $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');
        $squatLog = $this->makeLog($alice, performedAt: '2026-04-06 10:00:00');

        WorkoutExerciseLog::create([
            'workout_log_id' => $benchLog->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);
        WorkoutExerciseLog::create([
            'workout_log_id' => $squatLog->id,
            'exercise_id' => $squat->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 140,
        ]);

        $response = $this->actingAs($alice)->getJson("/workout-logs?exercise_id={$bench->id}");

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.id', $benchLog->id);
    }

    public function test_index_unauthenticated_returns_401(): void
    {
        $this->getJson('/workout-logs')->assertStatus(401);
    }

    // ── STORE ────────────────────────────────────────────────────────────

    public function test_store_minimal_log(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
                'notes' => 'Solid session',
                'rpe' => 8,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.notes', 'Solid session');
        $response->assertJsonPath('data.rpe', 8);
        $this->assertDatabaseHas('workout_logs', [
            'user_id' => $alice->id,
            'notes' => 'Solid session',
            'rpe' => 8,
        ]);
    }

    public function test_store_with_inline_exercises_creates_exercise_logs(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
                'exercises' => [
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 1, 'reps' => 5, 'weight' => 100],
                    ['exercise_id' => $bench->id, 'order_index' => 0, 'set_index' => 2, 'reps' => 5, 'weight' => 105],
                ],
            ]);

        $response->assertStatus(201);
        $response->assertJsonCount(2, 'data.exercise_logs');
        $logId = $response->json('data.id');
        $this->assertSame(2, WorkoutExerciseLog::where('workout_log_id', $logId)->count());
    }

    public function test_store_with_20_exercises_uses_a_single_bulk_insert(): void
    {
        // Reaudit 1 L-BE2 regression: 20 inline exercises must hit the
        // database via a single INSERT (plus the parent WorkoutLog insert
        // + exercise validation queries), not 20 separate inserts.
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');

        $exercises = [];
        for ($set = 1; $set <= 20; $set++) {
            $exercises[] = [
                'exercise_id' => $bench->id,
                'order_index' => 0,
                'set_index' => $set,
                'reps' => 5,
                'weight' => 100,
            ];
        }

        $insertCount = 0;
        DB::listen(function ($query) use (&$insertCount) {
            if (stripos($query->sql, 'insert into "workout_exercise_logs"') === 0) {
                $insertCount++;
            }
        });

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
                'exercises' => $exercises,
            ]);

        $response->assertStatus(201);
        $this->assertSame(
            1,
            $insertCount,
            "Expected exactly 1 bulk insert into workout_exercise_logs, got {$insertCount}."
        );
    }

    public function test_store_with_workout_commit_id_links_to_commit(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'workout_commit_id' => $commit->id,
                'performed_at' => '2026-04-05 10:00:00',
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.workout_commit_id', $commit->id);
        $response->assertJsonPath('data.workout_commit.name', $commit->name);
    }

    public function test_store_validates_required_performed_at(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['performed_at']);
    }

    public function test_store_rejects_rpe_outside_1_10(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/workout-logs', [
                'performed_at' => '2026-04-05 10:00:00',
                'rpe' => 11,
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['rpe']);
    }

    public function test_store_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->postJson('/workout-logs', [
            'performed_at' => '2026-04-05 10:00:00',
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    public function test_store_unauthenticated_returns_401(): void
    {
        $this->withIdempotencyKey()->postJson('/workout-logs', [
            'performed_at' => '2026-04-05 10:00:00',
        ])->assertStatus(401);
    }

    // ── SHOW / UPDATE / DESTROY ──────────────────────────────────────────

    public function test_show_returns_own_log_with_exercise_entries(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench');
        $log = $this->makeLog($alice);
        WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'set_index' => 1,
            'reps' => 5,
            'weight' => 100,
        ]);

        $response = $this->actingAs($alice)->getJson("/workout-logs/{$log->user_log_index}");

        $response->assertOk();
        $response->assertJsonPath('data.id', $log->id);
        $response->assertJsonCount(1, 'data.exercise_logs');
    }

    public function test_show_returns_404_for_other_users_log(): void
    {
        // Security: 404 not 403 — don't leak existence of someone else's log ID.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $log = $this->makeLog($alice);

        $this->actingAs($bob)->getJson("/workout-logs/{$log->user_log_index}")->assertStatus(404);
    }

    public function test_update_metadata_fields(): void
    {
        $alice = User::factory()->create();
        $log = $this->makeLog($alice);

        $response = $this->actingAs($alice)->putJson("/workout-logs/{$log->user_log_index}", [
            'notes' => 'Changed notes',
            'rpe' => 9,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.notes', 'Changed notes');
        $response->assertJsonPath('data.rpe', 9);
    }

    public function test_update_other_users_log_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $log = $this->makeLog($alice);

        $this->actingAs($bob)->putJson("/workout-logs/{$log->user_log_index}", [
            'notes' => 'Hijacked',
        ])->assertStatus(404);
    }

    public function test_delete_own_log_cascades_to_exercise_logs(): void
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

        $response = $this->actingAs($alice)->deleteJson("/workout-logs/{$log->user_log_index}");

        $response->assertNoContent();
        $this->assertDatabaseMissing('workout_logs', ['id' => $log->id]);
        // DB-level cascade on workout_log_id FK.
        $this->assertDatabaseMissing('workout_exercise_logs', ['id' => $exerciseLog->id]);
    }

    public function test_delete_other_users_log_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $log = $this->makeLog($alice);

        $this->actingAs($bob)->deleteJson("/workout-logs/{$log->user_log_index}")->assertStatus(404);
        $this->assertDatabaseHas('workout_logs', ['id' => $log->id]);
    }

    // ── CALENDAR ─────────────────────────────────────────────────────────

    public function test_calendar_groups_logs_by_date(): void
    {
        $alice = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-05 18:00:00'); // same day, different time
        $this->makeLog($alice, performedAt: '2026-04-06 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs/calendar');

        $response->assertOk();
        $byDate = collect($response->json('data'))->keyBy('date');
        $this->assertSame(2, $byDate['2026-04-05']['count']);
        $this->assertSame(1, $byDate['2026-04-06']['count']);
    }

    public function test_calendar_respects_date_range(): void
    {
        $alice = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-03-20 10:00:00');
        $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs/calendar?from=2026-04-01&to=2026-04-30');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.date', '2026-04-05');
    }

    public function test_calendar_scoped_to_current_user(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $this->makeLog($alice, performedAt: '2026-04-05 10:00:00');
        $this->makeLog($bob, performedAt: '2026-04-05 10:00:00');
        $this->makeLog($bob, performedAt: '2026-04-06 10:00:00');

        $response = $this->actingAs($alice)->getJson('/workout-logs/calendar');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.count', 1);
    }

    public function test_calendar_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();
        $this->actingAs($alice)->getJson('/workout-logs/calendar')->assertStatus(403);
    }
}
