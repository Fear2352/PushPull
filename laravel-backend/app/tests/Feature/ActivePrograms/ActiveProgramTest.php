<?php

namespace Tests\Feature\ActivePrograms;

use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\User;
use App\Models\UserActiveProgram;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for active program routes:
 * - GET    /active-programs                           — user-scoped list
 * - POST   /active-programs                           — pin a program commit
 * - GET    /active-programs/{activeProgram}           — show with position
 * - PUT    /active-programs/{activeProgram}           — update end_date, repeat_forever
 * - DELETE /active-programs/{activeProgram}           — deactivate
 * - GET    /active-programs/{activeProgram}/today     — current day with modifiers
 * - GET    /active-programs/{activeProgram}/schedule  — date-range schedule (max 183d)
 * - GET    /active-programs/schedule                  — aggregate across all active programs
 *
 * Position math lives in ProgramPositionService. These tests pin the
 * controller contracts (auth, 404 vs 403, date range validation, and
 * a handful of position-derived values) but don't re-test the service's
 * internals exhaustively — that belongs in a unit test.
 */
class ActiveProgramTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    private function withIdempotencyKey(): static
    {
        return $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()]);
    }

    /**
     * Create a program + commit + $dayCount program days.
     * Days are day_index 0..dayCount-1. Each gets a random UUID.
     */
    private function makeProgramWithDays(
        User $owner,
        int $dayCount,
        string $visibility = 'public',
    ): ProgramCommit {
        $program = $this->makeProgram($owner, $visibility);
        $commit = $this->makeProgramCommit($program);
        for ($i = 0; $i < $dayCount; $i++) {
            ProgramDay::create([
                'uuid' => (string) Str::uuid(),
                'program_commit_id' => $commit->id,
                'day_index' => $i,
                'is_rest_day' => $i % 2 === 1, // alternate rest/work for variety
            ]);
        }
        return $commit;
    }

    // ── INDEX ────────────────────────────────────────────────────────────

    public function test_index_returns_only_current_users_active_programs(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);
        UserActiveProgram::create([
            'user_id' => $bob->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->getJson('/active-programs');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.user_id', $alice->id);
    }

    public function test_index_includes_position_metadata(): void
    {
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 7); // 7-day cycle
        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);

        $response = $this->actingAs($alice)->getJson('/active-programs');

        $response->assertOk();
        // Start 2026-04-01, today 2026-04-05 → 4 days elapsed → day_index 4
        $response->assertJsonPath('data.0.current_day_index', 4);
        $response->assertJsonPath('data.0.total_days', 7);
        $response->assertJsonPath('data.0.is_complete', false);
    }

    public function test_index_with_ten_active_programs_uses_bounded_query_count(): void
    {
        // Reaudit 1 L-BE4: enrichWithPosition must not issue a getTotalDays
        // query per row. Ten active programs on distinct commits should
        // trigger ONE aggregated lookup for total days, not ten.
        Carbon::setTestNow('2026-04-05');
        $alice = \App\Models\User::factory()->create();

        for ($i = 0; $i < 10; $i++) {
            $commit = $this->makeProgramWithDays($alice, 7);
            UserActiveProgram::create([
                'user_id' => $alice->id,
                'program_commit_id' => $commit->id,
                'start_date' => '2026-04-01',
                'repeat_forever' => true,
            ]);
        }

        $totalDaysLookupCount = 0;
        \DB::listen(function ($query) use (&$totalDaysLookupCount) {
            // Any query hitting program_days that looks like a MAX/max lookup.
            if (
                stripos($query->sql, 'from "program_days"') !== false
                && (stripos($query->sql, 'max(') !== false)
            ) {
                $totalDaysLookupCount++;
            }
        });

        $response = $this->actingAs($alice)->getJson('/active-programs');
        $response->assertOk();
        $response->assertJsonCount(10, 'data');

        // Expect a single batched aggregate query for totalDays, not 10.
        $this->assertLessThanOrEqual(
            1,
            $totalDaysLookupCount,
            "Expected at most 1 MAX(day_index) query, got {$totalDaysLookupCount}."
        );
    }

    // ── STORE ────────────────────────────────────────────────────────────

    public function test_store_activates_a_program(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $commit->id,
                'start_date' => '2026-04-01',
                'repeat_forever' => true,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.program_commit_id', $commit->id);
        $response->assertJsonPath('data.repeat_forever', true);
        $response->assertJsonPath('data.total_days', 3);
        $this->assertDatabaseHas('user_active_programs', [
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);
    }

    public function test_store_on_private_program_of_other_user_returns_404(): void
    {
        // Store path runs Gate::allows('view', $program) after loading the
        // program commit. A private program owned by someone else must 404
        // to avoid leaking the commit ID.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3, visibility: 'private');

        $response = $this->actingAs($bob)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $commit->id,
                'start_date' => '2026-04-01',
            ]);

        $response->assertStatus(404);
    }

    public function test_store_validates_required_fields(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/active-programs', []);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['program_commit_id', 'start_date']);
    }

    public function test_store_rejects_end_date_before_start_date(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $commit->id,
                'start_date' => '2026-04-10',
                'end_date' => '2026-04-05',
            ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['end_date']);
    }

    public function test_store_missing_idempotency_key_returns_422(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        $response = $this->actingAs($alice)->postJson('/active-programs', [
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response->assertStatus(422);
        $response->assertJson(['message' => 'Idempotency-Key header is required.']);
    }

    public function test_store_with_future_start_date_emits_null_current_day_index(): void
    {
        // Regression: ActiveProgramResource previously gated the position
        // fields with $this->when(isset(...)). Eloquent's __isset returns
        // false for null values, so a legitimate null current_day_index
        // (returned by ProgramPositionService whenever the date is before
        // start, after end, or the program is complete) was silently
        // dropped from the response. The frontend Zod schema requires the
        // key to be present (current_day_index: z.number().nullable()), so
        // every cross-day-boundary activation tripped an ApiShapeError.
        // Fix emits the position fields unconditionally.
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        $response = $this->actingAs($alice)
            ->withIdempotencyKey()
            ->postJson('/active-programs', [
                'program_commit_id' => $commit->id,
                'start_date' => '2026-04-10', // 5 days in the future
                'repeat_forever' => false,
            ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.current_day_index', null);
        $response->assertJsonPath('data.total_days', 3);
        $response->assertJsonPath('data.is_complete', false);
        $body = $response->json('data');
        $this->assertArrayHasKey(
            'current_day_index',
            $body,
            'current_day_index key must be present in JSON body even when its value is null',
        );
    }

    public function test_index_emits_null_current_day_index_for_future_start(): void
    {
        // Same regression on the paginated GET /active-programs path —
        // covers the listing surface where the bug shows as the frontend
        // active-programs page failing to render.
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-10',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)->getJson('/active-programs');

        $response->assertOk();
        $response->assertJsonPath('data.0.current_day_index', null);
        $row = $response->json('data.0');
        $this->assertArrayHasKey('current_day_index', $row);
    }

    // ── SHOW / UPDATE / DESTROY ──────────────────────────────────────────

    public function test_show_returns_own_active_program(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}");

        $response->assertOk();
        $response->assertJsonPath('data.id', $active->id);
        $response->assertJsonPath('data.total_days', 3);
    }

    public function test_show_returns_404_for_other_users_active_program(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $this->actingAs($bob)->getJson("/active-programs/{$active->id}")->assertStatus(404);
    }

    public function test_update_end_date_and_repeat_forever(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->putJson("/active-programs/{$active->id}", [
            'end_date' => '2026-05-01',
            'repeat_forever' => true,
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.end_date', '2026-05-01');
        $response->assertJsonPath('data.repeat_forever', true);
    }

    public function test_update_rejects_end_date_before_start_date(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-10',
        ]);

        $response = $this->actingAs($alice)->putJson("/active-programs/{$active->id}", [
            'end_date' => '2026-04-01',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['end_date']);
    }

    public function test_update_other_users_active_program_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $this->actingAs($bob)->putJson("/active-programs/{$active->id}", [
            'repeat_forever' => true,
        ])->assertStatus(404);
    }

    public function test_delete_own_active_program(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->deleteJson("/active-programs/{$active->id}");

        $response->assertNoContent();
        $this->assertDatabaseMissing('user_active_programs', ['id' => $active->id]);
    }

    public function test_delete_other_users_active_program_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $this->actingAs($bob)->deleteJson("/active-programs/{$active->id}")->assertStatus(404);
        $this->assertDatabaseHas('user_active_programs', ['id' => $active->id]);
    }

    // ── TODAY ────────────────────────────────────────────────────────────

    public function test_today_returns_current_day_info(): void
    {
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 7);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);

        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}/today");

        $response->assertOk();
        $response->assertJsonPath('date', '2026-04-05');
        $response->assertJsonPath('day_index', 4);
    }

    public function test_today_returns_complete_message_when_past_end(): void
    {
        // Non-repeating 3-day program starting 2026-04-01:
        // day_index 0,1,2. Day 2026-04-05 is past the end → complete.
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}/today");

        $response->assertOk();
        // MT-187 regression fence — the no-day branch envelope must include
        // `date` + `day_index: null` so the frontend Zod union "complete"
        // variant parses (`{date, day_index, day, message}`).
        $response->assertJsonPath('date', '2026-04-05');
        $response->assertJsonPath('day_index', null);
        $response->assertJsonPath('day', null);
        $response->assertJsonPath('message', 'No workout scheduled for today. The program may be complete.');
        $this->assertSame(
            ['date', 'day_index', 'day', 'message'],
            array_keys($response->json()),
            'today no-day envelope must contain exactly date, day_index, day, message',
        );
    }

    /**
     * MT-187 contract fence — mirrors the frontend Zod union "complete"
     * variant in `react-frontend/app/lib/types/activeProgramSchema.ts:128-141`.
     * Will fail loudly if a future refactor drops `day_index` from the
     * controller response again.
     */
    public function test_today_no_day_envelope_matches_frontend_union_shape(): void
    {
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        // Non-repeating 3-day program; today is past total_days → no day.
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}/today");
        $response->assertOk();

        $payload = $response->json();
        $this->assertSame(['date', 'day_index', 'day', 'message'], array_keys($payload));
        $this->assertSame('2026-04-05', $payload['date']);
        $this->assertNull($payload['day_index']);
        $this->assertNull($payload['day']);
        $this->assertIsString($payload['message']);
        $this->assertNotSame('', $payload['message']);
    }

    /**
     * MT-189 contract fence — the populated `workout_commit` embed on
     * `/active-programs/{id}/today` must carry `workout_slug` AND
     * `workout_creator: { id, username }` so the frontend
     * `LogWorkoutDialog::TodayRow` can build a valid
     * `/log/new?...&owner=&slug=` URL. The controller already emits both
     * fields (see ActiveProgramController::today lines 252-264) but the
     * existing today fixture is a rest-day with empty items, so the embed
     * shape was never test-fenced — this test is the canary for that.
     *
     * Mirrors the MT-187 fence pattern at
     * `test_today_no_day_envelope_matches_frontend_union_shape`.
     */
    public function test_today_workout_commit_embed_includes_owner_username_and_slug(): void
    {
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();

        // Workout owned by alice; HasSlug auto-generates the slug.
        $workout = $this->makeWorkout($alice, name: 'Push Day Bench MT189');
        $workoutCommit = $this->makeWorkoutCommit($workout);

        // Single-day program with one ProgramDayItem pointing at the commit.
        $programCommit = $this->makeProgramWithDays($alice, 1);
        $day = ProgramDay::where('program_commit_id', $programCommit->id)
            ->where('day_index', 0)
            ->firstOrFail();
        // makeProgramWithDays creates day_index 0 as a non-rest day (since
        // 0 % 2 !== 1). Confirm before attaching items so the test's
        // premise breaks loudly if the helper changes.
        $this->assertFalse(
            $day->is_rest_day,
            'Test premise broken: day_index 0 must be a work day',
        );
        $day->items()->create([
            'uuid' => (string) Str::uuid(),
            'workout_commit_id' => $workoutCommit->id,
            'workout_modifier_json' => null,
        ]);

        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $programCommit->id,
            'start_date' => '2026-04-05',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/today");

        $response->assertOk();
        $response->assertJsonPath('day_index', 0);
        $response->assertJsonPath('is_rest_day', false);

        // Embed shape — fields the LogWorkoutDialog::TodayRow consumer reads.
        $response->assertJsonPath(
            'items.0.workout_commit.workout_slug',
            $workout->slug,
        );
        $response->assertJsonPath(
            'items.0.workout_commit.workout_creator.id',
            $alice->id,
        );
        $response->assertJsonPath(
            'items.0.workout_commit.workout_creator.username',
            $alice->username,
        );

        // Key-set fence — future drift on the workout_commit embed (rename,
        // omission, reorder) breaks this test.
        $embed = $response->json('items.0.workout_commit');
        $this->assertSame(
            [
                'id',
                'name',
                'hash',
                'workout_id',
                'workout_name',
                'workout_slug',
                'workout_creator',
                'blocks',
            ],
            array_keys($embed),
            'today workout_commit embed must contain exactly these keys (MT-189)',
        );
        $this->assertSame(
            ['id', 'username'],
            array_keys($embed['workout_creator']),
            'workout_creator embed must contain exactly id + username',
        );
    }

    public function test_today_accepts_date_override(): void
    {
        // Reaudit 1 L-BE3: the browser passes its local date so the
        // server's UTC clock doesn't flip timezones on the user.
        Carbon::setTestNow('2026-04-05');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 7);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);

        // Default: server's today (Carbon::today()).
        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}/today");
        $response->assertOk();
        $response->assertJsonPath('date', '2026-04-05');
        $response->assertJsonPath('day_index', 4);

        // Override via ?date — jump 2 days back.
        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/today?date=2026-04-03");
        $response->assertOk();
        $response->assertJsonPath('date', '2026-04-03');
        $response->assertJsonPath('day_index', 2);

        // Invalid date format → 422.
        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/today?date=not-a-date");
        $response->assertStatus(422);
    }

    public function test_today_other_users_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $this->actingAs($bob)->getJson("/active-programs/{$active->id}/today")->assertStatus(404);
    }

    // ── SCHEDULE ─────────────────────────────────────────────────────────

    public function test_schedule_returns_entries_across_date_range(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-01&to=2026-04-05");

        $response->assertOk();
        $response->assertJsonCount(5, 'data');
        // First day is day_index 0, repeat_forever → day 4 is day_index 1 (days elapse mod 3).
        $response->assertJsonPath('data.0.date', '2026-04-01');
        $response->assertJsonPath('data.0.day_index', 0);
        $response->assertJsonPath('data.4.day_index', 1); // (4 days elapsed % 3 = 1)
    }

    /**
     * Phase 69 / MT-188 — bounded cycling. When `end_date` is set and
     * `repeat_forever` is false, the program cycles inside
     * `[start_date, end_date]` rather than completing at `totalDays`.
     */
    public function test_schedule_cycles_when_end_date_set_and_not_repeat_forever(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'end_date' => '2026-04-10',
            'repeat_forever' => false,
        ]);

        // Walk the full cycling window plus 2 days past end_date.
        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-01&to=2026-04-12");

        $response->assertOk();
        $response->assertJsonCount(12, 'data');

        // Cycle: 0,1,2,0,1,2,0,1,2,0 then null,null past end_date.
        $expected = [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, null, null];
        foreach ($expected as $i => $dayIndex) {
            $response->assertJsonPath("data.{$i}.day_index", $dayIndex);
        }
    }

    /**
     * Phase 69 / MT-188 — regression fence. The status quo for
     * `end_date=null && !repeat_forever` is "linear walk; null past
     * totalDays". Bounded cycling must NOT activate without an end_date.
     */
    public function test_schedule_does_not_cycle_when_end_date_null_and_not_repeat_forever(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => false,
            // No end_date.
        ]);

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-01&to=2026-04-05");

        $response->assertOk();
        $response->assertJsonCount(5, 'data');

        // Linear walk: 0,1,2,null,null.
        $expected = [0, 1, 2, null, null];
        foreach ($expected as $i => $dayIndex) {
            $response->assertJsonPath("data.{$i}.day_index", $dayIndex);
        }
    }

    /**
     * Phase 69 / MT-188 — `end_date` is still a hard upper bound
     * regardless of cycling. Day after end_date is always null.
     */
    public function test_schedule_returns_null_after_end_date_when_cycling(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'end_date' => '2026-04-10',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-11&to=2026-04-13");

        $response->assertOk();
        $response->assertJsonCount(3, 'data');
        $response->assertJsonPath('data.0.day_index', null);
        $response->assertJsonPath('data.1.day_index', null);
        $response->assertJsonPath('data.2.day_index', null);
    }

    /**
     * Phase 69 / MT-188 — paired test through the `today` endpoint. A
     * non-repeating program with `start_date` in the past and `end_date`
     * in the future must cycle, not return the no-day envelope.
     */
    public function test_today_returns_cycled_day_when_end_date_in_future(): void
    {
        // 5 days elapsed (start 2026-04-01, today 2026-04-06) on a 3-day
        // program with end_date 2026-04-15 → cycled day_index = 5 % 3 = 2.
        Carbon::setTestNow('2026-04-06');
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
            'end_date' => '2026-04-15',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)->getJson("/active-programs/{$active->id}/today");

        $response->assertOk();
        $response->assertJsonPath('date', '2026-04-06');
        $response->assertJsonPath('day_index', 2);
        // Day payload populated (not the no-day envelope shape) — controller
        // returns `{date, day_index, is_rest_day, items}` when a day exists.
        $response->assertJsonStructure(['date', 'day_index', 'is_rest_day', 'items']);
    }

    public function test_schedule_validates_date_range(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        // Missing params.
        $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule")
            ->assertStatus(422)
            ->assertJsonValidationErrors(['from', 'to']);

        // To before from.
        $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-10&to=2026-04-01")
            ->assertStatus(422)
            ->assertJsonValidationErrors(['to']);
    }

    public function test_schedule_rejects_range_exceeding_183_days(): void
    {
        $alice = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-01-01',
        ]);

        // 2026-01-01 to 2026-07-05 is 185 days.
        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-01-01&to=2026-07-05");

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['to']);
    }

    public function test_schedule_other_users_returns_404(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);
        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $this->actingAs($bob)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-01&to=2026-04-05")
            ->assertStatus(404);
    }

    // ── AGGREGATE SCHEDULE ───────────────────────────────────────────────

    public function test_aggregate_schedule_merges_multiple_programs(): void
    {
        $alice = User::factory()->create();
        $commitA = $this->makeProgramWithDays($alice, 3);
        $commitB = $this->makeProgramWithDays($alice, 5);

        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commitA->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);
        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commitB->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => true,
        ]);

        $response = $this->actingAs($alice)
            ->getJson('/active-programs/schedule?from=2026-04-01&to=2026-04-03');

        $response->assertOk();
        // 3 days × 2 programs = 6 entries.
        $response->assertJsonCount(6, 'data');
        // Each entry carries active_program_id + program_name for frontend grouping.
        $response->assertJsonStructure([
            'data' => [['date', 'day_index', 'active_program_id', 'program_name']],
        ]);
    }

    public function test_aggregate_schedule_scoped_to_current_user(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $commit = $this->makeProgramWithDays($alice, 3);

        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);
        UserActiveProgram::create([
            'user_id' => $bob->id,
            'program_commit_id' => $commit->id,
            'start_date' => '2026-04-01',
        ]);

        $response = $this->actingAs($alice)
            ->getJson('/active-programs/schedule?from=2026-04-01&to=2026-04-03');

        $response->assertOk();
        // Only Alice's active program contributes → 3 days × 1 program = 3 entries.
        $response->assertJsonCount(3, 'data');
    }

    public function test_aggregate_schedule_validates_date_range(): void
    {
        $alice = User::factory()->create();

        $this->actingAs($alice)
            ->getJson('/active-programs/schedule')
            ->assertStatus(422)
            ->assertJsonValidationErrors(['from', 'to']);
    }

    // ── AUTH / VERIFICATION ──────────────────────────────────────────────

    public function test_active_programs_index_unauthenticated_returns_401(): void
    {
        $this->getJson('/active-programs')->assertStatus(401);
    }

    public function test_active_programs_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();
        $this->actingAs($alice)->getJson('/active-programs')->assertStatus(403);
    }
}
