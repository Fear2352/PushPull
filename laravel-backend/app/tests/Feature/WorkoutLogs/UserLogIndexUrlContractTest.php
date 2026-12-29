<?php

namespace Tests\Feature\WorkoutLogs;

use App\Models\User;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase B regression coverage for log_user_index.md — the URL contract
 * change from global `workout_logs.id` to per-user `user_log_index`.
 *
 * Three contracts pinned here:
 *
 *  1. Cross-user collision: alice/log #1 ≠ bob/log #1 (different DB
 *     rows, both addressable as `/workout-logs/1` from each account).
 *  2. Out-of-range: missing index resolves to 404 (not 403; not 500).
 *  3. Ownership preservation: alice's log #1 is NEVER served to bob,
 *     regardless of either user's index — the URL is per-user.
 */
class UserLogIndexUrlContractTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    public function test_cross_user_index_one_resolves_to_each_users_own_log(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $aliceLog = WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => '2026-04-05 10:00:00',
            'notes' => 'alice-1',
        ]);
        $bobLog = WorkoutLog::create([
            'user_id' => $bob->id,
            'performed_at' => '2026-04-05 11:00:00',
            'notes' => 'bob-1',
        ]);

        // Each user's log #1 is a different DB row.
        $this->assertSame(1, $aliceLog->user_log_index);
        $this->assertSame(1, $bobLog->user_log_index);
        $this->assertNotSame($aliceLog->id, $bobLog->id);

        // Alice hits /workout-logs/1 and gets her own log.
        $aliceResp = $this->actingAs($alice)->getJson('/workout-logs/1');
        $aliceResp->assertOk();
        $aliceResp->assertJsonPath('data.id', $aliceLog->id);
        $aliceResp->assertJsonPath('data.user_log_index', 1);
        $aliceResp->assertJsonPath('data.notes', 'alice-1');

        // Bob hits /workout-logs/1 and gets HIS own log (not Alice's).
        $bobResp = $this->actingAs($bob)->getJson('/workout-logs/1');
        $bobResp->assertOk();
        $bobResp->assertJsonPath('data.id', $bobLog->id);
        $bobResp->assertJsonPath('data.user_log_index', 1);
        $bobResp->assertJsonPath('data.notes', 'bob-1');
    }

    public function test_out_of_range_index_returns_404_not_403(): void
    {
        $alice = User::factory()->create();
        WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => '2026-04-05 10:00:00',
        ]);

        // Alice's log #9999 doesn't exist — 404 (firstOrFail).
        // Critically NOT 403 — that would leak "this index belongs to
        // another user" by status-code differentiation.
        $this->actingAs($alice)->getJson('/workout-logs/9999')->assertStatus(404);
    }

    public function test_alice_log_index_one_never_served_to_bob_even_if_bob_has_no_logs(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $aliceLog = WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => '2026-04-05 10:00:00',
            'notes' => 'alice-secret',
        ]);

        // Bob has zero logs. Bob hits /workout-logs/1 — must NOT get
        // alice's log even though her index #1 exists in the DB.
        $resp = $this->actingAs($bob)->getJson('/workout-logs/1');
        $resp->assertStatus(404);

        // Alice's log is unchanged.
        $this->assertDatabaseHas('workout_logs', [
            'id' => $aliceLog->id,
            'notes' => 'alice-secret',
        ]);
    }

    public function test_alice_log_index_one_never_served_to_bob_even_when_bob_has_log_one(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => '2026-04-05 10:00:00',
            'notes' => 'alice-secret',
        ]);
        $bobLog = WorkoutLog::create([
            'user_id' => $bob->id,
            'performed_at' => '2026-04-05 11:00:00',
            'notes' => 'bob-public',
        ]);

        // Bob hits /workout-logs/1 — gets HIS own row, not Alice's.
        $resp = $this->actingAs($bob)->getJson('/workout-logs/1');
        $resp->assertOk();
        $resp->assertJsonPath('data.id', $bobLog->id);
        $resp->assertJsonPath('data.notes', 'bob-public');
    }

    public function test_global_id_in_url_no_longer_resolves(): void
    {
        // Privacy contract: with B.2 landed, the URL takes user_log_index
        // (1, 2, 3, …) NOT the global workout_logs.id (which can be much
        // larger and reveals cross-user log volume). We pin this by
        // creating a small alice with a log whose global id is large
        // enough to NOT collide with any user_log_index, and asserting
        // that hitting /workout-logs/{global-id} returns 404 from her
        // own account (because for her, user_log_index = 1).
        $bob = User::factory()->create();
        // Pad bob's user_log_index space so alice's log gets a global
        // id well above her own user_log_index.
        for ($i = 0; $i < 5; $i++) {
            WorkoutLog::create([
                'user_id' => $bob->id,
                'performed_at' => '2026-04-0' . ($i + 1) . ' 10:00:00',
            ]);
        }
        $alice = User::factory()->create();
        $aliceLog = WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => '2026-04-05 10:00:00',
        ]);

        $this->assertGreaterThan($aliceLog->user_log_index, $aliceLog->id);

        // Alice hits /workout-logs/{global-id} — must 404 because her
        // own user_log_index is 1, not the global id.
        $this->actingAs($alice)->getJson("/workout-logs/{$aliceLog->id}")->assertStatus(404);

        // /workout-logs/1 hits the same row.
        $this->actingAs($alice)->getJson('/workout-logs/1')
            ->assertOk()
            ->assertJsonPath('data.id', $aliceLog->id);
    }
}
