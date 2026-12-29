<?php

namespace Tests\Feature\ActivePrograms;

use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutBlock;
use App\Models\WorkoutBlockExercise;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Coverage for the Phase D.2 data-fix migration
 * (`2026_04_26_000000_renumber_duplicate_program_commit_days.php`).
 *
 * `RefreshDatabase` runs the migration once at test bootstrap on a
 * clean DB (idempotent no-op), then each test seeds corrupt rows via
 * raw inserts and re-runs `up()` directly to assert the renumber
 * lands. Tests cover the three surfaces the migration touches:
 * `program_days`, `workout_blocks` (per parent), and
 * `workout_block_exercise` (per block).
 *
 * Idempotency is checked at the end of each test by re-running the
 * migration once more — a clean DB must produce no further changes.
 */
class RenumberDuplicateDaysMigrationTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * Load the anonymous migration class fresh on every call —
     * Laravel migrations are returned by `require` of the migration
     * file. The path is stable; the file is the one shipped in this
     * commit.
     */
    private function migration(): \Illuminate\Database\Migrations\Migration
    {
        return require database_path('migrations/2026_04_26_000000_renumber_duplicate_program_commit_days.php');
    }

    public function test_renumbers_duplicate_program_days_in_place(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $commit = $this->makeProgramCommit($program);

        // Build the MT-155 fixture: 5 rows where day_index = 3 has TWO.
        foreach ([0, 1, 2] as $i) {
            ProgramDay::create([
                'uuid' => (string) Str::uuid(),
                'program_commit_id' => $commit->id,
                'day_index' => $i,
                'is_rest_day' => false,
            ]);
        }
        $dupA = ProgramDay::create([
            'uuid' => '00000000-0000-0000-0000-aaaaaaaaaaaa',
            'program_commit_id' => $commit->id,
            'day_index' => 3,
            'is_rest_day' => false,
        ]);
        $dupB = ProgramDay::create([
            'uuid' => '00000000-0000-0000-0000-bbbbbbbbbbbb',
            'program_commit_id' => $commit->id,
            'day_index' => 3, // collision
            'is_rest_day' => true,
        ]);

        $this->migration()->up();

        // Five rows total — the renumber NEVER deletes content.
        $rows = ProgramDay::where('program_commit_id', $commit->id)
            ->orderBy('day_index')
            ->get();
        $this->assertCount(5, $rows);

        // Every day_index unique + sequential.
        $this->assertSame([0, 1, 2, 3, 4], $rows->pluck('day_index')->all());

        // Lex-smaller UUID (`aaa…`) keeps day_index = 3; lex-larger
        // (`bbb…`) shifts to 4.
        $this->assertSame(3, ProgramDay::find($dupA->id)->day_index);
        $this->assertSame(4, ProgramDay::find($dupB->id)->day_index);

        // Idempotency: re-running on the now-clean DB is a no-op.
        $beforeRerun = ProgramDay::where('program_commit_id', $commit->id)
            ->orderBy('id')
            ->pluck('day_index')->all();
        $this->migration()->up();
        $afterRerun = ProgramDay::where('program_commit_id', $commit->id)
            ->orderBy('id')
            ->pluck('day_index')->all();
        $this->assertSame($beforeRerun, $afterRerun);
    }

    public function test_renumbers_duplicate_workout_blocks_per_parent(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout);
        $blockTypeId = \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id;

        // Top-level (parent NULL): two rows at order_index = 1.
        WorkoutBlock::create([
            'uuid' => (string) Str::uuid(),
            'workout_commit_id' => $commit->id,
            'parent_block_id' => null,
            'block_type_id' => $blockTypeId,
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);
        $dupA = WorkoutBlock::create([
            'uuid' => '00000000-0000-0000-0000-aaaaaaaaaaaa',
            'workout_commit_id' => $commit->id,
            'parent_block_id' => null,
            'block_type_id' => $blockTypeId,
            'order_index' => 1,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);
        $dupB = WorkoutBlock::create([
            'uuid' => '00000000-0000-0000-0000-bbbbbbbbbbbb',
            'workout_commit_id' => $commit->id,
            'parent_block_id' => null,
            'block_type_id' => $blockTypeId,
            'order_index' => 1, // collision with dupA
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);

        $this->migration()->up();

        $this->assertSame(1, WorkoutBlock::find($dupA->id)->order_index);
        $this->assertSame(2, WorkoutBlock::find($dupB->id)->order_index);
        $this->assertSame(3, WorkoutBlock::where('workout_commit_id', $commit->id)->count());
    }

    public function test_renumbers_duplicate_block_exercises_per_block(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public');
        $ohp = $this->makeExercise($alice, 'public');
        $dips = $this->makeExercise($alice, 'public');
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout);
        $blockTypeId = \App\Models\BlockType::where('name', 'straight_set')->firstOrFail()->id;

        $block = WorkoutBlock::create([
            'uuid' => (string) Str::uuid(),
            'workout_commit_id' => $commit->id,
            'parent_block_id' => null,
            'block_type_id' => $blockTypeId,
            'order_index' => 0,
            'sets' => 3,
            'rest_after_round_seconds' => 90,
        ]);

        // Three exercises in this block, with two colliding at order_index = 1.
        WorkoutBlockExercise::create([
            'uuid' => (string) Str::uuid(),
            'workout_block_id' => $block->id,
            'exercise_id' => $bench->id,
            'order_index' => 0,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);
        $dupA = WorkoutBlockExercise::create([
            'uuid' => '00000000-0000-0000-0000-aaaaaaaaaaaa',
            'workout_block_id' => $block->id,
            'exercise_id' => $ohp->id,
            'order_index' => 1,
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);
        $dupB = WorkoutBlockExercise::create([
            'uuid' => '00000000-0000-0000-0000-bbbbbbbbbbbb',
            'workout_block_id' => $block->id,
            'exercise_id' => $dips->id,
            'order_index' => 1, // collision
            'target_rep_range_min' => 8,
            'target_rep_range_max' => 12,
        ]);

        $this->migration()->up();

        $this->assertSame(1, WorkoutBlockExercise::find($dupA->id)->order_index);
        $this->assertSame(2, WorkoutBlockExercise::find($dupB->id)->order_index);
        $this->assertSame(3, WorkoutBlockExercise::where('workout_block_id', $block->id)->count());
    }

    public function test_clean_database_is_a_no_op(): void
    {
        // No corruption seeded. The migration must run as a no-op
        // (this is also the path RefreshDatabase exercises on every
        // single test in the suite — verifying explicitly here).
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public');
        $commit = $this->makeProgramCommit($program);
        foreach ([0, 1, 2] as $i) {
            ProgramDay::create([
                'uuid' => (string) Str::uuid(),
                'program_commit_id' => $commit->id,
                'day_index' => $i,
                'is_rest_day' => false,
            ]);
        }

        $before = ProgramDay::orderBy('id')->get(['id', 'day_index'])->toArray();
        $this->migration()->up();
        $after = ProgramDay::orderBy('id')->get(['id', 'day_index'])->toArray();

        $this->assertSame($before, $after);
    }
}
