<?php

namespace Tests\Feature\ActivePrograms;

use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\User;
use App\Models\UserActiveProgram;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Regression coverage for MT-165 — `ProgramPositionService` was
 * previously vulnerable to corrupt-merge artifacts (two
 * `program_commit_days` rows with the same `day_index` for a single
 * commit) at three read sites:
 *
 *   - `getDayForDate` — `where(...)->first()` with no `orderBy`
 *   - `getSchedule`   — `->keyBy('day_index')` clobbered earlier rows
 *   - `getTotalDays`  — `MAX(day_index) + 1` over-counted on gaps
 *
 * The tolerant-read patch (vcs_engine_fixes.md Phase D.1) fixes all
 * three: deterministic `id ASC` ordering with first-wins, and a
 * `COUNT(DISTINCT day_index)` total. Each read site also emits a
 * `Log::warning` when a duplicate is observed so the data-fix
 * migration's residue can be audited post-deploy.
 *
 * Each test seeds a corrupt commit via raw DB inserts (the regular
 * commit-create path validates against duplicate `day_index`, so this
 * is the only way to reproduce the corrupt-merge state in a test).
 */
class CorruptDayIndexTolerantReaderTest extends TestCase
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

    /**
     * Build a 5-day program commit where day_index = 3 has TWO rows
     * (mimicking the post-merge corruption MT-155 produced before the
     * Phase B renumber landed).
     *
     * @return array{commit: ProgramCommit, dupRowIds: array<int>}
     */
    private function makeCorruptCommit(User $owner): array
    {
        $program = $this->makeProgram($owner, 'public');
        $commit = $this->makeProgramCommit($program);

        // Days 0-2 are normal.
        foreach ([0, 1, 2] as $i) {
            ProgramDay::create([
                'uuid' => (string) Str::uuid(),
                'program_commit_id' => $commit->id,
                'day_index' => $i,
                'is_rest_day' => false,
            ]);
        }

        // Two rows at day_index = 3 — the MT-155 corruption pattern.
        // ProgramDay::create() bypasses the FormRequest validation that
        // gate POST /commits, so this is a faithful reproduction of
        // what `ProgramMergeService::rebuildTree` used to write.
        $dup1 = ProgramDay::create([
            'uuid' => (string) Str::uuid(),
            'program_commit_id' => $commit->id,
            'day_index' => 3,
            'is_rest_day' => false,
        ]);
        $dup2 = ProgramDay::create([
            'uuid' => (string) Str::uuid(),
            'program_commit_id' => $commit->id,
            'day_index' => 3,
            'is_rest_day' => true, // note: different content; tolerant reader
                                   // must pick deterministically.
        ]);

        return ['commit' => $commit, 'dupRowIds' => [$dup1->id, $dup2->id]];
    }

    public function test_owner_can_activate_program_with_duplicate_day_rows(): void
    {
        // POST /active-programs on a corrupt-commit program must
        // succeed for the owner — the prior reader could read past
        // the dup, but the index-enrich path's getTotalDays returned
        // a value the rest of the contract was written against
        // (`max + 1`); the new `COUNT(DISTINCT day_index)` is the
        // tolerant equivalent.
        $alice = User::factory()->create();
        $made = $this->makeCorruptCommit($alice);

        $response = $this->actingAs($alice)
            ->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/active-programs', [
                'program_commit_id' => $made['commit']->id,
                'start_date' => '2026-04-01',
                'repeat_forever' => false,
            ]);

        $response->assertStatus(201);
        // total_days should report 4 (distinct values: 0, 1, 2, 3) —
        // NOT 5 (the prior `max + 1` answer with the dup duplicating
        // a position).
        $response->assertJsonPath('data.total_days', 4);
    }

    public function test_today_endpoint_returns_one_day_deterministically_on_duplicate(): void
    {
        // Tolerant reader: even with two rows at day_index = 3, the
        // `today` endpoint must succeed and return ONE day. By the
        // service contract that's the older row (lower id) — first
        // because `orderBy('id')` is the deterministic tie-break, and
        // also because the post-fix Log::warning records the duplicate
        // count so we can audit residue on prod after the data-fix
        // migration.
        $alice = User::factory()->create();
        $made = $this->makeCorruptCommit($alice);

        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $made['commit']->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => false,
        ]);

        // Today is start_date + 3 days → day_index = 3 (the corrupt
        // index). With repeat_forever = false and 4 distinct days,
        // day 3 is in range.
        Carbon::setTestNow(Carbon::parse('2026-04-04'));

        Log::shouldReceive('warning')
            ->atLeast()->once()
            ->with(\Mockery::pattern('/duplicate program_commit_days/'), \Mockery::on(fn ($ctx) => isset($ctx['program_commit_id']) && isset($ctx['day_index']) && $ctx['day_index'] === 3 && $ctx['count'] === 2));

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/today");

        $response->assertOk();
        $response->assertJsonPath('day_index', 3);

        // Determinism: re-call the endpoint and verify the SAME
        // day was returned (no flapping between the two duplicates).
        $first = $response->json('items');
        $secondResponse = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/today");
        $secondResponse->assertOk();
        $this->assertSame($first, $secondResponse->json('items'));
    }

    public function test_schedule_endpoint_returns_unique_day_per_index_on_duplicate(): void
    {
        // The schedule path was using `keyBy('day_index')` which is
        // non-deterministic when keys collide (PHP last-write-wins,
        // but the source ordering depends on DB driver internals).
        // Tolerant reader: explicit `orderBy('id')` + first-wins loop.
        // Verify the schedule contains exactly four DISTINCT day rows
        // across the date range, and each `day_index` value appears
        // at most once per repeat cycle.
        $alice = User::factory()->create();
        $made = $this->makeCorruptCommit($alice);

        $active = UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $made['commit']->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)
            ->getJson("/active-programs/{$active->id}/schedule?from=2026-04-01&to=2026-04-04");

        $response->assertOk();
        // 4 entries (one per date in range) — none null, since the
        // program runs for 4 distinct days.
        $response->assertJsonCount(4, 'data');
        $dayIndices = collect($response->json('data'))->pluck('day_index')->all();
        $this->assertSame([0, 1, 2, 3], $dayIndices);
    }

    public function test_index_position_metadata_correct_on_corrupt_program(): void
    {
        // The list endpoint's `enrichWithPosition` calls
        // `getTotalDaysBatch` for the N+1 elimination path. Verify the
        // batched query also reports `total_days = 4` (distinct count)
        // not 5 (max + 1 with the corrupt row counted twice).
        $alice = User::factory()->create();
        $made = $this->makeCorruptCommit($alice);

        UserActiveProgram::create([
            'user_id' => $alice->id,
            'program_commit_id' => $made['commit']->id,
            'start_date' => '2026-04-01',
            'repeat_forever' => false,
        ]);

        $response = $this->actingAs($alice)->getJson('/active-programs');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.total_days', 4);
    }
}
