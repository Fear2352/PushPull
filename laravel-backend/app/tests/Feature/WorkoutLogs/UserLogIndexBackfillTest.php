<?php

namespace Tests\Feature\WorkoutLogs;

use App\Models\User;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase A regression coverage for log_user_index.md.
 *
 * The plan body sketched a separate add-column migration with a
 * `ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY id)` backfill that
 * we'd assert against. Per the pre-prod fold convention
 * (`feedback_fold_migrations_preproduction.md`), the column landed
 * inline on the create migration as NOT NULL + composite UNIQUE, with
 * the model `creating` hook auto-populating the value at insert time.
 *
 * The intent of A.Z (proving per-user 1..N indexing is correct) is
 * preserved here by exercising the same shape via the model: two users
 * with 3 and 5 logs each, assert each user's logs are numbered 1..N
 * in chronological insert order.
 *
 * Also pins the schema shape (column + composite UNIQUE index) so a
 * future deviation can't silently drop the constraint.
 */
class UserLogIndexBackfillTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    public function test_model_hook_assigns_per_user_1_to_n_indices(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $aliceLogs = collect(range(1, 3))->map(fn (int $i) => WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => sprintf('2026-04-0%d 10:00:00', $i),
        ]));

        $bobLogs = collect(range(1, 5))->map(fn (int $i) => WorkoutLog::create([
            'user_id' => $bob->id,
            'performed_at' => sprintf('2026-04-0%d 10:00:00', $i),
        ]));

        $this->assertSame([1, 2, 3], $aliceLogs->pluck('user_log_index')->all());
        $this->assertSame([1, 2, 3, 4, 5], $bobLogs->pluck('user_log_index')->all());

        // Per-user max equals per-user count — the plan's A.2.2 invariant.
        $this->assertSame(3, (int) WorkoutLog::where('user_id', $alice->id)->max('user_log_index'));
        $this->assertSame(3, WorkoutLog::where('user_id', $alice->id)->count());
        $this->assertSame(5, (int) WorkoutLog::where('user_id', $bob->id)->max('user_log_index'));
        $this->assertSame(5, WorkoutLog::where('user_id', $bob->id)->count());
    }

    public function test_user_log_index_column_is_not_null(): void
    {
        $row = DB::selectOne(<<<'SQL'
            SELECT data_type, is_nullable
            FROM information_schema.columns
            WHERE table_name = 'workout_logs' AND column_name = 'user_log_index'
        SQL);

        $this->assertNotNull($row, 'user_log_index column must exist on workout_logs.');
        $this->assertSame('integer', $row->data_type);
        $this->assertSame('NO', $row->is_nullable);
    }

    public function test_rapid_create_three_logs_same_user_assigns_1_2_3(): void
    {
        // Plan B.1.2: rapid-create three logs as the same user via the model
        // (mirrors what the controller's DB::transaction wraps); assert
        // user_log_index is 1, 2, 3 with no gaps and no duplicates.
        $alice = User::factory()->create();

        $logs = collect(range(1, 3))->map(fn (int $i) => WorkoutLog::create([
            'user_id' => $alice->id,
            'performed_at' => sprintf('2026-04-0%d 10:00:00', $i),
        ]));

        $indices = $logs->pluck('user_log_index')->all();
        $this->assertSame([1, 2, 3], $indices);
        $this->assertSame(3, count(array_unique($indices)), 'no duplicate indices');
    }

    public function test_user_log_index_has_composite_unique_index(): void
    {
        $row = DB::selectOne(<<<'SQL'
            SELECT indexdef
            FROM pg_indexes
            WHERE tablename = 'workout_logs'
              AND indexname = 'workout_logs_user_id_user_log_index_unique'
        SQL);

        $this->assertNotNull($row, 'composite unique index on (user_id, user_log_index) must exist.');
        $this->assertStringContainsString('UNIQUE', $row->indexdef);
        $this->assertStringContainsString('(user_id, user_log_index)', $row->indexdef);
    }
}
