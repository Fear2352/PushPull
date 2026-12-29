<?php

namespace Tests\Feature\Workouts;

use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Phase E.Z regression coverage for vcs_engine_fixes.md (MT-168).
 *
 * Pin: when a commit is created on a workout / program / bundle, the
 * parent asset's `updated_at` must bump to "now". Pre-Phase-E, the
 * parent stayed at its create/seed timestamp; listings showed
 * "Updated 2h ago" on freshly-committed assets.
 *
 * Three asset surfaces covered in one file (per the plan body's
 * "also covers programs / bundles in one file" hint). Each test
 * back-dates the parent's `updated_at` by 24h via raw DB update
 * (bypassing Eloquent's auto-touch on save), then creates a commit
 * via the model and asserts the parent's `updated_at` is now within
 * the last 5 seconds.
 *
 * The backfill migration (Phase E.2) is exercised by a fourth test
 * that hand-constructs the corruption pattern (old asset + recent
 * commit + asset.updated_at < commit.created_at), runs the migration,
 * and asserts the bump.
 */
class CommitCreateTouchesParentTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private function backdate(string $table, int $id, string $when): void
    {
        DB::table($table)
            ->where('id', $id)
            ->update(['updated_at' => $when]);
    }

    public function test_workout_commit_create_bumps_parent_workout_updated_at(): void
    {
        $this->seedLookups();
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice);

        // Backdate workout to 24h ago, bypassing the touch hook.
        $oldStamp = Carbon::now()->subDay();
        $this->backdate('workouts', $workout->id, $oldStamp->toDateTimeString());
        $this->assertSame(
            $oldStamp->toDateTimeString(),
            DB::table('workouts')->where('id', $workout->id)->value('updated_at'),
        );

        // Create a fresh commit. The $touches contract should bump the
        // parent's updated_at on save.
        $commit = $this->makeWorkoutCommit($workout, $alice);

        $reloaded = Workout::find($workout->id);
        $this->assertTrue(
            $reloaded->updated_at->isAfter(Carbon::now()->subSeconds(5)),
            'workout.updated_at must be within the last 5 seconds after commit create.',
        );
        $this->assertGreaterThanOrEqual(
            $commit->created_at->getTimestamp(),
            $reloaded->updated_at->getTimestamp(),
        );
    }

    public function test_program_commit_create_bumps_parent_program_updated_at(): void
    {
        $this->seedLookups();
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice);

        $oldStamp = Carbon::now()->subDay();
        $this->backdate('programs', $program->id, $oldStamp->toDateTimeString());

        $this->makeProgramCommit($program, $alice);

        $reloaded = Program::find($program->id);
        $this->assertTrue(
            $reloaded->updated_at->isAfter(Carbon::now()->subSeconds(5)),
            'program.updated_at must be within the last 5 seconds after commit create.',
        );
    }

    public function test_bundle_commit_create_bumps_parent_bundle_updated_at(): void
    {
        $this->seedLookups();
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice);

        $oldStamp = Carbon::now()->subDay();
        $this->backdate('exercise_bundles', $bundle->id, $oldStamp->toDateTimeString());

        $this->makeBundleCommit($bundle, $alice);

        $reloaded = ExerciseBundle::find($bundle->id);
        $this->assertTrue(
            $reloaded->updated_at->isAfter(Carbon::now()->subSeconds(5)),
            'exercise_bundle.updated_at must be within the last 5 seconds after commit create.',
        );
    }

    public function test_backfill_migration_bumps_stale_assets_to_their_latest_commit(): void
    {
        $this->seedLookups();
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice);
        $program = $this->makeProgram($alice);
        $bundle = $this->makeBundle($alice);

        // Build the corruption pattern: assets stamped 24h ago, fresh
        // commits stamped now. Done via raw DB writes that bypass the
        // $touches hook so we can simulate the historical state the
        // migration is designed to heal.
        $oldStamp = Carbon::now()->subDay();
        $newStamp = Carbon::now();

        $this->backdate('workouts', $workout->id, $oldStamp->toDateTimeString());
        $this->backdate('programs', $program->id, $oldStamp->toDateTimeString());
        $this->backdate('exercise_bundles', $bundle->id, $oldStamp->toDateTimeString());

        WorkoutCommit::create([
            'name' => 'c',
            'message' => '.',
            'created_by' => $alice->id,
            'workout_id' => $workout->id,
            'hash' => hash('sha256', 'wo|backfill|' . $workout->id),
        ]);
        ProgramCommit::create([
            'name' => 'c',
            'message' => '.',
            'created_by' => $alice->id,
            'program_id' => $program->id,
            'hash' => hash('sha256', 'pr|backfill|' . $program->id),
        ]);
        ExerciseBundleCommit::create([
            'name' => 'c',
            'message' => '.',
            'created_by' => $alice->id,
            'exercise_bundle_id' => $bundle->id,
            'hash' => hash('sha256', 'eb|backfill|' . $bundle->id),
        ]);

        // The $touches hook fired on commit create above and already
        // brought the assets up to date. Re-backdate them to simulate
        // the legacy state where the hook didn't exist.
        $this->backdate('workouts', $workout->id, $oldStamp->toDateTimeString());
        $this->backdate('programs', $program->id, $oldStamp->toDateTimeString());
        $this->backdate('exercise_bundles', $bundle->id, $oldStamp->toDateTimeString());

        // Run the backfill migration directly.
        $migration = require database_path(
            'migrations/2026_04_27_100000_backfill_asset_updated_at_from_latest_commit.php'
        );
        $migration->up();

        // Each asset's updated_at should now equal its latest commit's
        // created_at (or be later, but never earlier).
        $workoutCommit = WorkoutCommit::where('workout_id', $workout->id)
            ->latest('created_at')
            ->first();
        $reloadedWorkout = Workout::find($workout->id);
        $this->assertGreaterThanOrEqual(
            $workoutCommit->created_at->getTimestamp(),
            $reloadedWorkout->updated_at->getTimestamp(),
        );

        $programCommit = ProgramCommit::where('program_id', $program->id)
            ->latest('created_at')
            ->first();
        $reloadedProgram = Program::find($program->id);
        $this->assertGreaterThanOrEqual(
            $programCommit->created_at->getTimestamp(),
            $reloadedProgram->updated_at->getTimestamp(),
        );

        $bundleCommit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)
            ->latest('created_at')
            ->first();
        $reloadedBundle = ExerciseBundle::find($bundle->id);
        $this->assertGreaterThanOrEqual(
            $bundleCommit->created_at->getTimestamp(),
            $reloadedBundle->updated_at->getTimestamp(),
        );

        // Idempotency: re-running the migration is a no-op.
        $beforeReRun = $reloadedWorkout->updated_at->toDateTimeString();
        $migration->up();
        $afterReRun = Workout::find($workout->id)->updated_at->toDateTimeString();
        $this->assertSame($beforeReRun, $afterReRun);
    }
}
